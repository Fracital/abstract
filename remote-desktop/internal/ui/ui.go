// Package ui is the onboarding window shared by every OS host build. It shows
// the room + code the viewer needs, a QR to open the viewer on another device,
// and the live connection status — then runs the capture host until it closes.
package ui

import (
	"context"
	"crypto/rand"
	"image/color"
	"os"
	"strings"

	"fyne.io/fyne/v2"
	"fyne.io/fyne/v2/app"
	"fyne.io/fyne/v2/canvas"
	"fyne.io/fyne/v2/container"
	"fyne.io/fyne/v2/theme"
	"fyne.io/fyne/v2/widget"
	qrcode "github.com/skip2/go-qrcode"

	"remote-desktop/internal/host"
)

// ViewerBase is the https base of the site's viewer page; the window builds a
// share link of ViewerBase?room=…&code=… and renders it as a QR.
const defaultViewerPath = "/remote"

// Run fills in any missing room/code, shows the window, and runs the host in the
// background until the window is closed. It must be called on the main goroutine.
func Run(cfg host.Config, inj host.Injector, viewerBase string) error {
	if cfg.Room == "" {
		cfg.Room = randCode(6, lowerAlnum)
	}
	if cfg.Token == "" {
		cfg.Token = randCode(8, upperAlnum)
	}
	share := shareURL(viewerBase, cfg)

	a := app.NewWithID("loan.abstracteducation.remotedesktop")
	w := a.NewWindow("Abstract Remote Desktop")

	// --- status dot + text ---
	dot := canvas.NewCircle(color.NRGBA{R: 0x9a, G: 0xa0, B: 0xa6, A: 0xff})
	statusTxt := widget.NewLabel("Starting…")
	statusTxt.TextStyle = fyne.TextStyle{Bold: true}
	statusRow := container.NewHBox(container.NewGridWrap(fyne.NewSize(14, 14), dot), statusTxt)

	// --- room + code, each with a copy button ---
	copyRoom := widget.NewButtonWithIcon("", theme.ContentCopyIcon(), func() { w.Clipboard().SetContent(cfg.Room) })
	copyCode := widget.NewButtonWithIcon("", theme.ContentCopyIcon(), func() { w.Clipboard().SetContent(cfg.Token) })
	grid := container.NewVBox(
		container.NewBorder(nil, nil, dim("Room"), copyRoom, mono(cfg.Room)),
		container.NewBorder(nil, nil, dim("Code"), copyCode, mono(cfg.Token)),
	)

	// --- QR of the share link ---
	qrImg := canvas.NewImageFromImage(nil)
	qrImg.FillMode = canvas.ImageFillContain
	qrImg.SetMinSize(fyne.NewSize(200, 200))
	if q, err := qrcode.New(share, qrcode.Medium); err == nil {
		qrImg.Image = q.Image(200)
		qrImg.Refresh()
	}
	linkLbl := widget.NewLabel(share)
	linkLbl.Wrapping = fyne.TextWrapBreak
	copyLink := widget.NewButtonWithIcon("Copy viewer link", theme.ContentCopyIcon(), func() { w.Clipboard().SetContent(share) })

	quit := widget.NewButtonWithIcon("Stop sharing", theme.CancelIcon(), func() { w.Close() })
	quit.Importance = widget.DangerImportance

	content := container.NewVBox(
		widget.NewLabelWithStyle("Share your screen", fyne.TextAlignCenter, fyne.TextStyle{Bold: true}),
		statusRow,
		widget.NewSeparator(),
		grid,
		widget.NewSeparator(),
		widget.NewLabelWithStyle("Scan to open the viewer on another device", fyne.TextAlignCenter, fyne.TextStyle{Italic: true}),
		container.NewCenter(qrImg),
		linkLbl,
		copyLink,
		widget.NewSeparator(),
		quit,
	)

	// Lifecycle events arrive on host goroutines; marshal onto the UI thread.
	cfg.OnEvent = func(phase, detail string) {
		text, c := describe(phase, detail)
		fyne.Do(func() {
			statusTxt.SetText(text)
			dot.FillColor = c
			dot.Refresh()
		})
	}

	ctx, cancel := context.WithCancel(context.Background())
	go func() { _ = host.Run(ctx, cfg, inj) }()
	w.SetOnClosed(cancel)

	w.SetContent(container.NewPadded(content))
	w.Resize(fyne.NewSize(360, 620))
	w.SetFixedSize(true)
	w.ShowAndRun()
	cancel()
	return nil
}

func describe(phase, detail string) (string, color.Color) {
	grey := color.NRGBA{0x9a, 0xa0, 0xa6, 0xff}
	amber := color.NRGBA{0xfb, 0xbf, 0x24, 0xff}
	green := color.NRGBA{0x4a, 0xde, 0x80, 0xff}
	red := color.NRGBA{0xf8, 0x71, 0x71, 0xff}
	switch phase {
	case "connecting":
		return "Connecting to relay…", amber
	case "waiting":
		return "Ready — waiting for viewer", amber
	case "connected":
		return "Viewer connected", green
	case "viewer-left":
		return "Viewer left — ready again", amber
	case "reconnecting":
		return "Connection lost — retrying…", red
	case "error":
		return "Error: " + short(detail), red
	default:
		return "Starting…", grey
	}
}

// WantGUI decides whether to show the window. Explicit flags win; otherwise the
// GUI is used when launched from a macOS .app bundle or with RD_GUI=1, so a
// double-click opens the window while a scripted/headless run stays on the CLI.
func WantGUI(gui, headless bool) bool {
	if headless {
		return false
	}
	if gui || os.Getenv("RD_GUI") == "1" {
		return true
	}
	if exe, err := os.Executable(); err == nil && strings.Contains(exe, ".app/Contents/MacOS/") {
		return true
	}
	return false
}

// ViewerBaseFromSignal turns a signaling URL into the site's https base.
func ViewerBaseFromSignal(signal string) string {
	s := strings.Replace(signal, "wss://", "https://", 1)
	s = strings.Replace(s, "ws://", "http://", 1)
	if i := strings.LastIndex(s, "/rd-signal"); i >= 0 {
		s = s[:i]
	}
	return strings.TrimRight(s, "/")
}

// --- helpers ---

func shareURL(base string, cfg host.Config) string {
	base = strings.TrimRight(base, "/")
	if base == "" {
		base = "https://staging.abstracteducation.loan"
	}
	return base + defaultViewerPath + "?room=" + cfg.Room + "&code=" + cfg.Token
}

const (
	lowerAlnum = "abcdefghijkmnpqrstuvwxyz23456789"
	upperAlnum = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
)

func randCode(n int, alphabet string) string {
	b := make([]byte, n)
	_, _ = rand.Read(b)
	out := make([]byte, n)
	for i := range b {
		out[i] = alphabet[int(b[i])%len(alphabet)]
	}
	return string(out)
}

func short(s string) string {
	if len(s) > 48 {
		return s[:48] + "…"
	}
	return s
}

func mono(s string) *widget.Label {
	l := widget.NewLabel(s)
	l.TextStyle = fyne.TextStyle{Monospace: true, Bold: true}
	return l
}
func dim(s string) *widget.Label {
	l := widget.NewLabel(s)
	l.TextStyle = fyne.TextStyle{Italic: true}
	return l
}
