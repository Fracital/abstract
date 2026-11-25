// A headless viewer used only to test the host pipeline locally: connects to
// signaling, answers the host's WebRTC offer, reassembles JPEG frames, and
// reports how many it got, their size, and whether they're black (which would
// mean the host lacks macOS Screen Recording permission).
package main

import (
	"bytes"
	"encoding/binary"
	"encoding/json"
	"image"
	"image/jpeg"
	"log"
	"os"
	"time"

	"github.com/gorilla/websocket"
	"github.com/pion/webrtc/v4"
)

type sig struct {
	Type  string          `json:"type"`
	Room  string          `json:"room,omitempty"`
	Role  string          `json:"role,omitempty"`
	Token string          `json:"token,omitempty"`
	Data  json.RawMessage `json:"data,omitempty"`
}

func main() {
	url := os.Getenv("SIG")
	if url == "" {
		url = "ws://127.0.0.1:8777/rd-signal"
	}
	room := envOr("ROOM", "mac")
	token := os.Getenv("RD_TOKEN")

	ws, _, err := websocket.DefaultDialer.Dial(url, nil)
	if err != nil {
		log.Fatal("dial:", err)
	}
	ws.WriteJSON(sig{Type: "join", Room: room, Role: "viewer", Token: token})

	pc, _ := webrtc.NewPeerConnection(webrtc.Configuration{
		ICEServers: []webrtc.ICEServer{{URLs: []string{"stun:stun.l.google.com:19302"}}},
	})
	pc.OnICECandidate(func(c *webrtc.ICECandidate) {
		if c != nil {
			d, _ := json.Marshal(c.ToJSON())
			ws.WriteJSON(sig{Type: "candidate", Data: d})
		}
	})
	pc.OnConnectionStateChange(func(s webrtc.PeerConnectionState) { log.Println("state:", s) })

	frames := make(chan image.Image, 4)
	type asm struct {
		id    uint32
		total uint16
		got   uint16
		parts [][]byte
	}
	var cur asm
	pc.OnDataChannel(func(dc *webrtc.DataChannel) {
		if dc.Label() != "video" {
			return
		}
		dc.OnMessage(func(m webrtc.DataChannelMessage) {
			b := m.Data
			if len(b) < 8 {
				return
			}
			id := binary.BigEndian.Uint32(b[0:4])
			total := binary.BigEndian.Uint16(b[4:6])
			idx := binary.BigEndian.Uint16(b[6:8])
			if id != cur.id {
				if id < cur.id {
					return
				}
				cur = asm{id: id, total: total, parts: make([][]byte, total)}
			}
			if cur.parts[idx] == nil {
				cur.parts[idx] = append([]byte(nil), b[8:]...)
				cur.got++
			}
			if cur.got == cur.total {
				var buf []byte
				for _, p := range cur.parts {
					buf = append(buf, p...)
				}
				if img, err := jpeg.Decode(bytes.NewReader(buf)); err == nil {
					select {
					case frames <- img:
					default:
					}
				}
				cur = asm{}
			}
		})
	})

	// Signaling loop.
	go func() {
		for {
			var m sig
			if err := ws.ReadJSON(&m); err != nil {
				return
			}
			switch m.Type {
			case "offer":
				var o webrtc.SessionDescription
				json.Unmarshal(m.Data, &o)
				pc.SetRemoteDescription(o)
				ans, _ := pc.CreateAnswer(nil)
				pc.SetLocalDescription(ans)
				d, _ := json.Marshal(ans)
				ws.WriteJSON(sig{Type: "answer", Data: d})
			case "candidate":
				var c webrtc.ICECandidateInit
				json.Unmarshal(m.Data, &c)
				pc.AddICECandidate(c)
			}
		}
	}()

	got := 0
	deadline := time.After(20 * time.Second)
	for {
		select {
		case img := <-frames:
			got++
			b := img.Bounds()
			if got >= 5 {
				lum := avgLuma(img)
				log.Printf("RESULT: received %d frames, size %dx%d, avg brightness %.1f/255 -> %s",
					got, b.Dx(), b.Dy(), lum, verdict(lum))
				return
			}
		case <-deadline:
			if got == 0 {
				log.Fatal("RESULT: 0 frames in 20s — pipeline not delivering (check host permission / connection)")
			}
			log.Printf("RESULT: only %d frames", got)
			return
		}
	}
}

func verdict(l float64) string {
	if l < 3 {
		return "BLACK (host likely missing Screen Recording permission)"
	}
	return "REAL SCREEN CONTENT ✓"
}

func avgLuma(img image.Image) float64 {
	b := img.Bounds()
	var sum, n float64
	for y := b.Min.Y; y < b.Max.Y; y += 17 {
		for x := b.Min.X; x < b.Max.X; x += 17 {
			r, g, bl, _ := img.At(x, y).RGBA()
			sum += 0.299*float64(r>>8) + 0.587*float64(g>>8) + 0.114*float64(bl>>8)
			n++
		}
	}
	if n == 0 {
		return 0
	}
	return sum / n
}

func envOr(k, d string) string {
	if v := os.Getenv(k); v != "" {
		return v
	}
	return d
}
