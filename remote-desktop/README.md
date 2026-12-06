# Remote Desktop

Browser-based remote desktop for your site. A small native **host** runs on the
machine you want to reach (one folder per OS); the viewer is a web page served
by your site. By default they connect peer-to-peer over **WebRTC data channels**
(SCTP over DTLS). Signaling brokers that handshake without carrying media.
The optional Wisp route below instead forwards media and input through a trusted
VPS; encryption terminates there.

```text
browser viewer  ──WebRTC (DTLS, P2P)──►  native host (capture + inject)
      │                                        │
      └────────── /rd-signal (WSS) ────────────┘   handshake only
                   signaling server
```

## Folders

| Folder | What it is |
|---|---|
| `macos-server/`   | Host for macOS — ScreenCapture + CGEvent input. |
| `windows-server/` | Host for Windows — GDI capture + SendInput and the shared Abstract pairing window. |
| `linux-server/`   | Host for Linux — X11 capture + `/dev/uinput` input. |
| `internal/host/`  | Shared core: WebRTC, capture loop, framing, input dispatch. |
| `signaling/`      | The one piece on your site — pairs host↔viewer by room + token. |
| `web/`            | The browser viewer (`index.html`). Serve it from your site. |

## Latency — the honest version

**Sub-10ms end-to-end is not guaranteed by choosing a relay.** Network transit,
capture, encode, decode, and display scheduling all contribute. At 60 fps, one
frame interval alone is about 16.7 ms. Measure the actual route and distinguish
network RTT from glass-to-glass latency; a local loopback benchmark establishes
neither internet performance nor presentation latency.

What's already done for latency:
- **Unreliable video channel** (`maxRetransmits:0`): a lost frame is replaced by
  the next, never retransmitted — the single most important rule for live video.
- **Drop-stale backpressure**: the host skips a frame instead of queueing when
  the channel is backed up, so latency never grows under load.
- **Peer-to-peer** WebRTC with host ICE candidates — no relay hop on a LAN.
- **`desynchronized` canvas** + `createImageBitmap` decode in the browser.

### Live perf HUD (viewer)
In the in-app viewer (`/?section=remote`), a compact HUD appears at the bottom
left. Select it to expand the measured statistics. The standalone viewer keeps
its top-right HUD.
- **fps** — frames actually drawn per second.
- **rtt** — WebRTC network round-trip (`getStats` nominated candidate-pair,
  `currentRoundTripTime`), or a viewer-to-host-to-viewer ping through Wisp. Relay
  pings use the viewer's monotonic clock with millisecond resolution; stale
  samples disappear after three seconds. Neither needs cross-machine clock sync.
- **decode** — average `createImageBitmap` time per frame in the browser.
- **bitrate** — received video throughput.
- **est e2e** — a derived end-to-end *estimate* (`rtt/2 + decode + ½ frame
  interval`), not a measurement of glass-to-glass latency. It omits actual
  capture/encode time, display presentation, and asymmetric network delay.
- **path** — `LAN (direct)`, `P2P (STUN)`, or `relay (TURN)`, from the selected
  ICE candidate types, or `Wisp (WebTransport)` / `Wisp (WebSocket)` when
  explicitly selected.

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

### Experimental Wisp relay

Direct WebRTC remains the default. The opt-in Wisp v2 route carries JPEG video
as UDP datagrams and ordered binary input over TCP. Encrypted WebSocket transport
uses the normal TCP/443 web path; WebTransport remains available when its UDP
port is reachable. When `RD_WISP_WS_URL` is configured, both native and browser
clients select WebSocket rather than silently falling back to WebTransport.
The native WebSocket client is built in; the WebTransport `rd-wisp` helper uses
holyWisp 0.5.4 with a certificate pin.

```text
desktop host -- native Wisp client -- TLS WebSocket/WebTransport -- VPS pairing broker
browser viewer -------------------- TLS WebSocket/WebTransport -- VPS pairing broker
```

Wisp proxies outbound sockets; it does not pair two desktop peers by itself.
The signaling process therefore owns a **loopback-only** broker on the VPS:
UDP `127.0.0.1:6081` for video/control, TCP `127.0.0.1:6082` for input. There are
no desktop-side listeners. Restrict the dedicated Wisp service's egress to
these destinations; do not expose the broker ports publicly.

Build the helper with:

```sh
./native/build-helper.sh /path/to/holywisp
```

Place `rd-wisp` beside the host executable or on `PATH`. Configure signaling:

