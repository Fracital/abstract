// Signaling pairs one host and one viewer by room/code. It brokers WebRTC
// negotiation and, when configured, a restricted Wisp relay description. Media
// is either direct DTLS WebRTC or QUIC WebTransport through that relay.
//
//	RD_SIGNAL_ADDR  listen address (default :8777)
//	RD_TOKEN        optional legacy global code
//	RD_WISP_*       optional dedicated RDP relay address, discovery and password
package main

import (
	"crypto/subtle"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"

	"remote-desktop/internal/relay"

	"github.com/gorilla/websocket"
)

type msg struct {
	Type  string          `json:"type"`
	Room  string          `json:"room,omitempty"`
	Role  string          `json:"role,omitempty"`
	Token string          `json:"token,omitempty"`
	Data  json.RawMessage `json:"data,omitempty"`
	Relay bool            `json:"relay,omitempty"`
}

type peer struct {
	conn      *websocket.Conn
	mu        sync.Mutex
	closeOnce sync.Once
}

func (p *peer) close() {
	p.closeOnce.Do(func() { p.conn.Close() })
}

func (p *peer) keepalive() {
	ticker := time.NewTicker(30 * time.Second)
	defer ticker.Stop()
	defer p.close()
	for range ticker.C {
		p.mu.Lock()
		_ = p.conn.SetWriteDeadline(time.Now().Add(5 * time.Second))
		err := p.conn.WriteControl(websocket.PingMessage, nil, time.Now().Add(5*time.Second))
		p.mu.Unlock()
		if err != nil {
			return
		}
	}
}

func (p *peer) send(m msg) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if err := p.conn.SetWriteDeadline(time.Now().Add(3 * time.Second)); err != nil {
		log.Printf("signaling deadline: %v", err)
		p.close()
		return
	}
	if err := p.conn.WriteJSON(m); err != nil {
		log.Printf("signaling write: %v", err)
		p.close()
	}
}

type room struct {
	host, viewer             *peer
	buffered                 []msg  // messages waiting for the other side to arrive
	code                     string // per-session code; both peers must present the same one
	codeSet                  bool
	relayMode                bool
	relaySent                bool
	hostTicket, viewerTicket string
	revoke                   func()
}

var (
	upgrader = websocket.Upgrader{CheckOrigin: func(r *http.Request) bool {
		origin := r.Header.Get("Origin")
		if origin == "" {
			return true // Native clients do not send a browser Origin.
		}
		address, err := url.Parse(origin)
		if err != nil || (address.Scheme != "https" && address.Scheme != "http") || address.Host == "" {
			return false
		}
		return strings.EqualFold(address.Host, r.Host)
	}}
	rooms       = map[string]*room{}
	roomsMu     sync.Mutex
	token       = os.Getenv("RD_TOKEN")
	relayBroker *relay.Broker
	metadata    = struct {
		sync.RWMutex
		at   time.Time
		body json.RawMessage
	}{}
)

func relayDescription(ticket string) (relay.Description, error) {
	var description relay.Description
	if os.Getenv("RD_WISP_HOST") == "" || os.Getenv("RD_WISP_PORT") == "" || os.Getenv("RD_WISP_PASSWORD") == "" {
		return description, fmt.Errorf("relay is not configured")
	}
	port, err := strconv.Atoi(os.Getenv("RD_WISP_PORT"))
	if err != nil || port < 1 || port > 65535 {
		return description, fmt.Errorf("invalid RD_WISP_PORT")
	}
	body, err := relayMetadata()
	if err != nil {
		return description, err
	}
	if err := json.Unmarshal(body, &description); err != nil {
		return description, err
	}
	if url := os.Getenv("RD_WISP_URL"); url != "" {
		description.URL = url
	}
	if description.URL == "" {
		return description, fmt.Errorf("relay metadata has no URL; configure RD_WISP_URL")
	}
	if os.Getenv("RD_WISP_WS_URL") != "" {
		address, err := url.Parse(os.Getenv("RD_WISP_WS_URL"))
		if err != nil || (address.Scheme != "wss" && address.Scheme != "ws") || address.Host == "" || address.User != nil || address.RawQuery != "" || address.Fragment != "" {
			return description, fmt.Errorf("invalid RD_WISP_WS_URL")
		}
		description.WSURL = address.String()
	}
	description.Host = os.Getenv("RD_WISP_HOST")
	description.Port = port
	description.Password = os.Getenv("RD_WISP_PASSWORD")
	description.Ticket = ticket
	description.VideoPort, description.InputPort = relayBroker.Ports()
	return description, nil
}

