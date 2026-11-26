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
	host := join("relay-test", "host", "code", true)
	var hd relay.Description
	if err := json.Unmarshal(readType(t, host, "relay").Data, &hd); err != nil {
		t.Fatal(err)
	}
	if hd.Port != 8443 || hd.VideoPort == 0 || hd.InputPort == 0 || hd.Ticket == "" || hd.URL != "https://127.0.0.1:8443/" {
		t.Fatalf("incomplete relay description: port %d", hd.Port)
	}
	rejected := join("relay-test", "viewer", "wrong", true)
	readType(t, rejected, "error")
	mismatch := join("relay-test", "viewer", "code", false)
	readType(t, mismatch, "error")
	viewer := join("relay-test", "viewer", "code", true)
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
	replacement := join("relay-test", "host", "code", true)
	var replacementDescription relay.Description
	if err := json.Unmarshal(readType(t, replacement, "relay").Data, &replacementDescription); err != nil {
		t.Fatal(err)
	}
	if replacementDescription.Ticket == hd.Ticket {
		t.Fatal("reconnection reused a revoked ticket")
	}
	detach("relay-test", "host", oldHost)
	replacementViewer := join("relay-test", "viewer", "code", true)
	readType(t, replacementViewer, "relay")
	readType(t, replacement, "peer-joined")
	directHost := join("direct-test", "host", "direct-code", false)
	if err := directHost.WriteJSON(msg{Type: "offer", Data: json.RawMessage(`{"sdp":"direct"}`)}); err != nil {
		t.Fatal(err)
	}
	directViewer := join("direct-test", "viewer", "direct-code", false)
	if got := string(readType(t, directViewer, "offer").Data); got != `{"sdp":"direct"}` {
		t.Fatalf("direct offer changed: %s", got)
	}
}
