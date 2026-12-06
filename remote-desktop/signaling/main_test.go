package main

import (
	"encoding/base64"
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"remote-desktop/internal/relay"

	"github.com/gorilla/websocket"
)

func readType(t *testing.T, c *websocket.Conn, kind string) msg {
	t.Helper()
	c.SetReadDeadline(time.Now().Add(3 * time.Second))
	for {
		var m msg
		if err := c.ReadJSON(&m); err != nil {
			t.Fatal(err)
		}
		if m.Type == kind {
			return m
		}
	}
}

func TestSignalingKeepsAnIdlePeerAlive(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(handle))
	defer server.Close()
	conn, _, err := websocket.DefaultDialer.Dial("ws"+strings.TrimPrefix(server.URL, "http"), nil)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	if err := conn.WriteJSON(msg{Type: "join", Room: "keepalive", Role: "host", Token: "direct-code"}); err != nil {
		t.Fatal(err)
	}
	pings := make(chan struct{}, 1)
	conn.SetPingHandler(func(string) error {
		select {
		case pings <- struct{}{}:
		default:
		}
		return conn.WriteControl(websocket.PongMessage, nil, time.Now().Add(time.Second))
	})
	if err := conn.SetReadDeadline(time.Now().Add(35 * time.Second)); err != nil {
		t.Fatal(err)
	}
	for {
		if _, _, err := conn.NextReader(); err != nil {
			select {
			case <-pings:
				return
			default:
				t.Fatal(err)
			}
		}
		select {
		case <-pings:
			return
		default:
		}
	}
}

