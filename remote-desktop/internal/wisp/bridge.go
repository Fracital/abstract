// Package wisp connects a desktop host to the VPS pairing service through Wisp.
package wisp

import (
	"context"
	"encoding/base64"
	"encoding/binary"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"sync"
	"time"

	"remote-desktop/internal/relay"
)

type Description = relay.Description

type bridge struct {
	command  *exec.Cmd
	input    io.WriteCloser
	output   io.ReadCloser
	done     chan struct{}
	err      error
	once     sync.Once
	mu       sync.Mutex
	writeBuf []byte
}

func startBridge(ctx context.Context, description Description, target int, mode string) (*bridge, error) {
	path, err := exec.LookPath("rd-wisp")
	if err != nil {
		if executable, e := os.Executable(); e == nil {
			path, err = exec.LookPath(filepath.Join(filepath.Dir(executable), "rd-wisp"))
		}
	}
	if err != nil {
		return nil, fmt.Errorf("rd-wisp helper is missing; use direct WebRTC or reinstall the desktop app")
	}
	pin := ""
	for _, hash := range description.Hashes {
		if hash.Algorithm == "sha-256" {
			pin = hash.Value
			break
		}
	}
	if pin == "" {
		return nil, fmt.Errorf("relay offered no SHA-256 certificate pin")
	}
	command := exec.CommandContext(ctx, path, description.Host, strconv.Itoa(description.Port), strconv.Itoa(target), mode)
	command.Env = append(os.Environ(), "RD_WISP_PASSWORD="+description.Password, "RD_WISP_PIN="+pin, "RD_WISP_ORIGIN=https://staging.abstracteducation.loan")
	input, err := command.StdinPipe()
	if err != nil {
		return nil, err
	}
	output, err := command.StdoutPipe()
	if err != nil {
		input.Close()
		return nil, err
	}
	command.Stderr = os.Stderr
	if err := command.Start(); err != nil {
		input.Close()
		output.Close()
		return nil, err
	}
	b := &bridge{command: command, input: input, output: output, done: make(chan struct{})}
	go func() { b.err = command.Wait(); b.input.Close(); close(b.done) }()
	return b, nil
}

func (b *bridge) send(data []byte) error {
	return b.sendPrefixed(nil, data)
}

func (b *bridge) sendPrefixed(prefix, data []byte) error {
	b.mu.Lock()
	defer b.mu.Unlock()
	select {
	case <-b.done:
		return fmt.Errorf("relay helper has stopped: %v", b.err)
	default:
	}
	payloadLen := len(prefix) + len(data)
	total := 4 + payloadLen
	if cap(b.writeBuf) < total {
		b.writeBuf = make([]byte, total)
	}
	frame := b.writeBuf[:total]
	binary.BigEndian.PutUint32(frame[:4], uint32(payloadLen))
	offset := 4
	if len(prefix) > 0 {
		copy(frame[offset:], prefix)
		offset += len(prefix)
	}
	copy(frame[offset:], data)
	for len(frame) > 0 {
		n, err := b.input.Write(frame)
		if err != nil {
			return err
		}
		if n == 0 {
			return io.ErrShortWrite
		}
		frame = frame[n:]
	}
	return nil
}

func (b *bridge) close() {
	b.once.Do(func() { b.input.Close(); _ = b.command.Process.Kill(); <-b.done; b.output.Close() })
}

type streamBridge interface {
	send([]byte) error
	sendPrefixed(prefix, data []byte) error
	readPacket(limit uint32) ([]byte, error)
	close()
}

func (b *bridge) readPacket(limit uint32) ([]byte, error) {
	return relay.ReadPacket(b.output, limit)
}

func (b *webSocketBridge) readPacket(limit uint32) ([]byte, error) {
	return relay.ReadPacket(b.output, limit)
}

// TransportName identifies the actual relay connection for host status text.
func TransportName(description Description) string {
	if description.WSURL != "" {
		return "Wisp secure WebSocket relay"
	}
	return "Wisp WebTransport relay"
}

// Run starts capture only after the broker confirms both authenticated peers and
// both UDP endpoints. No desktop-side listener or local echo connection is needed.
func Run(ctx context.Context, description Description, frames <-chan [][]byte, dropFrame func(), onInput func([]byte), onReady func(), onControl ...func([]byte) []byte) error {
	var control func([]byte) []byte
	if len(onControl) > 0 {
		control = onControl[0]
	}
	return run(ctx, description, frames, dropFrame, onInput, onReady, control)
}