func relayMetadata() (json.RawMessage, error) {
	metadata.RLock()
	if time.Since(metadata.at) < 30*time.Second && len(metadata.body) > 0 {
		body := metadata.body
		metadata.RUnlock()
		return body, nil
	}
	metadata.RUnlock()
	metadata.Lock()
	defer metadata.Unlock()
	if time.Since(metadata.at) < 30*time.Second && len(metadata.body) > 0 {
		return metadata.body, nil
	}
	client := http.Client{Timeout: 3 * time.Second}
	discovery := os.Getenv("RD_WISP_DISCOVERY")
	if discovery == "" {
		discovery = "http://127.0.0.1:6092/webtransport.json"
	}
	response, err := client.Get(discovery)
	if err != nil {
		return nil, err
	}
	defer response.Body.Close()
	body, err := io.ReadAll(io.LimitReader(response.Body, 16384))
	if err != nil {
		return nil, fmt.Errorf("relay metadata: %w", err)
	}
	if response.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("relay metadata returned HTTP %d", response.StatusCode)
	}
	var document struct {
		URL    string `json:"url"`
		Hashes []struct {
			Algorithm string `json:"algorithm"`
			Value     string `json:"value"`
		} `json:"hashes"`
	}
	if json.Unmarshal(body, &document) != nil || len(document.Hashes) == 0 {
		return nil, fmt.Errorf("relay metadata has no certificate pin")
	}
	metadata.at = time.Now()
	metadata.body = body
	return body, nil
}

func main() {
	if os.Getenv("RD_WISP_HOST") != "" {
		var err error
		relayBroker, err = relay.Listen(relay.VideoPort, relay.InputPort)
		if err != nil {
			log.Fatalf("relay pairing listeners: %v", err)
		}
		defer relayBroker.Close()
		log.Printf("relay pairing on loopback UDP %d / TCP %d", relay.VideoPort, relay.InputPort)
	}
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
	conn.SetReadLimit(65536)

	var join msg
	_ = conn.SetReadDeadline(time.Now().Add(15 * time.Second))
	if err := conn.ReadJSON(&join); err != nil || join.Type != "join" || len(join.Room) < 1 || len(join.Room) > 128 || len(join.Token) < 8 || len(join.Token) > 256 {
		return
	}
	_ = conn.SetReadDeadline(time.Time{})
	conn.SetPongHandler(func(string) error { return conn.SetReadDeadline(time.Now().Add(90 * time.Second)) })
	if token != "" && subtle.ConstantTimeCompare([]byte(join.Token), []byte(token)) != 1 {
		conn.WriteJSON(msg{Type: "error", Data: json.RawMessage(`"bad token"`)})
		return
	}
	p := &peer{conn: conn}
	go p.keepalive()
	_, err = attach(join.Room, join.Role, join.Token, join.Relay, p)
	if err != nil {
		p.send(msg{Type: "error", Data: mustJSON(err.Error())})
		return
	}
	defer detach(join.Room, join.Role, p)
	if join.Relay {
		if err := startRelay(join.Room); err != nil {
			log.Printf("relay metadata: %v", err)
			p.send(msg{Type: "error", Data: mustJSON("Relay unavailable; retry or use direct WebRTC.")})
			return
		}
	}

	for {
		var m msg
		if err := conn.ReadJSON(&m); err != nil {
			return
		}
		_ = conn.SetReadDeadline(time.Now().Add(90 * time.Second))
		if m.Type == "keepalive" {
			continue
		}
		if m.Type != "offer" && m.Type != "answer" && m.Type != "candidate" {
			p.send(msg{Type: "error", Data: mustJSON("Unsupported signaling message.")})
			return
		}
		roomsMu.Lock()
		rm := rooms[join.Room]
		if rm == nil || (join.Role == "host" && rm.host != p) || (join.Role == "viewer" && rm.viewer != p) {
			roomsMu.Unlock()
			return
		}
		dst := rm.viewer
		if join.Role == "viewer" {
			dst = rm.host
		}
		if dst == nil {
			if len(rm.buffered) >= 256 {
				roomsMu.Unlock()
				p.send(msg{Type: "error", Data: mustJSON("Too many messages before pairing.")})
				return
			}
			rm.buffered = append(rm.buffered, m) // hold until the peer joins
		}
		roomsMu.Unlock()
		if dst != nil {
			dst.send(m)
		}
	}
}