| Variable | Purpose |
|---|---|
| `RD_WISP_HOST`, `RD_WISP_PORT` | Reachable relay address and UDP port for the native host. |
| `RD_WISP_URL` | Browser-reachable `https://host:port/` WebTransport URL. |
| `RD_WISP_WS_URL` | Browser-reachable `wss://host/scoped/path` WebSocket URL; selects WebSocket when set. |
| `RD_WISP_PASSWORD` | Dedicated Wisp password for user `rd`; keep in the service environment. |
| `RD_WISP_DISCOVERY` | Server-side certificate metadata URL; defaults to `http://127.0.0.1:6092/webtransport.json`. |

The password is supplied to paired clients at runtime, not embedded in browser
source. Relay descriptions are withheld until both host and viewer are present.
Each room additionally receives independent random 32-byte host/viewer
bearer tickets. Both peers must use the same nonempty pairing code and transport.
Tickets are revoked when either signaling peer or authenticated input stream
disconnects. Reconnecting creates a new pair, not reusable old tickets.

TCP application records use `[u32 big-endian length][payload]`; the first is the
raw ticket. Every outbound UDP datagram starts with that ticket, which the broker
strips before forwarding. Ticket-only UDP records register the endpoint. A framed
`{0}` TCP response confirms both peers' TCP and UDP paths before capture starts.
Video retains its eight-byte frame/chunk header. Wisp's own outer stream framing
is little-endian and independent of these application records.

The viewer opts in with `?transport=wisp`; the desktop app opts in with
`-relay`. Host QR/copy links include `transport=wisp` when that flag is enabled.
The browser connects directly to the selected relay URL and uses the supplied
password and, for WebTransport, certificate pin. Reverse proxies must preserve
the WebSocket URL's scoped path and support long-lived upgraded connections.
Use the in-app viewer; the standalone `web/index.html` remains direct-only.
Pairing errors and unsupported transports are shown explicitly. Relay mode never
silently falls back to direct WebRTC. Capture and browser decoding keep only the newest pending
frame; unsent ping probes are dropped rather than queued.

This is **hop-by-hop encryption**, not peer-to-peer end-to-end encryption: the
trusted VPS can inspect screen data and input. Room tickets isolate sessions but
do not change that trust boundary. Never log the password, tickets, or access code.

The viewer does not persist access codes, and QR/copy links contain only the
room. Every new viewer must be explicitly approved in the native host window;
capture and input remain blocked until Allow. Denial closes the connection.
Auto-generated codes use 12 cryptographically random characters without modulo
bias. Signaling requires codes of at least eight characters, uses constant-time
comparison, bounds room/message sizes and counts, checks browser origins, and
requires TLS except for loopback development.

Focused regression tests:

```sh
go test -race ./internal/relay ./internal/wisp ./internal/host ./internal/ui ./signaling
node --experimental-strip-types --test web/wisp.test.mjs
```

`TestRunNativeWebTransport` additionally accepts `RD_WISP_TEST_HELPER`,
`RD_WISP_TEST_PORT`, and `RD_WISP_TEST_PIN` for a local password-authenticated
holyWisp instance (user `rd`, test password `loopback-test-only`) allowing
ephemeral loopback destinations. It uses two real native peers, tests input and
video separately, and reports only loopback ping RTT.
Alternatively, set `RD_WISP_TEST_SIGNAL` and `RD_WISP_TEST_HELPER` to test both
native peers against a deployed signaling/broker service. That smoke test sends
only synthetic bytes; its RTT is from the machine running the test, not from an
external desktop/browser.

For a real browser check, run `TestBrowserWebTransport` with
`RD_WISP_BROWSER_SIGNAL`, `RD_WISP_BROWSER_URL`, and `RD_WISP_TEST_HELPER`.
It logs a viewer link, sends a synthetic red 320x180 JPEG, and expects mouse and
keyboard input plus initial stream settings. It never captures the desktop or
injects OS input. The associated signaling/Wisp services must use the same test
configuration above. Check the displayed image, FPS, and RTT before clicking the
canvas and pressing/releasing A.

Local native-to-native and the deployed Mac-to-VPS WebSocket tests pass,
including JPEG rendering, mouse/key events, stream settings, and live FPS/RTT.
The browser fixture used the deployed staging frontend and public TLS relay;
observed values were approximately 30 FPS and 49–96 ms browser RTT. These use a
synthetic screen and do not validate OS desktop capture or input injection.
Observed RTT varies with the current network route and is not a performance
guarantee. Cloudflare Access still requires a signed-in staging browser.

