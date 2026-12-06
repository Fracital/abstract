package ui

import (
	"image/png"
	"os"
	"path/filepath"
	"testing"

	"fyne.io/fyne/v2"
	"fyne.io/fyne/v2/test"
	"fyne.io/fyne/v2/theme"
	"remote-desktop/internal/host"
)

func TestRenderPreview(t *testing.T) {
	a := test.NewApp()
	defer a.Quit()
	a.Settings().SetTheme(remoteTheme{Theme: theme.DefaultTheme()})
	cfg := host.Config{Room: "mydesk", Token: "DEMO1234"}
	v, err := newHostView(cfg, shareURL("https://staging.abstracteducation.loan", cfg), func(string) {}, func() {})
	if err != nil {
		t.Fatal(err)
	}
	v.setStatus("waiting", "")
	w := a.NewWindow("Abstract Remote")
	w.SetContent(v.content)
	w.Resize(fyne.NewSize(500, 610))
	w.Show()
	f, err := os.Create(filepath.Join(t.TempDir(), "native-ui-preview.png"))
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	if err := png.Encode(f, w.Canvas().Capture()); err != nil {
		t.Fatal(err)
	}
}
