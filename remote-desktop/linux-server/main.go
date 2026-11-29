// Linux remote-desktop host (X11 capture + /dev/uinput injection).
//
// Build deps: a C toolchain + libX11/libXext dev headers (for screen capture).
//
//	Debian/Ubuntu:  apt install build-essential libx11-dev libxext-dev
//
// Build:  go build -o rd-linux ./linux-server
// Access: needs write to /dev/uinput — run as root, or:
//
//	echo 'KERNEL=="uinput", MODE="0660", GROUP="input"' >/etc/udev/rules.d/99-uinput.rules
//	usermod -aG input "$USER"   # then re-login
//
// Run:  ./rd-linux -signal wss://staging.abstracteducation.loan/rd-signal -room my-pc -token "$RD_TOKEN"
//
// Note: capture here targets X11. Wayland needs a PipeWire portal path (TODO).
package main

import (
	"context"
	"flag"
	"log"
	"os"
	"os/signal"

	"remote-desktop/internal/host"
	"remote-desktop/internal/ui"
)

var defaultSignalURL = "wss://abstracteducation.loan/rd-signal"

func main() {
	cfg := host.Config{}
	var gui, headless, direct bool
	var viewer string
	flag.StringVar(&cfg.SignalURL, "signal", envOr("RD_SIGNAL", defaultSignalURL), "signaling ws(s) URL")
	flag.StringVar(&cfg.Room, "room", os.Getenv("RD_ROOM"), "room / session id (blank = auto in GUI)")
	flag.StringVar(&cfg.Token, "token", os.Getenv("RD_TOKEN"), "shared code (blank = auto in GUI)")
	flag.IntVar(&cfg.Display, "display", 0, "monitor index")
	flag.IntVar(&cfg.Quality, "quality", 70, "JPEG quality 1..100")
	flag.IntVar(&cfg.FPS, "fps", 60, "max frames per second")
	flag.BoolVar(&cfg.PreferRelay, "relay", os.Getenv("RD_RELAY") != "", "prefer the dedicated Wisp WebTransport relay")
	flag.BoolVar(&direct, "direct", os.Getenv("RD_DIRECT") != "", "force direct peer-to-peer only (LAN); the GUI uses the relay by default so it works behind NAT")
	flag.BoolVar(&gui, "gui", false, "force the onboarding window")
	flag.BoolVar(&headless, "headless", false, "force CLI (no window)")
	flag.BoolVar(&cfg.AllowUnattended, "allow-unattended", false, "allow headless viewers without an interactive approval prompt (security risk)")
	flag.StringVar(&viewer, "viewer", envOr("RD_VIEWER", "https://staging.abstracteducation.loan"), "viewer site base URL")
	flag.Parse()

	if viewer == "" {
		viewer = ui.ViewerBaseFromSignal(cfg.SignalURL)
	}
	if ui.WantGUI(gui, headless) {
		cfg.PreferRelay = !direct // GUI defaults to the relay so it works behind NAT
		if err := ui.Run(cfg, newInjector(cfg.Display), viewer); err != nil {
			log.Fatal(err)
		}
		return
	}

	if cfg.Room == "" {
		cfg.Room = "default"
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt)
	defer stop()
	log.Printf("Linux host: room=%q display=%d fps=%d", cfg.Room, cfg.Display, cfg.FPS)
	if err := host.Run(ctx, cfg, newInjector(cfg.Display)); err != nil && ctx.Err() == nil {
		log.Fatal(err)
	}
}

func envOr(k, def string) string {
	if v := os.Getenv(k); v != "" {
		return v
	}
	return def
}
