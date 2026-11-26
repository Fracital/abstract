// Package ui is the onboarding window shared by every OS host build. It shows
// the room + code the viewer needs, a QR to open the viewer on another device,
// and the live connection status — then runs the capture host until it closes.
package ui

import (
	"context"
	"crypto/rand"
	"fmt"
	"image/color"
	"log"
	"net/url"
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
	a.Settings().SetTheme(remoteTheme{Theme: theme.DefaultTheme()})
	w := a.NewWindow("Abstract Remote")
	view, err := newHostView(cfg, share, w.Clipboard().SetContent, w.Close)
	if err != nil {
		return err
	}

	// Lifecycle events arrive on host goroutines; marshal onto the UI thread.
	cfg.OnEvent = func(phase, detail string) {
		fyne.Do(func() { view.setStatus(phase, detail) })
	}

	ctx, cancel := context.WithCancel(context.Background())
	go func() {
		if err := host.Run(ctx, cfg, inj); err != nil && ctx.Err() == nil {
			log.Printf("desktop host: %v", err)
			cfg.OnEvent("error", err.Error())
		}
	}()
	w.SetOnClosed(cancel)

	w.SetContent(container.NewVScroll(view.content))
	w.Resize(fyne.NewSize(500, 680))
	w.CenterOnScreen()
	w.ShowAndRun()
	cancel()
	return nil
}

type hostView struct {
	content                            *fyne.Container
	status, detail, feedback           *widget.Label
	dot                                *canvas.Circle
	copyRoom, copyCode, copyLink, stop *widget.Button
}

func newHostView(cfg host.Config, share string, copyText func(string), stop func()) (*hostView, error) {
	qr, err := qrcode.New(share, qrcode.Medium)
	if err != nil {
		return nil, fmt.Errorf("create pairing QR code: %w", err)
	}
	v := &hostView{
		status:   widget.NewLabelWithStyle("Starting up", fyne.TextAlignLeading, fyne.TextStyle{Bold: true}),
		detail:   dim("Connecting this computer to the signaling service."),
		feedback: dim("Keep this window open while connected."),
		dot:      canvas.NewCircle(color.NRGBA{0xb6, 0xa5, 0xfa, 0xff}),
	}
	copyAction := func(label, value string) func() {
		return func() { copyText(value); v.feedback.SetText(label + " copied to clipboard.") }
	}
	v.copyRoom = widget.NewButtonWithIcon("Copy room", theme.ContentCopyIcon(), copyAction("Room", cfg.Room))
	v.copyCode = widget.NewButtonWithIcon("Copy code", theme.ContentCopyIcon(), copyAction("Access code", cfg.Token))
	v.copyLink = widget.NewButtonWithIcon("Copy connection link", theme.ContentCopyIcon(), copyAction("Connection link", share))
	v.copyLink.Importance = widget.HighImportance
	v.stop = widget.NewButtonWithIcon("Stop sharing", theme.CancelIcon(), stop)
	v.stop.Importance = widget.MediumImportance

	title := canvas.NewText("Abstract Remote", color.NRGBA{0xf0, 0xf0, 0xf5, 0xff})
	title.TextSize = 26
	title.TextStyle.Bold = true
	header := container.NewVBox(dim("REMOTE DESKTOP  /  HOST"), title, dim("Your computer. A little closer."))
	status := surface(container.NewBorder(nil, nil,
		container.NewCenter(container.NewGridWrap(fyne.NewSize(9, 9), v.dot)), nil,
		container.NewVBox(v.status, v.detail)))
	pairing := surface(container.NewVBox(
		widget.NewLabelWithStyle("Pair this computer", fyne.TextAlignLeading, fyne.TextStyle{Bold: true}),
		container.NewGridWithColumns(2,
			container.NewVBox(dim("ROOM"), mono(cfg.Room), v.copyRoom),
			container.NewVBox(dim("ACCESS CODE"), mono(cfg.Token), v.copyCode)),
		dim("Enter these details in the web viewer. Keep your code private."),
	))
	qrImg := canvas.NewImageFromImage(qr.Image(320))
	qrImg.FillMode = canvas.ImageFillContain
	qrRow := container.NewBorder(nil, nil, container.NewGridWrap(fyne.NewSize(144, 144), qrImg), nil,
		container.NewVBox(
			widget.NewLabelWithStyle("Or scan to connect", fyne.TextAlignLeading, fyne.TextStyle{Bold: true}),
			dim("Open the camera on another device. The link fills in your room and access code."),
			dim("Only share the link with someone you trust."),
		))
	v.content = container.NewPadded(container.NewVBox(
		header, status, pairing, container.NewPadded(qrRow), v.copyLink, v.feedback,
		widget.NewSeparator(),
		container.NewBorder(nil, nil, nil, v.stop, dim("Closing this app ends sharing.")),
	))
	return v, nil
}

