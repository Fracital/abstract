package wisp

import (
	"context"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"sync"
	"time"

	"remote-desktop/internal/relay"

	"github.com/gorilla/websocket"
)

// webSocketBridge uses holyWisp's normal Wisp WebSocket wire format. TLS is
// required: the Wisp password extension does not encrypt its credentials.
type webSocketBridge struct {
	conn          *websocket.Conn
	output        *io.PipeReader
	input         *io.PipeWriter
	writeMu       sync.Mutex
	writeBuf      []byte
	writeDeadline time.Time
	once          sync.Once
	done          chan struct{}
	cancel        context.CancelFunc
	reads         chan []byte
	udp           bool
	target        int
}

func startWebSocketBridge(ctx context.Context, description Description, target int, mode string) (*webSocketBridge, error) {
	address, err := url.Parse(description.WSURL)
	if err != nil || (address.Scheme != "wss" && address.Scheme != "ws") || address.Host == "" || address.User != nil || address.RawQuery != "" || address.Fragment != "" {
		return nil, errors.New("invalid secure WebSocket relay URL")
	}
	if address.Scheme != "wss" && address.Hostname() != "127.0.0.1" && address.Hostname() != "localhost" && address.Hostname() != "::1" {
		return nil, errors.New("unencrypted WebSocket relay is only supported for loopback tests")
	}
	udp := mode == "udp"
	if !udp && mode != "tcp" {
		return nil, errors.New("invalid relay stream mode")
	}
	dialer := *websocket.DefaultDialer
	dialer.Subprotocols = []string{"wisp-v2"}
	dialer.ReadBufferSize = 64 * 1024
	dialer.WriteBufferSize = 64 * 1024
	netDialer := &net.Dialer{Timeout: 15 * time.Second, KeepAlive: 30 * time.Second}
	dialer.NetDialContext = func(dctx context.Context, network, addr string) (net.Conn, error) {
		c, err := netDialer.DialContext(dctx, network, addr)
		if err == nil {
			if tc, ok := c.(*net.TCPConn); ok {
				_ = tc.SetNoDelay(true)
			}
		}
		return c, err
	}
	conn, response, err := dialer.DialContext(ctx, address.String(), http.Header{"Origin": []string{"https://staging.abstracteducation.loan"}})
	if err != nil {
		if response != nil {
			response.Body.Close()
			return nil, fmt.Errorf("secure relay WebSocket: %w (HTTP %s)", err, response.Status)
		}
		return nil, fmt.Errorf("secure relay WebSocket: %w", err)
	}
	conn.SetReadLimit(1 << 20)
	conn.SetPongHandler(func(string) error { return conn.SetReadDeadline(time.Now().Add(90 * time.Second)) })
	ctx, cancel := context.WithCancel(ctx)
	output, input := io.Pipe()
	b := &webSocketBridge{conn: conn, output: output, input: input, done: make(chan struct{}), cancel: cancel, reads: make(chan []byte, 64), udp: udp, target: target}
	if err := b.handshake(ctx, description.Password); err != nil {
		cancel()
		conn.Close()
		return nil, err
	}
	if err := b.open(); err != nil {
		cancel()
		conn.Close()
		return nil, err
	}
	go b.run(ctx)
	go b.readLoop(ctx)
	go b.keepalive(ctx)
	return b, nil
}

func (b *webSocketBridge) packet(kind byte, stream uint32, payload []byte) []byte {
	data := make([]byte, 5+len(payload))
	data[0] = kind
	binary.LittleEndian.PutUint32(data[1:5], stream)
	copy(data[5:], payload)
	return data
}

func (b *webSocketBridge) write(data []byte) error {
	b.writeMu.Lock()
	defer b.writeMu.Unlock()
	return b.writeUnsafe(data)
}

func (b *webSocketBridge) writeUnsafe(data []byte) error {
	now := time.Now()
	if now.After(b.writeDeadline) {
		deadline := now.Add(5 * time.Second)
		if err := b.conn.SetWriteDeadline(deadline); err != nil {
			return err
		}
		b.writeDeadline = now.Add(time.Second)
	}
	return b.conn.WriteMessage(websocket.BinaryMessage, data)
}

func (b *webSocketBridge) read(ctx context.Context) ([]byte, error) {
	deadline := time.Now().Add(75 * time.Second)
	if ctxDeadline, ok := ctx.Deadline(); ok && ctxDeadline.Before(deadline) {
		deadline = ctxDeadline
	}
	if err := b.conn.SetReadDeadline(deadline); err != nil {
		return nil, err
	}
	kind, data, err := b.conn.ReadMessage()
	if err != nil {
		return nil, err
	}
	if kind != websocket.BinaryMessage {
		return nil, errors.New("relay sent a non-binary Wisp message")
	}
	return data, nil
}

