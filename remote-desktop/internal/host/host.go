// Package host is the shared core of the remote-desktop servers: it captures
// the screen, streams it to a browser over an encrypted WebRTC datachannel, and
// injects the viewer's input through a per-OS Injector. The three *-server
// folders are thin wrappers that supply the native Injector for their platform.
package host

import (
	"context"
	"encoding/json"
	"log"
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
			select {
			case <-ctx.Done():
			case <-time.After(2 * time.Second):
			}
		}
	}
	return ctx.Err()
}

func serve(ctx context.Context, cfg Config, inj Injector) error {
	ws, _, err := websocket.DefaultDialer.DialContext(ctx, cfg.SignalURL, nil)
	if err != nil {
		return err
	}
	defer ws.Close()
	if err := ws.WriteJSON(sigMsg{Type: "join", Room: cfg.Room, Role: "host", Token: cfg.Token}); err != nil {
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
	input.OnMessage(func(m webrtc.DataChannelMessage) {
		if e, ok := decodeInput(m.Data); ok {
			apply(inj, e)
		}
	})

	pc.OnICECandidate(func(c *webrtc.ICECandidate) {
		if c == nil {
			return
		}
		data, _ := json.Marshal(c.ToJSON())
		_ = ws.WriteJSON(sigMsg{Type: "candidate", Data: data})
	})

	captureCtx, stopCapture := context.WithCancel(ctx)
	defer stopCapture()
	video.OnOpen(func() { go captureLoop(captureCtx, cfg, video) })

	connClosed := make(chan struct{})
	pc.OnConnectionStateChange(func(s webrtc.PeerConnectionState) {
		log.Printf("peer state: %s", s)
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
	if err := ws.WriteJSON(sigMsg{Type: "offer", Data: data}); err != nil {
		return err
	}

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
			return nil
		}
	}
}

func captureLoop(ctx context.Context, cfg Config, video *webrtc.DataChannel) {
	g := newGrabber(cfg.Display, cfg.Quality)
	interval := time.Second / time.Duration(cfg.FPS)
	ticker := time.NewTicker(interval)
	defer ticker.Stop()
	var frameID uint32
	chunk := make([]byte, 0, chunkSize+videoHeaderLen)
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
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
