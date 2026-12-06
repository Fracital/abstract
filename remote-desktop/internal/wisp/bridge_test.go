package wisp

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"image"
	"image/color"
	"image/jpeg"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"testing"
	"time"

	"remote-desktop/internal/relay"

	"github.com/gorilla/websocket"
)

func testDescription() Description {
	d := Description{Host: "127.0.0.1", Port: 8443, Password: "loopback-test-only", Ticket: base64.RawURLEncoding.EncodeToString(make([]byte, 32)), VideoPort: 6081, InputPort: 6082}
	d.Hashes = append(d.Hashes, struct {
		Algorithm string `json:"algorithm"`
		Value     string `json:"value"`
	}{"sha-256", "test-pin"})
	return d
}

// Opt-in fixture for the real browser viewer. It sends only a synthetic image
// and records input; it never captures the screen or injects OS events.
func TestBrowserWebTransport(t *testing.T) {
	signalURL := os.Getenv("RD_WISP_BROWSER_SIGNAL")
	if signalURL == "" {
		t.Skip("set RD_WISP_BROWSER_SIGNAL and RD_WISP_TEST_HELPER, then open the logged viewer URL")
	}
	helper := os.Getenv("RD_WISP_TEST_HELPER")
	if helper == "" {
		t.Fatal("RD_WISP_TEST_HELPER required")
	}
	dir := t.TempDir()
	if err := os.Symlink(helper, filepath.Join(dir, "rd-wisp")); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", dir+string(os.PathListSeparator)+os.Getenv("PATH"))
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Minute)
	defer cancel()
	signal, _, err := websocket.DefaultDialer.DialContext(ctx, signalURL, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer signal.Close()
	room := fmt.Sprintf("browser-%d", time.Now().UnixNano())
	const code = "browser-test-only"
	if err := signal.WriteJSON(map[string]any{"type": "join", "role": "host", "room": room, "token": code, "relay": true}); err != nil {
		t.Fatal(err)
	}
	var message struct {
		Type string          `json:"type"`
		Data json.RawMessage `json:"data"`
	}
	signal.SetReadDeadline(time.Now().Add(5 * time.Second))
	if err := signal.ReadJSON(&message); err != nil {
		t.Fatal(err)
	}
	if message.Type != "relay" {
		t.Fatalf("expected relay metadata, got %s", message.Type)
	}
	var description Description
	if err := json.Unmarshal(message.Data, &description); err != nil {
		t.Fatal(err)
	}
	viewerURL := os.Getenv("RD_WISP_BROWSER_URL")
	if viewerURL == "" {
		viewerURL = "http://127.0.0.1:5186/"
	}
	query := url.Values{"section": {"remote"}, "room": {room}, "code": {code}, "transport": {"wisp"}, "signal": {signalURL}}
	t.Logf("Open %s?%s; verify the red 320x180 image and FPS/RTT, then click the canvas and press/release A.", viewerURL, query.Encode())
	img := image.NewRGBA(image.Rect(0, 0, 320, 180))
	for y := 0; y < 180; y++ {
		for x := 0; x < 320; x++ {
			img.SetRGBA(x, y, color.RGBA{R: 200, G: 30, B: 20, A: 255})
		}
	}
	var encoded bytes.Buffer
	if err := jpeg.Encode(&encoded, img, &jpeg.Options{Quality: 80}); err != nil {
		t.Fatal(err)
	}
	frames := make(chan [][]byte, 1)
	inputs := make(chan []byte, 128)
	ready := make(chan struct{})
	done := make(chan error, 1)
	go func() {
		done <- Run(ctx, description, frames, func() {}, func(data []byte) {
			select {
			case inputs <- data:
			case <-ctx.Done():
			}
		}, func() { close(ready) })
	}()
	defer func() {
		cancel()
		select {
		case <-done:
		case <-time.After(3 * time.Second):
			t.Error("browser fixture host did not stop")
		}
	}()
	select {
	case <-ready:
	case err := <-done:
		t.Fatalf("browser fixture host stopped before pairing: %v", err)
	case <-ctx.Done():
		t.Error("browser did not pair")
		return
	}
	ticker := time.NewTicker(time.Second / 30)
	defer ticker.Stop()
	var id uint32
	seen := map[string]bool{}
	for len(seen) < 6 {
		select {
		case <-ctx.Done():
			t.Fatalf("browser input incomplete: %v", seen)
		case data := <-inputs:
			switch {
			case len(data) == 5 && data[0] == 1:
				seen["mouse move"] = true
			case len(data) == 7 && data[0] == 2 && data[2] == 1:
				seen["mouse down"] = true
			case len(data) == 7 && data[0] == 2 && data[2] == 0:
				seen["mouse up"] = true
			case bytes.Equal(data, []byte{4, 1, 0, 0, 0, 0}):
				seen["key down"] = true
			case bytes.Equal(data, []byte{4, 0, 0, 0, 0, 0}):
				seen["key up"] = true
			case len(data) == 6 && data[0] == 5:
				seen["stream settings"] = true
			default:
				t.Fatalf("unexpected browser input: %x", data)
			}
		case <-ticker.C:
			id++
			jpg := encoded.Bytes()
			total := (len(jpg) + 999) / 1000
			chunks := make([][]byte, total)
			for i := range chunks {
				payload := jpg[i*1000 : min((i+1)*1000, len(jpg))]
				chunk := make([]byte, 8+len(payload))
				binary.BigEndian.PutUint32(chunk, id)
				binary.BigEndian.PutUint16(chunk[4:], uint16(total))
				binary.BigEndian.PutUint16(chunk[6:], uint16(i))
				copy(chunk[8:], payload)
				chunks[i] = chunk
			}
			select {
			case <-frames:
			default:
			}
			frames <- chunks
		}
	}
	t.Logf("browser binary input verified: %v", seen)
}

