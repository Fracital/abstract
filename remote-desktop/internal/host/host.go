package host

import (
	"context"
	"encoding/json"
	"fmt"
	"log"
	"sync"
	"sync/atomic"
	"time"

	"remote-desktop/internal/wisp"

	"github.com/gorilla/websocket"
	"github.com/pion/webrtc/v4"
)

type RelaySession = wisp.Description

type Config struct {
	SignalURL   string
	Room        string
	Token       string // shared secret checked by the signaling server
	Display     int    // which monitor (0 = primary)
	Quality     int    // JPEG quality 1..100
	FPS         int    // frame cap; the loop also drops frames under backpressure
	Relay       *RelaySession
	PreferRelay bool
	OnEvent     func(phase, detail string)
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
	cfg.emit("connecting", cfg.SignalURL)
	ws, _, err := websocket.DefaultDialer.DialContext(ctx, cfg.SignalURL, nil)
	if err != nil {
		cfg.emit("error", err.Error())
		return err
	}
	defer ws.Close()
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
	// Reliable input channel.
	input, err := pc.CreateDataChannel("input", nil)
	if err != nil {
		return err
	}
	// Live-tunable capture params, adjustable by the viewer at runtime.
	var qual, fps atomic.Int32
	if cfg.Quality <= 0 || cfg.Quality > 100 {
		cfg.Quality = 70
	}
	if cfg.FPS <= 0 {
		cfg.FPS = 60
	}
	qual.Store(int32(cfg.Quality))
	fps.Store(int32(cfg.FPS))

	input.OnMessage(func(m webrtc.DataChannelMessage) {
		handleInput(inj, &qual, &fps, m.Data)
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
	startRelay := func() {
		if cfg.Relay == nil || relayStarted {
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
			err := wisp.Run(relayCtx, description, frames.pending, frames.drop, func(data []byte) { handleInput(inj, &qual, &fps, data) }, func() {
				done := make(chan struct{})
				captureDone = done
				go func() {
					defer close(done)
					captureFrames(relayCtx, relayCfg, &qual, &fps, 1000, frames.add)
				}()
				relayCfg.emit("connected", "Wisp WebTransport relay")
			})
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
			go captureLoop(captureCtx, cfg, video, &qual, &fps)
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

	// The host is the offerer (it owns the channels).
	offer, err := pc.CreateOffer(nil)
	if err != nil {
		return err
	}
	if err := pc.SetLocalDescription(offer); err != nil {
		return err
	}
	data, _ := json.Marshal(offer)
	if err := send(sigMsg{Type: "offer", Data: data}); err != nil {
		return err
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
		case "relay":
			if !cfg.PreferRelay {
				return fmt.Errorf("unexpected relay description in direct mode")
			}
			var relay RelaySession
			if json.Unmarshal(msg.Data, &relay) == nil && relay.Host != "" && relay.Port > 0 && relay.Password != "" && relay.Ticket != "" {
				cfg.Relay = &relay
				if cfg.PreferRelay {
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