func (b *webSocketBridge) readLoop(ctx context.Context) {
	defer close(b.reads)
	for {
		if err := b.conn.SetReadDeadline(time.Now().Add(90 * time.Second)); err != nil {
			return
		}
		kind, data, err := b.conn.ReadMessage()
		if err != nil {
			select {
			case b.reads <- b.packet(4, 1, []byte{3}):
			case <-ctx.Done():
			case <-b.done:
			}
			return
		}
		if kind != websocket.BinaryMessage {
			return
		}
		select {
		case b.reads <- data:
		case <-ctx.Done():
		case <-b.done:
			return
		}
	}
}

func (b *webSocketBridge) keepalive(ctx context.Context) {
	ticker := time.NewTicker(20 * time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-ticker.C:
			b.writeMu.Lock()
			_ = b.conn.WriteControl(websocket.PingMessage, nil, time.Now().Add(5*time.Second))
			b.writeMu.Unlock()
		case <-ctx.Done():
			return
		}
	}
}

func (b *webSocketBridge) handshake(ctx context.Context, password string) error {
	if len(password) == 0 || len(password) > 127 {
		return errors.New("invalid relay password length")
	}
	message, err := b.read(ctx)
	if err != nil {
		return fmt.Errorf("relay WebSocket handshake: %w", err)
	}
	if len(message) < 7 || message[0] != 5 || binary.LittleEndian.Uint32(message[1:5]) != 0 || message[5] != 2 {
		return errors.New("relay WebSocket did not offer Wisp v2")
	}
	passwordRequired := false
	for offset := 7; offset < len(message); {
		if offset+5 > len(message) {
			return errors.New("invalid relay Wisp extension")
		}
		kind := message[offset]
		size := int(binary.LittleEndian.Uint32(message[offset+1 : offset+5]))
		offset += 5
		if size > len(message)-offset {
			return errors.New("truncated relay Wisp extension")
		}
		if kind == 2 && size > 0 {
			passwordRequired = message[offset] != 0
		}
		offset += size
	}
	if !passwordRequired {
		return errors.New("relay WebSocket did not require authentication")
	}
	auth := make([]byte, 3+len(password))
	auth[0] = 2
	copy(auth[1:], "rd")
	copy(auth[3:], password)
	extension := b.packet(0, 0, nil)
	extension[0] = 2
	binary.LittleEndian.PutUint32(extension[1:5], uint32(len(auth)))
	payload := append([]byte{2, 1}, b.packet(1, 0, nil)...)
	payload = append(payload, extension...)
	payload = append(payload, auth...)
	return b.write(b.packet(5, 0, payload))
}

func (b *webSocketBridge) open() error {
	streamType := byte(1)
	if b.udp {
		streamType = 2
	}
	payload := make([]byte, 12)
	payload[0] = streamType
	binary.LittleEndian.PutUint16(payload[1:3], uint16(b.target))
	copy(payload[3:], "127.0.0.1")
	return b.write(b.packet(1, 1, payload))
}

func (b *webSocketBridge) run(ctx context.Context) {
	defer close(b.done)
	defer b.cancel()
	defer b.output.CloseWithError(io.ErrClosedPipe)
	for {
		select {
		case <-ctx.Done():
			return
		case data, ok := <-b.reads:
			if !ok {
				return
			}
			if len(data) < 5 {
				return
			}
			kind, stream, payload := data[0], binary.LittleEndian.Uint32(data[1:5]), data[5:]
			switch kind {
			case 2:
				if stream != 1 {
					continue
				}
				var err error
				if !b.udp {
					_, err = b.input.Write(payload)
				} else {
					err = relay.WritePacket(b.input, payload)
				}
				if err != nil {
					return
				}
			case 3:
				continue
			case 4:
				if stream == 0 || stream == 1 {
					return
				}
			case 5:
				// Periodic INFO messages do not carry stream data.
			}
		}
	}
}

func (b *webSocketBridge) send(data []byte) error {
	return b.sendPrefixed(nil, data)
}

func (b *webSocketBridge) sendPrefixed(prefix, data []byte) error {
	select {
	case <-b.done:
		return io.ErrClosedPipe
	default:
	}
	b.writeMu.Lock()
	defer b.writeMu.Unlock()
	payloadLen := len(prefix) + len(data)
	headerLen := 5
	if !b.udp {
		headerLen = 9
	}
	total := headerLen + payloadLen
	if cap(b.writeBuf) < total {
		b.writeBuf = make([]byte, total)
	}
	buf := b.writeBuf[:total]
	buf[0] = 2
	binary.LittleEndian.PutUint32(buf[1:5], 1)
	if !b.udp {
		binary.BigEndian.PutUint32(buf[5:9], uint32(payloadLen))
	}
	offset := headerLen
	if len(prefix) > 0 {
		copy(buf[offset:], prefix)
		offset += len(prefix)
	}
	copy(buf[offset:], data)
	return b.writeUnsafe(buf)
}

func (b *webSocketBridge) close() {
	b.once.Do(func() {
		b.cancel()
		b.conn.Close()
		select {
		case <-b.done:
		case <-time.After(2 * time.Second):
		}
	})
}
