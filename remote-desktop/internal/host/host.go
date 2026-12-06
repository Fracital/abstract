package host

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/url"
	"sync"
	"sync/atomic"
	"time"

	"remote-desktop/internal/wisp"

	"github.com/gorilla/websocket"
	"github.com/pion/webrtc/v4"
)

type RelaySession = wisp.Description

type Config struct {
	SignalURL       string
	Room            string
	Token           string // shared secret checked by the signaling server
	Display         int    // which monitor (0 = primary)
	Quality         int    // JPEG quality 1..100
	FPS             int    // frame cap; the loop also drops frames under backpressure
	Relay           *RelaySession
	PreferRelay     bool
	AllowUnattended bool
	Authorize       func(context.Context) error
	OnEvent         func(phase, detail string)
}

func (c Config) emit(phase, detail string) {
	if c.OnEvent != nil {
		c.OnEvent(phase, detail)
	}
}

const chunkSize = 16 * 1024
const maxBuffered = 256 * 1024

type sigMsg struct {
	Type  string          `json:"type"`
	Room  string          `json:"room,omitempty"`
	Role  string          `json:"role,omitempty"`
	Token string          `json:"token,omitempty"`
	Relay bool            `json:"relay,omitempty"`
	Data  json.RawMessage `json:"data,omitempty"`
}

// Run connects to the signaling server and serves one viewer at a time.
func Run(ctx context.Context, cfg Config, inj Injector) error {
	if cfg.Authorize == nil && !cfg.AllowUnattended {
		return errors.New("viewer authorization is required; use the graphical app or explicitly opt into -allow-unattended")
	}
	if cfg.FPS <= 0 {
		cfg.FPS = 60
	}
	for ctx.Err() == nil {
		cfg.Relay = nil
		if err := serve(ctx, cfg, inj); err != nil {
			log.Printf("session ended: %v (reconnecting)", err)
			if ctx.Err() == nil {
				cfg.emit("reconnecting", err.Error())
			}
			select {
			case <-ctx.Done():
			case <-time.After(2 * time.Second):
			}
		}
	}
	return ctx.Err()
}

