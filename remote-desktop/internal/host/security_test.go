package host

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gorilla/websocket"
)

func TestSignalingURLRequiresAuthenticatedTLS(t *testing.T) {
	valid := []string{"wss://abstracteducation.loan/rd-signal/staging", "ws://127.0.0.1:8777/rd-signal"}
	for _, value := range valid {
		if _, err := signalingURL(value); err != nil {
			t.Errorf("valid signaling URL %q rejected: %v", value, err)
		}
	}
	invalid := []string{"https://example.test/rd-signal", "ws://example.test/rd-signal", "wss://user@example.test/rd-signal", "wss://example.test/rd-signal?token=secret", "wss://example.test/rd-signal#fragment", "://bad"}
	for _, value := range invalid {
		if _, err := signalingURL(value); err == nil {
			t.Errorf("unsafe signaling URL %q accepted", value)
		}
	}
}

func TestRelayStartupDoesNotRequireInteractiveCallback(t *testing.T) {
	started := canStartRelay(Config{Relay: &RelaySession{}, AllowUnattended: true}, false)
	if !started {
		t.Fatal("explicit unattended relay was blocked by an interactive-only callback requirement")
	}
	if !authorize(context.Background(), Config{AllowUnattended: true}) {
		t.Fatal("explicit unattended authorization was not honored")
	}
	if authorize(context.Background(), Config{}) {
		t.Fatal("host authorized unattended access without explicit opt-in")
	}
}

func TestViewerWaitingBeforeHostReceivesOffer(t *testing.T) {
	upgrader := websocket.Upgrader{CheckOrigin: func(*http.Request) bool { return true }}
	connected := make(chan *websocket.Conn, 1)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		conn, err := upgrader.Upgrade(w, r, nil)
		if err != nil {
			return
		}
		var join sigMsg
		if conn.ReadJSON(&join) == nil && join.Role == "host" {
			connected <- conn
			<-r.Context().Done()
		}
	}))
	defer server.Close()
	address := "ws" + strings.TrimPrefix(server.URL, "http")
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	done := make(chan error, 1)
	go func() {
		done <- Run(ctx, Config{SignalURL: address, Room: "test", Token: "test-code", AllowUnattended: true}, nil)
	}()
	var signaling *websocket.Conn
	select {
	case signaling = <-connected:
	case <-time.After(5 * time.Second):
		t.Fatal("host did not connect")
	}
	defer signaling.Close()
	if err := signaling.WriteJSON(sigMsg{Type: "peer-joined"}); err != nil {
		t.Fatal(err)
	}
	if err := signaling.SetReadDeadline(time.Now().Add(5 * time.Second)); err != nil {
		t.Fatal(err)
	}
	for {
		var msg sigMsg
		if err := signaling.ReadJSON(&msg); err != nil {
			t.Fatal(err)
		}
		if msg.Type == "offer" {
			break
		}
	}
	cancel()
	if err := <-done; !errors.Is(err, context.Canceled) {
		t.Fatalf("host did not stop after successful signaling: %v", err)
	}
}

func TestRoundTripReplyPreservesNonceAndRejectsInput(t *testing.T) {
	request := []byte{6, 0, 1, 2, 3, 4, 1, 2, 3, 4}
	answer := roundTripReply(request)
	if len(answer) != 10 || answer[1] != 1 || string(answer[2:]) != string(request[2:]) {
		t.Fatalf("invalid round-trip response: %v", answer)
	}
	if roundTripReply([]byte{1, 0, 0, 0, 0}) != nil || roundTripReply(request[:9]) != nil {
		t.Fatal("ordinary input or truncated probes must not receive a pong")
	}
}

func TestAuthorizationIsRequiredAndFailureIsReported(t *testing.T) {
	if authorize(context.Background(), Config{}) {
		t.Fatal("host authorized a viewer without a user decision")
	}
	requests := 0
	allowed := authorize(context.Background(), Config{Authorize: func(context.Context) error {
		requests++
		return nil
	}})
	if !allowed || requests != 1 {
		t.Fatal("explicit user approval was not honored")
	}
	denied := authorize(context.Background(), Config{Authorize: func(context.Context) error {
		return errors.New("denied")
	}})
	if denied {
		t.Fatal("denied viewer was authorized")
	}
	var phase, detail string
	authorize(context.Background(), Config{
		Authorize: func(context.Context) error { return errors.New("denied") },
		OnEvent:   func(p, d string) { phase, detail = p, d },
	})
	if phase != "denied" || !strings.Contains(detail, "denied") {
		t.Fatalf("denial was not reported: %q %q", phase, detail)
	}
}