func TestSignalingIssuesScopedTicketsAndPreservesDirectPairing(t *testing.T) {
	b, err := relay.Listen(0, 0)
	if err != nil {
		t.Fatal(err)
	}
	oldBroker := relayBroker
	relayBroker = b
	t.Cleanup(func() { b.Close(); relayBroker = oldBroker })
	metadata.Lock()
	metadata.body = nil
	metadata.at = time.Time{}
	metadata.Unlock()
	discovery := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		fmt.Fprintf(w, `{"url":"","hashes":[{"algorithm":"sha-256","value":"%s"}]}`, base64.StdEncoding.EncodeToString(make([]byte, 32)))
	}))
	defer discovery.Close()
	t.Setenv("RD_WISP_HOST", "127.0.0.1")
	t.Setenv("RD_WISP_PORT", "8443")
	t.Setenv("RD_WISP_PASSWORD", "test-only")
	t.Setenv("RD_WISP_URL", "https://127.0.0.1:8443/")
	t.Setenv("RD_WISP_DISCOVERY", discovery.URL)
	t.Setenv("RD_WISP_WS_URL", "wss://abstracteducation.loan/rd-wisp/staging")
	server := httptest.NewServer(http.HandlerFunc(handle))
	defer server.Close()
	join := func(room, role, code string, wantRelay bool) *websocket.Conn {
		t.Helper()
		c, _, err := websocket.DefaultDialer.Dial("ws"+strings.TrimPrefix(server.URL, "http"), nil)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { c.Close() })
		if err := c.WriteJSON(msg{Type: "join", Room: room, Role: role, Token: code, Relay: wantRelay}); err != nil {
			t.Fatal(err)
		}
		return c
	}
	host := join("relay-test", "host", "test-code", true)
	viewer := join("relay-test", "viewer", "test-code", true)
	var hd relay.Description
	if err := json.Unmarshal(readType(t, host, "relay").Data, &hd); err != nil {
		t.Fatal(err)
	}
	if hd.Port != 8443 || hd.VideoPort == 0 || hd.InputPort == 0 || hd.Ticket == "" || hd.URL != "https://127.0.0.1:8443/" || hd.WSURL != "wss://abstracteducation.loan/rd-wisp/staging" {
		t.Fatalf("incomplete relay description: port %d", hd.Port)
	}
	rejected := join("relay-test", "viewer", "wrong-code", true)
	readType(t, rejected, "error")
	mismatch := join("relay-test", "viewer", "test-code", false)
	readType(t, mismatch, "error")
	var vd relay.Description
	if err := json.Unmarshal(readType(t, viewer, "relay").Data, &vd); err != nil {
		t.Fatal(err)
	}
	if vd.Ticket == hd.Ticket {
		t.Fatal("roles share the same ticket")
	}
	roomsMu.Lock()
	oldHost := rooms["relay-test"].host
	roomsMu.Unlock()
	viewer.Close()
	readType(t, host, "peer-left")
	c, err := net.Dial("tcp4", fmt.Sprintf("127.0.0.1:%d", hd.InputPort))
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()
	raw, err := base64.RawURLEncoding.DecodeString(hd.Ticket)
	if err != nil {
		t.Fatal(err)
	}
	c.SetDeadline(time.Now().Add(time.Second))
	relay.WritePacket(c, raw)
	if _, err := relay.ReadPacket(c, relay.MaxInput); err == nil {
		t.Fatal("disconnect left tickets usable")
	}
	host.Close()
	replacement := join("relay-test", "host", "test-code", true)
	replacementViewer := join("relay-test", "viewer", "test-code", true)
	var replacementDescription relay.Description
	if err := json.Unmarshal(readType(t, replacement, "relay").Data, &replacementDescription); err != nil {
		t.Fatal(err)
	}
	if replacementDescription.Ticket == hd.Ticket {
		t.Fatal("reconnection reused a revoked ticket")
	}
	detach("relay-test", "host", oldHost)
	readType(t, replacementViewer, "relay")
	waitingViewer := join("viewer-first", "viewer", "direct-code", false)
	waitingHost := join("viewer-first", "host", "direct-code", false)
	readType(t, waitingViewer, "peer-joined")
	if err := waitingHost.SetReadDeadline(time.Now().Add(100 * time.Millisecond)); err != nil {
		t.Fatal(err)
	}
	var unexpected msg
	if err := waitingHost.ReadJSON(&unexpected); err == nil {
		t.Fatalf("host received a duplicate offer trigger: %q", unexpected.Type)
	}
	roomsMu.Lock()
	if rooms["early-direct"] != nil || rooms["direct-test"] != nil {
		roomsMu.Unlock()
		t.Fatal("direct pairing rooms were not cleaned up")
	}
	roomsMu.Unlock()
	earlyHost := join("early-direct", "host", "direct-code", false)
	if err := earlyHost.SetReadDeadline(time.Now().Add(100 * time.Millisecond)); err != nil {
		t.Fatal(err)
	}
	var early msg
	if err := earlyHost.ReadJSON(&early); err == nil {
		t.Fatalf("host without a viewer received %q and could offer too early", early.Type)
	}
	// Gorilla requires a fresh connection after an intentional read timeout.
	earlyHost.Close()
	earlyHost = join("early-direct", "host", "direct-code", false)
	earlyViewer := join("early-direct", "viewer", "direct-code", false)
	readType(t, earlyHost, "peer-joined")
	if err := earlyHost.WriteJSON(msg{Type: "offer", Data: json.RawMessage(`{"sdp":"early"}`)}); err != nil {
		t.Fatal(err)
	}
	if got := string(readType(t, earlyViewer, "offer").Data); got != `{"sdp":"early"}` {
		t.Fatalf("host-first offer changed: %s", got)
	}
	directHost := join("direct-test", "host", "direct-code", false)
	directViewer := join("direct-test", "viewer", "direct-code", false)
	readType(t, directHost, "peer-joined")
	if err := directHost.WriteJSON(msg{Type: "offer", Data: json.RawMessage(`{"sdp":"direct"}`)}); err != nil {
		t.Fatal(err)
	}
	if got := string(readType(t, directViewer, "offer").Data); got != `{"sdp":"direct"}` {
		t.Fatalf("direct offer changed: %s", got)
	}
}
