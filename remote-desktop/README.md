# Remote Desktop

Browser-based remote desktop for your site. A small native **host** runs on the
machine you want to reach (one folder per OS); the viewer is a web page served
by your site. They connect peer-to-peer over **WebRTC**, which is encrypted
end-to-end with DTLS-SRTP — so the "super secure" part is built into the
transport, not bolted on. The signaling server only brokers the handshake; it
never sees your screen or input.

```
browser viewer  ──WebRTC (DTLS, P2P)──►  native host (capture + inject)
      │                                        │
      └────────── /rd-signal (WSS) ────────────┘   handshake only
                   signaling server
```

## Folders

| Folder | What it is |
|---|---|
| `macos-server/`   | Host for macOS — ScreenCapture + CGEvent input. Verified build. |
| `windows-server/` | Host for Windows — GDI capture + SendInput. Pure-Go, cross-compiles. |
| `linux-server/`   | Host for Linux — X11 capture + `/dev/uinput` input. |
| `internal/host/`  | Shared core: WebRTC, capture loop, framing, input dispatch. |
| `signaling/`      | The one piece on your site — pairs host↔viewer by room + token. |
| `web/`            | The browser viewer (`index.html`). Serve it from your site. |

## Latency — the honest version

**Sub-10ms end-to-end over the internet is not physically possible.** Network
round-trip alone is ~5–30ms to a nearby peer, more across regions; add capture,
encode, decode and paint and real remote desktop is **30–120ms** on good
networks. Sub-10ms only happens on a LAN with hardware encoders. This build is
engineered for the *lowest practical* latency, and tells you the truth rather
than a marketing number.

What's already done for latency:
- **Unreliable video channel** (`maxRetransmits:0`): a lost frame is replaced by
  the next, never retransmitted — the single most important rule for live video.
- **Drop-stale backpressure**: the host skips a frame instead of queueing when
  the channel is backed up, so latency never grows under load.
- **Peer-to-peer** WebRTC with host ICE candidates — no relay hop on a LAN.
- **`desynchronized` canvas** + `createImageBitmap` decode in the browser.

### Live perf HUD (viewer)
Once connected, a HUD appears top-right of the stage with honest, measured numbers:
- **fps** — frames actually drawn per second.
- **rtt** — WebRTC network round-trip (`getStats` nominated candidate-pair,
  `currentRoundTripTime`). Skew-free: it needs no clock sync between machines.
- **decode** — average `createImageBitmap` time per frame in the browser.
- **bitrate** — received video throughput.
- **est e2e** — a derived end-to-end *estimate* (`rtt/2 + decode + ½ frame
  interval`), labelled as an estimate because true glass-to-glass can't be
  measured without NTP-synced host timestamps.
- **path** — `LAN (direct)`, `P2P (STUN)`, or `relay (TURN)`, from the selected
  ICE candidate types — so you can see whether you got a direct peer path.

### Lowest latency (the real win — next step)
The MVP ships JPEG frames over a datachannel: dependency-free, works everywhere,
~decent. For the big jump, replace the capture path with a **hardware H.264/AV1
encoder feeding a WebRTC video track** — then the browser decodes in hardware and
the pipeline is a true low-latency video path (think ~16–40ms on LAN):
- macOS: ScreenCaptureKit + **VideoToolbox**
- Windows: Desktop Duplication (DXGI) + **NVENC / Media Foundation**
- Linux: PipeWire + **VAAPI**

The `grabber` in `internal/host/capture.go` and the datachannel send loop are the
only pieces that change; the signaling, input, and viewer stay as-is.

## Run

1. **Signaling** (on your site, behind TLS at `/rd-signal`):
   ```sh
   RD_TOKEN=<a-strong-secret> RD_SIGNAL_ADDR=:8777 go run ./signaling
   ```
   Reverse-proxy `wss://your.site/rd-signal` → `127.0.0.1:8777` with WebSocket
   upgrade enabled. Serve `web/index.html` from your site too.

2. **Host** (on the machine to control — pick your OS folder):
   ```sh
   go build -o rd ./macos-server      # or ./windows-server, ./linux-server
   RD_TOKEN=<same-secret> ./rd -signal wss://your.site/rd-signal -room my-pc
   ```
   Per-OS permissions are documented at the top of each `*-server/main.go`
   (macOS: Screen Recording + Accessibility; Linux: `/dev/uinput` access).

3. **Viewer**: open the page, enter the same room + token, Connect.

## Security notes

- Transport is DTLS-SRTP (WebRTC) — encrypted and authenticated peer-to-peer.
- The signaling token (`RD_TOKEN`) gates who may pair; use a strong, per-user
  secret and serve signaling only over `wss://`.
- Input injection is powerful: run the host only on machines you own, as the
  intended user. It cannot drive UAC/secure-desktop or the macOS login window.
- This is an MVP foundation, not an audited product — treat it accordingly.