func startRelay(id string) error {
	roomsMu.Lock()
	defer roomsMu.Unlock()
	rm := rooms[id]
	if rm == nil || rm.host == nil || rm.viewer == nil || rm.relaySent {
		return nil
	}
	host, err := relayDescription(rm.hostTicket)
	if err != nil {
		return err
	}
	viewer, err := relayDescription(rm.viewerTicket)
	if err != nil {
		return err
	}
	rm.relaySent = true
	rm.host.send(msg{Type: "relay", Data: mustJSON(host)})
	rm.viewer.send(msg{Type: "relay", Data: mustJSON(viewer)})
	return nil
}

func mustJSON(value any) json.RawMessage {
	data, _ := json.Marshal(value)
	return data
}

func attach(id, role, code string, wantRelay bool, p *peer) (string, error) {
	roomsMu.Lock()
	defer roomsMu.Unlock()
	if role != "host" && role != "viewer" {
		return "", fmt.Errorf("invalid role")
	}
	if wantRelay && relayBroker == nil {
		return "", fmt.Errorf("relay requires configured pairing")
	}
	rm := rooms[id]
	if rm == nil && len(rooms) >= 1024 {
		return "", fmt.Errorf("too many active rooms; try again later")
	}
	if rm == nil {
		rm = &room{relayMode: wantRelay}
		if wantRelay {
			var err error
			rm.hostTicket, rm.viewerTicket, rm.revoke, err = relayBroker.NewSession()
			if err != nil {
				log.Printf("relay session: %v", err)
				return "", fmt.Errorf("could not create relay session")
			}
		}
		rooms[id] = rm
	}
	// The first peer in a room fixes its code; the second must match it. This
	// makes the per-session code the secret, with no global shared token.
	if !rm.codeSet {
		rm.code, rm.codeSet = code, true
	} else if subtle.ConstantTimeCompare([]byte(rm.code), []byte(code)) != 1 {
		return "", fmt.Errorf("wrong code for this room")
	}
	if rm.relayMode != wantRelay {
		if rm.host == nil && rm.viewer == nil {
			if rm.revoke != nil {
				rm.revoke()
			}
			rm = &room{relayMode: wantRelay}
			if wantRelay {
				var err error
				rm.hostTicket, rm.viewerTicket, rm.revoke, err = relayBroker.NewSession()
				if err != nil {
					return "", fmt.Errorf("could not create relay session")
				}
			}
			rooms[id] = rm
		} else {
			return "", fmt.Errorf("transport mismatch: use -relay on the host and transport=wisp in the viewer, or use direct WebRTC on both")
		}
	}
	if (role == "viewer" && rm.viewer != nil) || (role == "host" && rm.host != nil) {
		return "", fmt.Errorf("this room already has a %s", role)
	}
	if role == "viewer" {
		rm.viewer = p
		if rm.host != nil {
			rm.host.send(msg{Type: "peer-joined"})
		}
	} else {
		rm.host = p
		if rm.viewer != nil {
			// Only the viewer needs host availability. The host already has a
			// viewer and must not create another offer for its own join.
			rm.viewer.send(msg{Type: "peer-joined"})
		}
	}
	// Flush anything buffered for the newcomer.
	for _, m := range rm.buffered {
		p.send(m)
	}
	rm.buffered = nil
	if role == "viewer" {
		return rm.viewerTicket, nil
	}
	return rm.hostTicket, nil
}

func detach(id, role string, p *peer) {
	roomsMu.Lock()
	defer roomsMu.Unlock()
	rm := rooms[id]
	if rm == nil || (role == "host" && rm.host != p) || (role == "viewer" && rm.viewer != p) {
		return
	}
	if rm.revoke != nil {
		rm.revoke()
		delete(rooms, id)
		other := rm.host
		if role == "host" {
			other = rm.viewer
		}
		if other != nil {
			other.send(msg{Type: "peer-left"})
			other.conn.Close()
		}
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
