// Signaling server: the only piece that runs on your site. It pairs one host
// and one viewer per room, checks a shared token, and relays (or briefly
// buffers) the WebRTC offer/answer/ICE between them. It never sees the media or
// input — those go peer-to-peer, DTLS-encrypted.
//
//	RD_SIGNAL_ADDR  listen address (default :8777)
//	RD_TOKEN        shared secret every peer must send (required in production)
package main

import (
	"encoding/json"
	"log"
	"net/http"
	"os"
	"sync"

	"github.com/gorilla/websocket"
)

type msg struct {
	Type  string          `json:"type"`
	Room  string          `json:"room,omitempty"`
	Role  string          `json:"role,omitempty"`
	Token string          `json:"token,omitempty"`
	Data  json.RawMessage `json:"data,omitempty"`
}

type peer struct {
	conn *websocket.Conn
	mu   sync.Mutex
}

func (p *peer) send(m msg) {
	p.mu.Lock()
	defer p.mu.Unlock()
	_ = p.conn.WriteJSON(m)
}

type room struct {
	host, viewer *peer
	buffered     []msg  // messages waiting for the other side to arrive
	code         string // per-session code; both peers must present the same one
	codeSet      bool
}

var (
	upgrader = websocket.Upgrader{CheckOrigin: func(*http.Request) bool { return true }}
	rooms    = map[string]*room{}
	roomsMu  sync.Mutex
	token    = os.Getenv("RD_TOKEN")
)

func main() {
	addr := os.Getenv("RD_SIGNAL_ADDR")
	if addr == "" {
		addr = ":8777"
	}
	http.HandleFunc("/rd-signal", handle)
	http.HandleFunc("/healthz", func(w http.ResponseWriter, _ *http.Request) { w.Write([]byte("ok")) })
	// Optional: serve the viewer page from the same origin, so local testing is
	// one process (page + WebSocket share an origin, which the client requires).
	if dir := os.Getenv("RD_WEB_DIR"); dir != "" {
		http.Handle("/", http.FileServer(http.Dir(dir)))
		log.Printf("serving viewer from %s", dir)
	}
	log.Printf("rd signaling on %s", addr)
	log.Fatal(http.ListenAndServe(addr, nil))
}

func handle(w http.ResponseWriter, r *http.Request) {
	conn, err := upgrader.Upgrade(w, r, nil)
	if err != nil {
		return
	}
	defer conn.Close()

	var join msg
	if err := conn.ReadJSON(&join); err != nil || join.Type != "join" || join.Room == "" {
		return
	}
	if token != "" && join.Token != token {
		conn.WriteJSON(msg{Type: "error", Data: json.RawMessage(`"bad token"`)})
		return
	}
	_, _, ok := attach(join.Room, join.Role, join.Token, &peer{conn: conn})
	if !ok {
		conn.WriteJSON(msg{Type: "error", Data: json.RawMessage(`"wrong code for this room"`)})
		return
	}
	defer detach(join.Room, join.Role)

	for {
		var m msg
		if err := conn.ReadJSON(&m); err != nil {
			return
		}
		roomsMu.Lock()
		rm := rooms[join.Room]
		dst := rm.viewer
		if join.Role == "viewer" {
			dst = rm.host
		}
		if dst == nil {
			rm.buffered = append(rm.buffered, m) // hold until the peer joins
		}
		roomsMu.Unlock()
		if dst != nil {
			dst.send(m)
		}
	}
}

func attach(id, role, code string, p *peer) (self, other *peer, ok bool) {
	roomsMu.Lock()
	defer roomsMu.Unlock()
	rm := rooms[id]
	if rm == nil {
		rm = &room{}
		rooms[id] = rm
	}
	// The first peer in a room fixes its code; the second must match it. This
	// makes the per-session code the secret, with no global shared token.
	if !rm.codeSet {
		rm.code, rm.codeSet = code, true
	} else if rm.code != code {
		if rm.host == nil && rm.viewer == nil {
			delete(rooms, id) // empty room we just created for a rejected joiner
		}
		return nil, nil, false
	}
	if role == "viewer" {
		rm.viewer = p
		if rm.host != nil {
			rm.host.send(msg{Type: "peer-joined"})
		}
	} else {
		rm.host = p
		if rm.viewer != nil {
			rm.viewer.send(msg{Type: "peer-joined"})
		}
	}
	// Flush anything buffered for the newcomer.
	for _, m := range rm.buffered {
		p.send(m)
	}
	rm.buffered = nil
	return p, nil, true
}

func detach(id, role string) {
	roomsMu.Lock()
	defer roomsMu.Unlock()
	rm := rooms[id]
	if rm == nil {
		return
	}
	if role == "viewer" {
		rm.viewer = nil
		if rm.host != nil {
			rm.host.send(msg{Type: "peer-left"})
		}
	} else {
		rm.host = nil
		if rm.viewer != nil {
			rm.viewer.send(msg{Type: "peer-left"})
		}
	}
	if rm.host == nil && rm.viewer == nil {
		delete(rooms, id)
	}
}
