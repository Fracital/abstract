package wisp

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/binary"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"remote-desktop/internal/relay"

	"github.com/gorilla/websocket"
)

func upgradeTestWisp(w http.ResponseWriter, r *http.Request) (*websocket.Conn, error) {
	return (&websocket.Upgrader{Subprotocols: []string{"wisp-v2"}, CheckOrigin: func(*http.Request) bool { return true }}).Upgrade(w, r, http.Header{"Sec-WebSocket-Protocol": []string{"wisp-v2"}})
}

func wsPacket(kind byte, stream uint32, payload []byte) []byte {
	data := append([]byte{kind}, make([]byte, 4)...)
	binary.LittleEndian.PutUint32(data[1:5], stream)
	return append(data, payload...)
}

func TestSecureWebSocketBridge(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/rd-wisp/staging" {
			t.Error("scoped relay path was not preserved")
			return
		}
		if r.Header.Get("Origin") != "https://staging.abstracteducation.loan" {
			t.Error("missing staging Origin")
			return
		}
		conn, err := upgradeTestWisp(w, r)
		if err != nil {
			return
		}
		defer conn.Close()
		if err := conn.WriteMessage(websocket.BinaryMessage, wsPacket(5, 0, []byte{2, 0, 2, 1, 0, 0, 0, 1})); err != nil {
			return
		}
		_, auth, err := conn.ReadMessage()
		if err != nil || !bytes.Contains(auth, []byte{2, 'r', 'd', 'l', 'o', 'o', 'p', 'b', 'a', 'c', 'k', '-', 't', 'e', 's', 't', '-', 'o', 'n', 'l', 'y'}) {
			t.Error("incorrect Wisp password extension")
			return
		}
		_, connect, err := conn.ReadMessage()
		if err != nil || len(connect) != 17 || connect[0] != 1 || connect[5] != 1 || string(connect[8:]) != "127.0.0.1" {
			t.Errorf("incorrect Wisp CONNECT: %x %v", connect, err)
			return
		}
		_ = conn.WriteMessage(websocket.BinaryMessage, wsPacket(2, 1, []byte("test frame")))
		for {
			_, data, err := conn.ReadMessage()
			if err != nil {
				return
			}
			if data[0] == 2 && bytes.Equal(data[5:], []byte{0, 0, 0, 5, 'i', 'n', 'p', 'u', 't'}) {
				_ = conn.WriteMessage(websocket.BinaryMessage, wsPacket(2, 1, []byte("response")))
			}
		}
	}))
	defer server.Close()
	description := testDescription()
	description.WSURL = "ws" + strings.TrimPrefix(server.URL, "http") + "/rd-wisp/staging"
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	client, err := startWebSocketBridge(ctx, description, 6082, "tcp")
	if err != nil {
		t.Fatal(err)
	}
	defer client.close()
	got := make([]byte, len("test frame"))
	if _, err := io.ReadFull(client.output, got); err != nil || string(got) != "test frame" {
		t.Fatalf("incoming TCP stream: %q %v", got, err)
	}
	if err := client.send([]byte("input")); err != nil {
		t.Fatal(err)
	}
	got = make([]byte, len("response"))
	if _, err := io.ReadFull(client.output, got); err != nil || string(got) != "response" {
		t.Fatalf("outgoing TCP stream: %q %v", got, err)
	}
}

func TestWebSocketBridgeRequiresAuthenticationAndTLS(t *testing.T) {
	description := testDescription()
	description.WSURL = "wss://user:password@example.com"
	if _, err := startWebSocketBridge(context.Background(), description, 6082, "tcp"); err == nil {
		t.Fatal("credential-bearing URL was accepted")
	}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		conn, err := upgradeTestWisp(w, r)
		if err != nil {
			return
		}
		defer conn.Close()
		_ = conn.WriteMessage(websocket.BinaryMessage, wsPacket(5, 0, []byte{2, 0}))
	}))
	defer server.Close()
	description.WSURL = "ws" + strings.TrimPrefix(server.URL, "http")
	if _, err := startWebSocketBridge(context.Background(), description, 6082, "tcp"); err == nil || !strings.Contains(err.Error(), "authentication") {
		t.Fatalf("unauthenticated relay was accepted: %v", err)
	}
}

func TestWebSocketUDPFraming(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		conn, err := upgradeTestWisp(w, r)
		if err != nil {
			return
		}
		defer conn.Close()
		_ = conn.WriteMessage(websocket.BinaryMessage, wsPacket(5, 0, []byte{2, 0, 2, 1, 0, 0, 0, 1}))
		_, _, _ = conn.ReadMessage()
		_, _, _ = conn.ReadMessage()
		_ = conn.WriteMessage(websocket.BinaryMessage, wsPacket(2, 1, []byte{255, 0, 0, 12}))
		_, _, _ = conn.ReadMessage()
	}))
	defer server.Close()
	description := testDescription()
	description.WSURL = "ws" + strings.TrimPrefix(server.URL, "http")
	client, err := startWebSocketBridge(context.Background(), description, 6081, "udp")
	if err != nil {
		t.Fatal(err)
	}
	defer client.close()
	got, err := client.readPacket(relay.MaxDatagram)
	if err != nil || !bytes.Equal(got, []byte{255, 0, 0, 12}) {
		t.Fatalf("UDP datagram framing changed: %x %v", got, err)
	}
	ticket, _ := base64.RawURLEncoding.DecodeString(description.Ticket)
	if err := client.send(ticket); err != nil {
		t.Fatal(err)
	}
}
