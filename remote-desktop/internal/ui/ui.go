// Package ui is the onboarding window shared by every OS host build. It shows
// the room + code the viewer needs, a QR to open the viewer on another device,
// and the live connection status — then runs the capture host until it closes.
package ui

import (
	"context"
	"crypto/rand"
	_ "embed"
	"encoding/binary"
	"errors"
	"fmt"
	"image/color"
	"log"
	"net/url"
	"os"
	"runtime"
	"strings"
	"sync"

	"fyne.io/fyne/v2"
	"fyne.io/fyne/v2/app"
	"fyne.io/fyne/v2/canvas"
	"fyne.io/fyne/v2/container"
	"fyne.io/fyne/v2/dialog"
	"fyne.io/fyne/v2/theme"
	"fyne.io/fyne/v2/widget"
	qrcode "github.com/skip2/go-qrcode"

	"remote-desktop/internal/host"
)

//go:embed Lexend.ttf
var lexendFont []byte

var (
	abstractBackground = color.NRGBA{0x09, 0x09, 0x0a, 0xff}
	abstractSurface    = color.NRGBA{0x15, 0x15, 0x17, 0xff}
	abstractRaised     = color.NRGBA{0x21, 0x24, 0x27, 0xff}
	abstractBorder     = color.NRGBA{0x34, 0x39, 0x3e, 0xff}
	abstractText       = color.NRGBA{0xe6, 0xe8, 0xea, 0xff}
	abstractMuted      = color.NRGBA{0x9a, 0xa0, 0xa6, 0xff}
	abstractAccent     = color.NRGBA{0xf4, 0xf5, 0xf6, 0xff}
	abstractOnAccent   = color.NRGBA{0x0a, 0x0a, 0x0a, 0xff}
)

