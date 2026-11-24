// Windows remote-desktop host.
//
// Build (on Windows, or cross-compile):  go build -o rd-windows.exe ./windows-server
// Run:  rd-windows.exe -signal wss://staging.abstracteducation.loan/rd-signal -room my-pc -token %RD_TOKEN%
//
// No special permissions, but run it as the interactive desktop user so input
// injection reaches the session (UAC/secure-desktop prompts are not injectable).
package main

import (
	"context"
	"flag"
	"log"
	"os"
	"os/signal"

	"remote-desktop/internal/host"
)

func main() {
	cfg := host.Config{}
	flag.StringVar(&cfg.SignalURL, "signal", envOr("RD_SIGNAL", "ws://127.0.0.1:8777/rd-signal"), "signaling ws(s) URL")
	flag.StringVar(&cfg.Room, "room", envOr("RD_ROOM", "default"), "room / session id")
	flag.StringVar(&cfg.Token, "token", os.Getenv("RD_TOKEN"), "shared token")
	flag.IntVar(&cfg.Display, "display", 0, "monitor index")
	flag.IntVar(&cfg.Quality, "quality", 70, "JPEG quality 1..100")
	flag.IntVar(&cfg.FPS, "fps", 60, "max frames per second")
	flag.Parse()

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt)
	defer stop()
	log.Printf("Windows host: room=%q display=%d fps=%d", cfg.Room, cfg.Display, cfg.FPS)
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
