// Package host is the shared core of the remote-desktop servers: it captures
// the screen, streams it to a browser over an encrypted WebRTC datachannel, and
// injects the viewer's input through a per-OS Injector. The three *-server
// folders are thin wrappers that supply the native Injector for their platform.
package host

import (
	"context"
	"encoding/json"
	"log"
	"sync"
	"sync/atomic"
	"time"

	"github.com/gorilla/websocket"
	"github.com/pion/webrtc/v4"
)

type Config struct {
	SignalURL string // wss://your.site/rd-signal
	Room      string // which session to join
	Token     string // shared secret checked by the signaling server
	Display   int    // which monitor (0 = primary)
	Quality   int    // JPEG quality 1..100
	FPS       int    // frame cap; the loop also drops frames under backpressure

	// OnEvent, if set, receives lifecycle updates so a GUI can show status.
	// phase ∈ {"connecting","waiting","connected","viewer-left","reconnecting","error"}.
	// It may be called from any goroutine; the handler must be thread-safe.
	OnEvent func(phase, detail string)
}

func (c Config) emit(phase, detail string) {
	if c.OnEvent != nil {
		c.OnEvent(phase, detail)
	}
}

// chunkSize stays well under the SCTP max-message size so a frame never blocks
// the channel; 16 KiB also bounds how much a single lost chunk costs us.
const chunkSize = 16 * 1024

// maxBuffered: if the unreliable video channel has this much queued, we drop the
// next frame instead of adding latency. This is the core low-latency rule.
const maxBuffered = 256 * 1024

type sigMsg struct {
	Type  string          `json:"type"`
	Room  string          `json:"room,omitempty"`
	Role  string          `json:"role,omitempty"`
	Token string          `json:"token,omitempty"`
	Data  json.RawMessage `json:"data,omitempty"`
}

// Run connects to the signaling server and serves one viewer at a time.
func Run(ctx context.Context, cfg Config, inj Injector) error {
	if cfg.FPS <= 0 {
		cfg.FPS = 60
	}
	for ctx.Err() == nil {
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

	// gorilla/websocket forbids concurrent writes. The ICE-candidate callback
	// fires from pion goroutines while the main flow also writes (join/offer),
	// so every write goes through this lock.
	var wsMu sync.Mutex
	send := func(m sigMsg) error {
		wsMu.Lock()
		defer wsMu.Unlock()
		return ws.WriteJSON(m)
	}

	if err := send(sigMsg{Type: "join", Room: cfg.Room, Role: "host", Token: cfg.Token}); err != nil {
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
		if len(m.Data) > 0 && m.Data[0] == evControl {
			if sub, val, ok := decodeControl(m.Data); ok {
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
		if e, ok := decodeInput(m.Data); ok {
			apply(inj, e)
		}
	})

	pc.OnICECandidate(func(c *webrtc.ICECandidate) {
		if c == nil {
			return
		}
		data, _ := json.Marshal(c.ToJSON())
		_ = send(sigMsg{Type: "candidate", Data: data})
	})

	captureCtx, stopCapture := context.WithCancel(ctx)
	defer stopCapture()
	video.OnOpen(func() { go captureLoop(captureCtx, cfg, video, &qual, &fps) })

	connClosed := make(chan struct{})
	pc.OnConnectionStateChange(func(s webrtc.PeerConnectionState) {
		log.Printf("peer state: %s", s)
		if s == webrtc.PeerConnectionStateConnected {
			cfg.emit("connected", "")
		}
		if s == webrtc.PeerConnectionStateFailed || s == webrtc.PeerConnectionStateClosed || s == webrtc.PeerConnectionStateDisconnected {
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
		<-connClosed
		ws.Close()
	}()
	for {
		var msg sigMsg
		if err := ws.ReadJSON(&msg); err != nil {
			return err
		}
		switch msg.Type {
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

func captureLoop(ctx context.Context, cfg Config, video *webrtc.DataChannel, qual, fps *atomic.Int32) {
	g := newGrabber(cfg.Display, int(qual.Load()))
	curFPS := fps.Load()
	ticker := time.NewTicker(time.Second / time.Duration(curFPS))
	defer ticker.Stop()
	var frameID uint32
	chunk := make([]byte, 0, chunkSize+videoHeaderLen)
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
		// Apply any live quality/FPS changes from the viewer.
		g.quality = int(qual.Load())
		if f := fps.Load(); f != curFPS && f > 0 {
			curFPS = f
			ticker.Reset(time.Second / time.Duration(f))
		}
		// Drop-stale: never queue behind a backed-up channel.
		if video.BufferedAmount() > maxBuffered {
			continue
		}
		jpg, _, err := g.frame()
		if err != nil {
			log.Printf("capture: %v", err)
			continue
		}
		frameID++
		total := uint16((len(jpg) + chunkSize - 1) / chunkSize)
		for i := uint16(0); i < total; i++ {
			lo := int(i) * chunkSize
			hi := lo + chunkSize
			if hi > len(jpg) {
				hi = len(jpg)
			}
			chunk = encodeChunk(chunk, frameID, total, i, jpg[lo:hi])
			if err := video.Send(chunk); err != nil {
				return
			}
		}
	}
}