func run(ctx context.Context, description Description, frames <-chan [][]byte, dropFrame func(), onInput func([]byte), onReady func(), onControl func([]byte) []byte) error {
	ticket, err := base64.RawURLEncoding.DecodeString(description.Ticket)
	if err != nil || len(ticket) != relay.TicketSize {
		return fmt.Errorf("invalid relay session ticket")
	}
	if description.VideoPort < 1 || description.VideoPort > 65535 || description.InputPort < 1 || description.InputPort > 65535 {
		return fmt.Errorf("invalid relay destination ports")
	}
	bridgeCtx, cancel := context.WithCancel(ctx)
	defer cancel()
	var video streamBridge
	if description.WSURL != "" {
		video, err = startWebSocketBridge(bridgeCtx, description, description.VideoPort, "udp")
	} else {
		video, err = startBridge(bridgeCtx, description, description.VideoPort, "udp")
	}
	if err != nil {
		return err
	}
	var input streamBridge
	if description.WSURL != "" {
		input, err = startWebSocketBridge(bridgeCtx, description, description.InputPort, "tcp")
	} else {
		input, err = startBridge(bridgeCtx, description, description.InputPort, "tcp")
	}
	if err != nil {
		video.close()
		return err
	}
	var wg sync.WaitGroup
	defer func() { cancel(); video.close(); input.close(); wg.Wait() }()
	answers := make(chan []byte, 16)
	defer close(answers)
	errors := make(chan error, 4)
	report := func(err error) {
		select {
		case errors <- err:
		default:
		}
	}
	sendVideo := func(data []byte) error { return video.sendPrefixed(ticket, data) }
	if err := input.send(ticket); err != nil {
		return err
	}
	ready := make(chan struct{})
	wg.Add(3)
	go func() {
		defer wg.Done()
		data, err := input.readPacket(relay.MaxInput)
		if err != nil {
			report(fmt.Errorf("relay pairing: %w", err))
			return
		}
		if len(data) != 1 || data[0] != 0 {
			report(fmt.Errorf("invalid relay pairing response"))
			return
		}
		close(ready)
		for {
			data, err := input.readPacket(relay.MaxInput)
			if err != nil {
				report(fmt.Errorf("relay input: %w", err))
				return
			}
			if onControl != nil {
				if answer := onControl(data); answer != nil {
					select {
					case answers <- answer:
					case <-bridgeCtx.Done():
						return
					}
					continue
				}
			}
			onInput(data)
		}
	}()
	go func() {
		defer wg.Done()
		for {
			data, err := video.readPacket(relay.MaxDatagram)
			if err != nil {
				report(fmt.Errorf("relay datagrams: %w", err))
				return
			}
			switch {
			case len(data) == 1 && data[0] == 0: // UDP registration acknowledgement.
			case len(data) == 4 && data[0] == 255:
				if err := sendVideo(data); err != nil {
					report(err)
					return
				}
			case len(data) == 2 && data[0] == 255 && data[1] == 8:
				dropFrame()
			default:
				report(fmt.Errorf("unexpected viewer datagram"))
				return
			}
		}
	}()
	go func() {
		defer wg.Done()
		register := time.NewTicker(250 * time.Millisecond)
		defer register.Stop()
		if err := sendVideo(nil); err != nil {
			report(err)
			return
		}
		var pending <-chan [][]byte
		paired := ready
		for {
			select {
			case <-bridgeCtx.Done():
				return
			case <-paired:
				paired = nil
				pending = frames
				register.Reset(10 * time.Second)
			case <-register.C:
				if err := sendVideo(nil); err != nil {
					report(err)
					return
				}
			case frame, ok := <-pending:
				if !ok {
					report(io.EOF)
					return
				}
				for _, chunk := range frame {
					if len(chunk) > relay.MaxDatagram {
						report(fmt.Errorf("oversized video datagram"))
						return
					}
					if err := sendVideo(chunk); err != nil {
						report(err)
						return
					}
				}
			}
		}
	}()
	readyNotice := ready
	for {
		select {
		case answer := <-answers:
			if err := input.send(answer); err != nil {
				return err
			}
		case <-ctx.Done():
			return ctx.Err()
		case err := <-errors:
			if ctx.Err() != nil {
				return ctx.Err()
			}
			return err
		case <-readyNotice:
			onReady()
			readyNotice = nil
		}
	}
}