func (v *hostView) setStatus(phase, detail string) {
	text, c := describe(phase, detail)
	v.status.SetText(text)
	v.dot.FillColor = c
	v.dot.Refresh()
	message := "Keep this window open while you connect from the web viewer."
	switch phase {
	case "connecting", "reconnecting":
		message = "Reaching the signaling service. Your pairing details stay the same."
	case "connected":
		message = "A viewer can see your screen and control this computer."
	case "error":
		message = detail
	}
	v.detail.SetText(message)
}

func surface(content fyne.CanvasObject) *fyne.Container {
	background := canvas.NewRectangle(color.NRGBA{0x1c, 0x1d, 0x24, 0xff})
	background.CornerRadius = 12
	background.StrokeColor = color.NRGBA{0x32, 0x33, 0x3d, 0xff}
	background.StrokeWidth = 1
	return container.NewStack(background, container.NewPadded(content))
}

type remoteTheme struct{ fyne.Theme }

func (t remoteTheme) Color(name fyne.ThemeColorName, _ fyne.ThemeVariant) color.Color {
	switch name {
	case theme.ColorNameBackground:
		return color.NRGBA{0x10, 0x11, 0x15, 0xff}
	case theme.ColorNameButton, theme.ColorNameInputBackground:
		return color.NRGBA{0x28, 0x29, 0x33, 0xff}
	case theme.ColorNamePrimary, theme.ColorNameHyperlink:
		return color.NRGBA{0xb6, 0xa5, 0xfa, 0xff}
	case theme.ColorNameForegroundOnPrimary:
		return color.NRGBA{0x1d, 0x16, 0x2b, 0xff}
	case theme.ColorNameForeground:
		return color.NRGBA{0xf0, 0xf0, 0xf5, 0xff}
	case theme.ColorNamePlaceHolder, theme.ColorNameDisabled:
		return color.NRGBA{0xa3, 0xa4, 0xb3, 0xff}
	case theme.ColorNameSeparator:
		return color.NRGBA{0x2b, 0x2c, 0x35, 0xff}
	}
	return t.Theme.Color(name, theme.VariantDark)
}

func (t remoteTheme) Size(name fyne.ThemeSizeName) float32 {
	switch name {
	case theme.SizeNameText:
		return 13
	case theme.SizeNamePadding, theme.SizeNameInnerPadding:
		return 6
	case theme.SizeNameInputRadius, theme.SizeNameSelectionRadius:
		return 8
	}
	return t.Theme.Size(name)
}

func describe(phase, detail string) (string, color.Color) {
	grey := color.NRGBA{0x9a, 0xa0, 0xa6, 0xff}
	amber := color.NRGBA{0xfb, 0xbf, 0x24, 0xff}
	green := color.NRGBA{0x4a, 0xde, 0x80, 0xff}
	red := color.NRGBA{0xf8, 0x71, 0x71, 0xff}
	switch phase {
	case "connecting":
		return "Connecting", amber
	case "waiting":
		return "Ready to connect", green
	case "connected":
		return "Viewer connected", green
	case "viewer-left":
		return "Ready for another connection", green
	case "reconnecting":
		return "Reconnecting", amber
	case "error":
		return "Connection needs attention", red
	default:
		return "Starting up", grey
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
	query := url.Values{"section": {"remote"}, "room": {cfg.Room}, "code": {cfg.Token}}
	if cfg.PreferRelay {
		query.Set("transport", "wisp")
	}
	return base + "/?" + query.Encode()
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

func mono(s string) *widget.Label {
	l := widget.NewLabel(s)
	l.TextStyle = fyne.TextStyle{Monospace: true, Bold: true}
	l.Wrapping = fyne.TextWrapBreak
	return l
}
func dim(s string) *widget.Label {
	l := widget.NewLabel(s)
	l.Importance = widget.LowImportance
	l.Wrapping = fyne.TextWrapWord
	return l
}