### Isolated staging deployment

Staging uses `rd-signal-staging` on loopback `8779`; the existing `rd-signal`
instance on `8777` remains unchanged. Install the unit and environment override
from `deploy/`. The first environment file supplies the existing restricted
relay credentials; the staging override uses local certificate discovery, not
an interactive Cloudflare Access URL.

The staging vhost proxies `/rd-signal` to `8779`. Include
`deploy/rd-staging-native.conf` in the existing edge-fed and direct-origin TLS
servers to expose `wss://abstracteducation.loan/rd-signal/staging` for native
hosts. Include `deploy/rd-staging-websocket.conf` in those TLS servers to expose
`wss://abstracteducation.loan/rd-wisp/staging`, preserving the exact path and
WebSocket upgrade headers. Allow only trusted site origins on holyWisp. These
are separate staging routes; they do not change production or BYOD endpoints.
The staging website remains behind Cloudflare Access.

Release sources, native packages, protection logs, and the rollback snapshot are
kept under `/opt/abstract-rdp-staging/releases/`; `current` selects the active
backend. The corresponding `web-source` is the staging frontend build input,
not the older source tree beneath `/opt/abstract-staging`. Publishing copies the
protected output into that app's served `dist` without restarting production.

Build staging downloads with the matching default endpoint (or use `-signal`
at runtime):

```sh
go build -ldflags '-s -w -X main.defaultSignalURL=wss://abstracteducation.loan/rd-signal/staging' -o rd ./macos-server
```

For Linux use `./linux-server`; for Windows use `./windows-server`. All three
share the Abstract-themed Lexend pairing window. Windows opens it by default;
use `-headless` for CLI-only operation. Windows GUI builds require CGo and a
MinGW-w64 cross-compiler when building on another OS.

The staging packages are `downloads/rd-macos.dmg`, `downloads/rd-windows.zip`,
and `downloads/rd-linux.tar.gz`. Lexend is bundled under its SIL Open Font
License, included beside the font and in the Windows/Linux packages.

Package `rd-wisp` beside the host executable and
include holyWisp's ISC license. Both builds still default to direct WebRTC;
`-relay` opts into Wisp and adds `transport=wisp` to the viewer link. Preserve
old asset URLs and native downloads in a rollback backup when publishing a
fresh protected frontend release.

## Xbox viewer

`xbox-viewer/` is an x64 UWP/WinUI 2 WebView2 viewer project for Windows and
Xbox. It reuses the React viewer, restricts navigation to the staging origin,
and supports controller-driven remote pointer/input. It cannot capture or
inject into the retail Xbox dashboard; use a PC as the host. Build and hardware
validation require Windows/UWP tooling and an Xbox. See its README for the
security model, controls, build steps, and current validation limitations.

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

### Desktop app and in-app viewer

- Launch the macOS app bundle, or run `./rd -gui` on macOS/Linux, for the pairing
  window. `-headless` refuses to share by default. For a private, physically
  secured host, explicitly add `-allow-unattended` to bypass the Allow/Deny prompt.
- The resizable desktop window shows sharing status, room/code copy buttons, a
  QR code, and a copyable connection link. Closing it or choosing **Stop sharing**
  ends the host session. QR links open the Remote viewer with the room only;
  the access code must be entered separately.
- In the web app, open **Remote desktop**, download the host, and continue through
  **Pair** and **Start**. Saved computer names and rooms are stored in this
  browser only, never access codes. Remove saved computers on shared devices.
  They do not sync between devices.
- The viewer toolbar contains special keys, fullscreen and stream settings.
  Quality/FPS controls apply live; fit, cursor and the expandable metrics display
  remain local preferences. Connection failures show an explicit retry action.
- The macOS download is for Apple Silicon. Linux requires an X11 session and
  permission to use `/dev/uinput`; macOS requires Screen Recording and Accessibility.

UI tests (no capture or live sharing):

```sh
go test ./internal/ui
```

## Security notes

- Direct data channels use SCTP over DTLS; Wisp uses QUIC encryption on each
  client-to-VPS hop, with room-scoped ticket authentication at the broker.
- The signaling token (`RD_TOKEN`) gates who may pair; use a strong, per-user
  secret and serve signaling only over `wss://`.
- Input injection is powerful: run the host only on machines you own, as the
  intended user. It cannot drive UAC/secure-desktop or the macOS login window.
- This is an MVP foundation, not an audited product — treat it accordingly.
