package ui

import (
	"net/url"
	"strings"
	"testing"

	"fyne.io/fyne/v2/test"
	"remote-desktop/internal/host"
)

func TestPairingLinkAndClipboard(t *testing.T) {
	a := test.NewApp()
	defer a.Quit()
	cfg := host.Config{Room: "office & laptop", Token: "code+with?symbols"}
	link := shareURL("https://staging.example.test/", cfg)
	u, err := url.Parse(link)
	if err != nil {
		t.Fatal(err)
	}
	if u.Path != "/" || u.Query().Has("section") || u.Query().Get("room") != cfg.Room {
		t.Fatalf("pairing link did not preserve a room-only route: %s", link)
	}
	if u.Query().Has("code") || strings.Contains(link, cfg.Token) {
		t.Fatal("pairing link exposes the access code in browser history and referrers")
	}
	if u.Query().Get("transport") != "direct" {
		t.Fatalf("direct mode pairing link did not select direct transport: %s", link)
	}
	var copied string
	stopped := false
	v, err := newHostView(cfg, link, func(value string) { copied = value }, func() { stopped = true })
	if err != nil {
		t.Fatal(err)
	}
	test.Tap(v.copyRoom)
	if copied != cfg.Room || v.feedback.Text != "Room copied to clipboard." {
		t.Fatal("room action did not copy and confirm the room")
	}
	test.Tap(v.copyCode)
	if copied != cfg.Token || v.feedback.Text != "Access code copied to clipboard." {
		t.Fatal("code action did not copy and confirm the code")
	}
	test.Tap(v.copyLink)
	if copied != link || v.feedback.Text != "Connection link copied to clipboard." {
		t.Fatal("link action did not copy and confirm the full pairing link")
	}
	test.Tap(v.stop)
	if !stopped {
		t.Fatal("stop sharing did not invoke the window close action")
	}
}

func TestRelayPairingLinkSelectsMatchingTransport(t *testing.T) {
	u, err := url.Parse(shareURL("https://staging.example.test", host.Config{Room: "relay", Token: "test-code", PreferRelay: true}))
	if err != nil {
		t.Fatal(err)
	}
	if u.Query().Get("transport") != "wisp" {
		t.Fatal("relay host link would open an incompatible direct viewer")
	}
}

func TestStatusExplainsSharingAndErrors(t *testing.T) {
	a := test.NewApp()
	defer a.Quit()
	v, err := newHostView(host.Config{Room: "demo", Token: "demo-code"}, "https://example.test/", func(string) {}, func() {})
	if err != nil {
		t.Fatal(err)
	}
	v.setStatus("connected", "")
	if !strings.Contains(v.feedback.Text, "control this computer") {
		t.Fatal("connected status must make remote control visible")
	}
	detail := "The signaling service is unavailable. Check your network connection and try again."
	v.setStatus("error", detail)
	if v.feedback.Text != detail {
		t.Fatal("connection error must remain readable without truncation")
	}
	v.setStatus("viewer-left", "")
	if strings.Contains(v.feedback.Text, detail) {
		t.Fatal("ready state must clear the previous error")
	}
}