// Run fills in any missing room/code, shows the window, and runs the host in the
// background until the window is closed. It must be called on the main goroutine.
func Run(cfg host.Config, inj host.Injector, viewerBase string) error {
	if cfg.Room == "" {
		cfg.Room = randCode(6, lowerAlnum)
	}
	if cfg.Token == "" {
		cfg.Token = randCode(12, upperAlnum)
	}
	share := shareURL(viewerBase, cfg)

	a := app.NewWithID("loan.abstracteducation.remotedesktop")
	a.Settings().SetTheme(remoteTheme{Theme: theme.DefaultTheme()})
	w := a.NewWindow("Abstract Remote")
	view, err := newHostView(cfg, share, w.Clipboard().SetContent, w.Close)
	if err != nil {
		return err
	}

	var approvalMu sync.Mutex
	cfg.Authorize = func(ctx context.Context) error {
		approvalMu.Lock()
		defer approvalMu.Unlock()
		result := make(chan bool, 1)
		fyne.Do(func() {
			w.RequestFocus()
		})
		var confirm *dialog.ConfirmDialog
		fyne.Do(func() {
			confirm = dialog.NewConfirm("Allow remote access?", "A viewer is requesting your screen, mouse, and keyboard. Only allow someone you trust.", func(allowed bool) {
				result <- allowed
			}, w)
			confirm.SetConfirmText("Allow")
			confirm.SetDismissText("Deny")
			confirm.Show()
		})
		defer func() {
			fyne.Do(func() {
				if confirm != nil {
					confirm.Hide()
				}
			})
		}()
		select {
		case allowed := <-result:
			if !allowed {
				return errors.New("Viewer denied. Screen and input were not shared.")
			}
			return nil
		case <-ctx.Done():
			fyne.Do(func() { result <- false })
			return ctx.Err()
		}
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

	w.SetContent(view.content)
	w.Resize(fyne.NewSize(500, 610))
	w.CenterOnScreen()
	w.ShowAndRun()
	cancel()
	return nil
}

type hostView struct {
	content                            *fyne.Container
	feedback                           *widget.Label
	copyRoom, copyCode, copyLink, stop *widget.Button
}

func newHostView(cfg host.Config, share string, copyText func(string), stop func()) (*hostView, error) {
	qr, err := qrcode.New(share, qrcode.Medium)
	if err != nil {
		return nil, fmt.Errorf("create pairing QR code: %w", err)
	}
	v := &hostView{
		feedback: dim("Keep this window open while connected."),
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

	title := canvas.NewText("Abstract Remote", abstractText)
	title.TextSize = 26
	title.TextStyle.Bold = true
	header := container.NewVBox(dim("REMOTE DESKTOP  /  HOST"), title, dim("Your computer. A little closer."))
	pairing := surface(container.NewVBox(
		widget.NewLabelWithStyle("Pair this computer", fyne.TextAlignLeading, fyne.TextStyle{Bold: true}),
		container.NewGridWithColumns(2,
			container.NewVBox(dim("ROOM"), mono(cfg.Room), v.copyRoom),
			container.NewVBox(dim("ACCESS CODE"), mono(cfg.Token), v.copyCode)),
		dim("Enter the room in the web viewer, then enter your code separately. Keep it private."),
	))
	qrImg := canvas.NewImageFromImage(qr.Image(320))
	qrImg.FillMode = canvas.ImageFillContain
	qrRow := container.NewBorder(nil, nil, container.NewGridWrap(fyne.NewSize(144, 144), qrImg), nil,
		container.NewVBox(
			widget.NewLabelWithStyle("Or scan to connect", fyne.TextAlignLeading, fyne.TextStyle{Bold: true}),
			dim("Open the camera on another device. The link fills in your room; enter your code separately."),
			dim("Only share the link with someone you trust."),
		))
	v.content = container.NewPadded(container.NewVBox(
		header, pairing, container.NewPadded(qrRow), v.copyLink, v.feedback,
		widget.NewSeparator(),
		container.NewBorder(nil, nil, nil, v.stop, dim("Closing this app ends sharing.")),
	))
	return v, nil
}

func (v *hostView) setStatus(phase, detail string) {
	message := "Keep this window open while you connect from the web viewer."
	switch phase {
	case "connecting", "reconnecting":
		message = "Reaching the signaling service. Your pairing details stay the same."
	case "connected":
		message = "An approved viewer can see your screen and control this computer."
	case "approval":
		message = "Review the access request above. Nothing is shared until you allow it."
	case "denied":
		message = detail
	case "error":
		message = detail
	}
	v.feedback.SetText(message)
}

func surface(content fyne.CanvasObject) *fyne.Container {
	background := canvas.NewRectangle(abstractSurface)
	background.CornerRadius = 14
	background.StrokeColor = abstractBorder
	background.StrokeWidth = 1
	return container.NewStack(background, container.NewPadded(content))
}

type remoteTheme struct{ fyne.Theme }

func (t remoteTheme) Color(name fyne.ThemeColorName, _ fyne.ThemeVariant) color.Color {
	switch name {
	case theme.ColorNameBackground, theme.ColorNameOverlayBackground, theme.ColorNameMenuBackground:
		return abstractBackground
	case theme.ColorNameButton, theme.ColorNameInputBackground, theme.ColorNameHover, theme.ColorNameScrollBar:
		return abstractRaised
	case theme.ColorNamePrimary, theme.ColorNameHyperlink, theme.ColorNameFocus:
		return abstractAccent
	case theme.ColorNameForegroundOnPrimary:
		return abstractOnAccent
	case theme.ColorNameForeground:
		return abstractText
	case theme.ColorNamePlaceHolder, theme.ColorNameDisabled:
		return abstractMuted
	case theme.ColorNameSeparator, theme.ColorNameInputBorder:
		return abstractBorder
	case theme.ColorNameSelection:
		return color.NRGBA{0x34, 0x39, 0x3e, 0xff}
	}
	return t.Theme.Color(name, theme.VariantDark)
}

func (t remoteTheme) Font(style fyne.TextStyle) fyne.Resource {
	return fyne.NewStaticResource("Lexend.ttf", lexendFont)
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

// WantGUI decides whether to show the window. Explicit flags win; otherwise the
// GUI is used when launched from a macOS .app bundle or with RD_GUI=1, so a
// double-click opens the window while a scripted/headless run stays on the CLI.
func WantGUI(gui, headless bool) bool {
	if headless {
		return false
	}
	if gui || os.Getenv("RD_GUI") == "1" || runtime.GOOS == "windows" {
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
	query := url.Values{"room": {cfg.Room}}
	if cfg.PreferRelay {
		query.Set("transport", "wisp")
	} else {
		query.Set("transport", "direct")
	}
	return base + "/?" + query.Encode()
}

const (
	lowerAlnum = "abcdefghijkmnpqrstuvwxyz23456789"
	upperAlnum = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
)

func randCode(n int, alphabet string) string {
	if n < 1 || len(alphabet) < 2 || len(alphabet) > 256 {
		panic("invalid code configuration")
	}
	var sample [4]byte
	limit := ^uint32(0) - (^uint32(0) % uint32(len(alphabet)))
	out := make([]byte, 0, n)
	for len(out) < n {
		if _, err := rand.Read(sample[:]); err != nil {
			panic("secure random source unavailable: " + err.Error())
		}
		value := binary.BigEndian.Uint32(sample[:])
		if value < limit {
			out = append(out, alphabet[value%uint32(len(alphabet))])
		}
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