func TestRunReturnsAfterHelperExit(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "rd-wisp"), []byte("#!/bin/sh\nexit 1\n"), 0700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", dir+string(os.PathListSeparator)+os.Getenv("PATH"))
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	err := Run(ctx, testDescription(), make(chan [][]byte), func() {}, func([]byte) {}, func() { t.Error("exited helper reported ready") })
	if err == nil || errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("helper exit was not propagated: %v", err)
	}
}

// Both peers use real native WebTransport helpers. The relay must be local and
// allow the ephemeral loopback ports allocated by this test's pairing service.
func TestRunNativeWebTransport(t *testing.T) {
	helper := os.Getenv("RD_WISP_TEST_HELPER")
	if helper == "" {
		t.Skip("set RD_WISP_TEST_HELPER, RD_WISP_TEST_PORT and RD_WISP_TEST_PIN for a local holyWisp relay")
	}
	if os.Getenv("RD_WISP_TEST_SIGNAL") == "" {
		dir := t.TempDir()
		if err := os.Symlink(helper, filepath.Join(dir, "rd-wisp")); err != nil {
			t.Fatal(err)
		}
		t.Setenv("PATH", dir+string(os.PathListSeparator)+os.Getenv("PATH"))
	}
	d := testDescription()
	var viewerTicket string
	if signalURL := os.Getenv("RD_WISP_TEST_SIGNAL"); signalURL != "" {
		room := fmt.Sprintf("native-smoke-%d", time.Now().UnixNano())
		join := func(role string) Description {
			t.Helper()
			conn, _, err := websocket.DefaultDialer.Dial(signalURL, nil)
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() { conn.Close() })
			conn.SetReadDeadline(time.Now().Add(5 * time.Second))
			if err := conn.WriteJSON(map[string]any{"type": "join", "room": room, "role": role, "token": "native-smoke-test-only", "relay": true}); err != nil {
				t.Fatal(err)
			}
			for {
				var message struct {
					Type string          `json:"type"`
					Data json.RawMessage `json:"data"`
				}
				if err := conn.ReadJSON(&message); err != nil {
					t.Fatal(err)
				}
				if message.Type == "error" {
					t.Fatalf("deployed pairing rejected %s", role)
				}
				if message.Type != "relay" {
					continue
				}
				var description Description
				if err := json.Unmarshal(message.Data, &description); err != nil {
					t.Fatal(err)
				}
				return description
			}
		}
		d = join("host")
		viewerTicket = join("viewer").Ticket
	} else {
		port, err := strconv.Atoi(os.Getenv("RD_WISP_TEST_PORT"))
		if err != nil {
			t.Fatal(err)
		}
		pin := os.Getenv("RD_WISP_TEST_PIN")
		if pin == "" {
			t.Fatal("RD_WISP_TEST_PIN required")
		}
		broker, err := relay.Listen(0, 0)
		if err != nil {
			t.Fatal(err)
		}
		defer broker.Close()
		hostTicket, vt, _, err := broker.NewSession()
		if err != nil {
			t.Fatal(err)
		}
		viewerTicket = vt
		d.Port = port
		d.Hashes[0].Value = pin
		d.Ticket = hostTicket
		d.VideoPort, d.InputPort = broker.Ports()
	}
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	frames := make(chan [][]byte, 1)
	inputEvents := make(chan []byte, 8)
	ready := make(chan struct{})
	done := make(chan error, 1)
	go func() {
		done <- Run(ctx, d, frames, func() {}, func(data []byte) { inputEvents <- data }, func() { close(ready) }, func(data []byte) []byte {
			if len(data) == 10 && data[0] == 6 && data[1] == 0 {
				data[1] = 1
				return data
			}
			return nil
		})
	}()
	defer func() {
		cancel()
		select {
		case <-done:
		case <-time.After(3 * time.Second):
			t.Error("host did not terminate")
		}
	}()
	newTestStream := func(description Description, target int, mode string) streamBridge {
		t.Helper()
		if description.WSURL != "" {
			stream, err := startWebSocketBridge(ctx, description, target, mode)
			if err != nil {
				t.Fatal(err)
			}
			return stream
		}
		stream, err := startBridge(ctx, description, target, mode)
		if err != nil {
			t.Fatal(err)
		}
		return stream
	}
	viewerDescription := d
	viewerDescription.Ticket = viewerTicket
	viewerInput := newTestStream(viewerDescription, d.InputPort, "tcp")
	defer viewerInput.close()
	var viewerVideo streamBridge
	var err error
	viewerVideo, err = startWebSocketBridge(ctx, viewerDescription, d.VideoPort, "udp")
	if d.WSURL == "" {
		viewerVideo, err = startBridge(ctx, viewerDescription, d.VideoPort, "udp")
	}
	if err != nil {
		t.Fatal(err)
	}
	defer viewerVideo.close()
	ticket, err := base64.RawURLEncoding.DecodeString(viewerTicket)
	if err != nil {
		t.Fatal(err)
	}
	if err := viewerInput.send(ticket); err != nil {
		t.Fatal(err)
	}
	registered := make(chan struct{})
	go func() {
		ticker := time.NewTicker(100 * time.Millisecond)
		defer ticker.Stop()
		for {
			if err := viewerVideo.send(ticket); err != nil {
				return
			}
			select {
			case <-ctx.Done():
				return
			case <-registered:
				return
			case <-ticker.C:
			}
		}
	}()
	defer close(registered)
	packet, err := viewerInput.readPacket(relay.MaxInput)
	if err != nil || !bytes.Equal(packet, []byte{0}) {
		t.Fatalf("viewer readiness: %x %v", packet, err)
	}
	select {
	case <-ready:
	case <-ctx.Done():
		t.Fatal("host did not become ready")
	}
	for _, event := range [][]byte{{1, 0, 42, 0, 0}, {4, 1, 0, 0, 0, 12}, {4, 0, 0, 0, 0, 12}} {
		if err := viewerInput.send(event); err != nil {
			t.Fatal(err)
		}
		select {
		case got := <-inputEvents:
			if !bytes.Equal(got, event) {
				t.Fatalf("input corrupted: %x", got)
			}
		case <-ctx.Done():
			t.Fatal("input did not arrive")
		}
	}
	want := []byte{0, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xd8, 0, 42}
	frames <- [][]byte{want}
	readVideo := func(want []byte) {
		t.Helper()
		for {
			got, err := viewerVideo.readPacket(relay.MaxDatagram)
			if err != nil {
				t.Fatal(err)
			}
			if len(got) == 1 && got[0] == 0 {
				continue
			}
			if !bytes.Equal(got, want) {
				t.Fatalf("datagram corrupted: %x; want %x", got, want)
			}
			return
		}
	}
	readVideo(want)
	ping := []byte{255, 0, 12, 34}
	measurement := []byte{6, 0, 1, 0, 0, 0, 2, 0, 0, 0}
	if err := viewerInput.send(measurement); err != nil {
		t.Fatal(err)
	}
	pong, err := viewerInput.readPacket(relay.MaxInput)
	if err != nil {
		t.Fatal(err)
	}
	if len(pong) != len(measurement) || pong[1] != 1 || !bytes.Equal(pong[2:], measurement[2:]) {
		t.Fatalf("host RTT echo changed the nonce: %x", pong)
	}
	start := time.Now()
	if err := viewerVideo.send(append(append([]byte(nil), ticket...), ping...)); err != nil {
		t.Fatal(err)
	}
	readVideo(ping)
	t.Logf("test peers on this machine -> configured Wisp/broker -> test peers RTT: %s", time.Since(start))
	select {
	case got := <-inputEvents:
		t.Fatalf("input was duplicated: %x", got)
	default:
	}
}