func serve(ctx context.Context, cfg Config, inj Injector) error {
	signal, err := signalingURL(cfg.SignalURL)
	if err != nil {
		cfg.emit("error", err.Error())
		return err
	}
	cfg.emit("connecting", cfg.SignalURL)
	dialer := *websocket.DefaultDialer
	dialer.HandshakeTimeout = 15 * time.Second
	ws, _, err := dialer.DialContext(ctx, signal, nil)
	if err != nil {
		cfg.emit("error", err.Error())
		return err
	}
	defer ws.Close()
	ws.SetReadLimit(65536)
	_ = ws.SetReadDeadline(time.Now().Add(90 * time.Second))
	keepalive := func(string) error { return ws.SetReadDeadline(time.Now().Add(90 * time.Second)) }
	ws.SetPingHandler(keepalive)
	ws.SetPongHandler(keepalive)
	stopOnCancel := context.AfterFunc(ctx, func() { ws.Close() })
	defer stopOnCancel()

	// gorilla/websocket forbids concurrent writes. The ICE-candidate callback
	// fires from pion goroutines while the main flow also writes (join/offer),
	// so every write goes through this lock.
	var wsMu sync.Mutex
	send := func(m sigMsg) error {
		wsMu.Lock()
		defer wsMu.Unlock()
		return ws.WriteJSON(m)
	}

	if err := send(sigMsg{Type: "join", Room: cfg.Room, Role: "host", Token: cfg.Token, Relay: cfg.PreferRelay}); err != nil {
		return err
	}

	pc, err := webrtc.NewPeerConnection(webrtc.Configuration{
		ICEServers: []webrtc.ICEServer{{URLs: []string{"stun:stun.l.google.com:19302"}}},
	})
	if err != nil {
		return err
	}
	defer pc.Close()

	// Unreliable video channel: drop, never retransmit.
	ordered := false
	var noRetransmit uint16 = 0
	video, err := pc.CreateDataChannel("video", &webrtc.DataChannelInit{Ordered: &ordered, MaxRetransmits: &noRetransmit})
	if err != nil {
		return err
	}
	var authorized atomic.Bool
	var qual, fps atomic.Int32
	var inputCount atomic.Uint64
	go func() {
		ticker := time.NewTicker(time.Second)
		defer ticker.Stop()
		var previous uint64
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				count := inputCount.Load()
				if count != previous {
					log.Printf("input: %d packets received in the last second", count-previous)
					previous = count
				}
			}
		}
	}()
	acceptInput := func(data []byte) {
		if authorized.Load() {
			inputCount.Add(1)
			handleInput(inj, &qual, &fps, data)
		}
	}

	// Reliable input channel.
	input, err := pc.CreateDataChannel("input", nil)
	if err != nil {
		return err
	}
	// Live-tunable capture params, adjustable by the viewer at runtime.
	if cfg.Quality <= 0 || cfg.Quality > 100 {
		cfg.Quality = 70
	}
	if cfg.FPS <= 0 {
		cfg.FPS = 60
	}
	qual.Store(int32(cfg.Quality))
	fps.Store(int32(cfg.FPS))

	input.OnMessage(func(m webrtc.DataChannelMessage) {
		if answer := roundTripReply(m.Data); answer != nil {
			if err := input.Send(answer); err != nil {
				log.Printf("round-trip reply: %v", err)
			}
			return
		}
		acceptInput(m.Data)
	})

	pc.OnICECandidate(func(c *webrtc.ICECandidate) {
		if c == nil {
			return
		}
		data, _ := json.Marshal(c.ToJSON())
		_ = send(sigMsg{Type: "candidate", Data: data})
	})

	captureCtx, stopCapture := context.WithCancel(ctx)
	var relayWG sync.WaitGroup
	defer func() { stopCapture(); relayWG.Wait() }()
	relayStarted := false
	handleControl := func(data []byte) []byte {
		if answer := roundTripReply(data); answer != nil {
			return answer
		}
		return nil
	}
	startRelay := func() {
		if !canStartRelay(cfg, relayStarted) {
			return
		}
		relayStarted = true
		description := *cfg.Relay
		relayCfg := cfg
		relayWG.Add(1)
		go func() {
			defer relayWG.Done()
			relayCtx, cancelRelay := context.WithCancel(captureCtx)
			defer cancelRelay()
			frames := newFrameAssembler()
			var captureDone chan struct{}
			err := wisp.Run(relayCtx, description, frames.pending, frames.drop, func(data []byte) { acceptInput(data) }, func() {
				done := make(chan struct{})
				captureDone = done
				go func() {
					defer close(done)
					captureFrames(relayCtx, relayCfg, &qual, &fps, 1000, frames.add)
				}()
				relayCfg.emit("connected", wisp.TransportName(description))
			}, handleControl)
			cancelRelay()
			if captureDone != nil {
				<-captureDone
			}
			if err != nil && captureCtx.Err() == nil {
				log.Printf("Wisp relay ended: %v", err)
				relayCfg.emit("relay-error", "Relay unavailable; use direct WebRTC or reconnect.")
				ws.Close()
			}
		}()
	}
	video.OnOpen(func() {
		if !cfg.PreferRelay {
			go func() {
				if !authorize(captureCtx, cfg) {
					pc.Close()
					return
				}
				authorized.Store(true)
				captureLoop(captureCtx, cfg, video, &qual, &fps)
			}()
		}
	})
	connClosed := make(chan struct{})
	pc.OnConnectionStateChange(func(s webrtc.PeerConnectionState) {
		log.Printf("peer state: %s", s)
		if s == webrtc.PeerConnectionStateConnected && !cfg.PreferRelay {
			cfg.emit("connected", "")
		}
		if !cfg.PreferRelay && (s == webrtc.PeerConnectionStateFailed || s == webrtc.PeerConnectionStateClosed || s == webrtc.PeerConnectionStateDisconnected) {
			select {
			case <-connClosed:
			default:
				close(connClosed)
			}
		}
	})

	// Wait until a viewer joins before offering; signaling discards an offer sent
	// before the viewer exists and the server explicitly announces their arrival.
	offerViewer := func() error {
		if pc.SignalingState() != webrtc.SignalingStateStable {
			return nil
		}
		offer, err := pc.CreateOffer(nil)
		if err != nil {
			return err
		}
		if err := pc.SetLocalDescription(offer); err != nil {
			return err
		}
		data, err := json.Marshal(offer)
		if err != nil {
			return err
		}
		return send(sigMsg{Type: "offer", Data: data})
	}
	cfg.emit("waiting", cfg.Room)

	// Signaling read loop.
	go func() {
		select {
		case <-connClosed:
			ws.Close()
		case <-captureCtx.Done():
		}
	}()
	for {
		var msg sigMsg
		if err := ws.ReadJSON(&msg); err != nil {
			return err
		}
		switch msg.Type {
		case "peer-joined":
			if !cfg.PreferRelay {
				if err := offerViewer(); err != nil {
					return err
				}
			}
		case "relay":
			if !cfg.PreferRelay {
				return fmt.Errorf("unexpected relay description in direct mode")
			}
			if !authorize(captureCtx, cfg) {
				return fmt.Errorf("viewer denied by host; screen and input were not shared")
			}
			var relay RelaySession
			if json.Unmarshal(msg.Data, &relay) == nil && relay.Host != "" && relay.Port > 0 && relay.Password != "" && relay.Ticket != "" {
				cfg.Relay = &relay
				if cfg.PreferRelay {
					authorized.Store(true)
					startRelay()
				}
			} else {
				return fmt.Errorf("invalid relay description")
			}
		case "error":
			var detail string
			if err := json.Unmarshal(msg.Data, &detail); err != nil {
				return fmt.Errorf("invalid signaling error: %w", err)
			}
			return fmt.Errorf("signaling: %s", detail)
		case "answer":
			var ans webrtc.SessionDescription
			if json.Unmarshal(msg.Data, &ans) == nil {
				_ = pc.SetRemoteDescription(ans)
			}
		case "candidate":
			var c webrtc.ICECandidateInit
			if json.Unmarshal(msg.Data, &c) == nil {
				_ = pc.AddICECandidate(c)
			}
		case "peer-left":
			cfg.emit("viewer-left", "")
			return nil
		}
	}
}

func canStartRelay(cfg Config, alreadyStarted bool) bool {
	return cfg.Relay != nil && !alreadyStarted && authorize(context.Background(), cfg)
}

func authorize(ctx context.Context, cfg Config) bool {
	if cfg.Authorize == nil {
		return cfg.AllowUnattended
	}
	cfg.emit("approval", "")
	if err := cfg.Authorize(ctx); err != nil {
		cfg.emit("denied", err.Error())
		return false
	}
	return true
}

func signalingURL(raw string) (string, error) {
	address, err := url.Parse(raw)
	if err != nil || address.Host == "" || address.User != nil || address.RawQuery != "" || address.Fragment != "" {
		return "", fmt.Errorf("invalid signaling URL")
	}
	if address.Scheme != "wss" && address.Scheme != "ws" {
		return "", fmt.Errorf("signaling URL must use wss")
	}
	hostname := address.Hostname()
	if address.Scheme == "ws" && hostname != "127.0.0.1" && hostname != "localhost" && hostname != "::1" {
		return "", fmt.Errorf("unencrypted signaling is only allowed on loopback")
	}
	return address.String(), nil
}

func roundTripReply(data []byte) []byte {
	if len(data) != 10 || data[0] != 6 || data[1] != 0 {
		return nil
	}
	answer := append([]byte(nil), data...)
	answer[1] = 1
	return answer
}

func handleInput(inj Injector, qual, fps *atomic.Int32, data []byte) {
	if len(data) > 0 && data[0] == evControl {
		if sub, val, ok := decodeControl(data); ok {
			switch sub {
			case ctrlQuality:
				if val >= 1 && val <= 100 {
					qual.Store(int32(val))
				}
			case ctrlFPS:
				if val >= 1 && val <= 120 {
					fps.Store(int32(val))
				}
			}
		}
		return
	}
	if e, ok := decodeInput(data); ok {
		apply(inj, e)
	}
}

// captureFrames emits whole frames into a size-one queue. A slow relay always
// receives the newest frame instead of accumulating presentation delay.
func captureFrames(ctx context.Context, cfg Config, qual, fps *atomic.Int32, size int, send func([]byte) error) {
	g := newGrabber(cfg.Display, int(qual.Load()))
	curFPS := fps.Load()
	ticker := time.NewTicker(time.Second / time.Duration(curFPS))
	defer ticker.Stop()
	var frameID uint32
	chunk := make([]byte, 0, size+videoHeaderLen)
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
		g.quality = int(qual.Load())
		if f := fps.Load(); f != curFPS && f > 0 {
			curFPS = f
			ticker.Reset(time.Second / time.Duration(f))
		}
		jpg, _, err := g.frame()
		if err != nil {
			log.Printf("capture: %v", err)
			continue
		}
		frameID++
		total := uint16((len(jpg) + size - 1) / size)
		for i := uint16(0); i < total; i++ {
			lo := int(i) * size
			hi := min(lo+size, len(jpg))
			chunk = encodeChunk(chunk, frameID, total, i, jpg[lo:hi])
			if err := send(chunk); err != nil {
				return
			}
		}
	}
}

func captureLoop(ctx context.Context, cfg Config, video *webrtc.DataChannel, qual, fps *atomic.Int32) {
	captureFrames(ctx, cfg, qual, fps, chunkSize, func(data []byte) error {
		if video.BufferedAmount() > maxBuffered {
			return nil
		}
		return video.Send(data)
	})
}
