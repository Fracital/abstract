Abstract Remote - staging Linux host

Install: sh install.sh
Direct WebRTC: rd-linux -gui
Wisp relay: rd-linux -gui -relay
Headless: rd-linux -headless -allow-unattended -room my-pc -token YOUR_PRIVATE_CODE
The unattended flag explicitly bypasses desktop Allow/Deny approval; use only
on a private, physically secured host. Normal GUI launches require approval.

The window's link and QR open https://staging.abstracteducation.loan/.
Signaling is isolated at wss://abstracteducation.loan/rd-signal/staging.
Both viewer and host must select the same transport. The relay flag adds
transport=wisp to the viewer link. Direct WebRTC remains the default.

Requires an X11 session and permission to write to /dev/uinput. The installer
configures the input group; log out and back in before sharing. Keep rd-wisp
beside rd-linux or on PATH. Wayland and audio are not implemented by this host.

Wisp needs UDP connectivity to the configured relay. The staging relay currently
uses a private VPS address and requires the appropriate network/VPN route.
It cannot bypass a blocked UDP path, and sub-10 ms internet latency is not
guaranteed. Wisp encryption terminates at the trusted VPS, unlike direct WebRTC.

Run the host only on machines you own and stop sharing when finished.
The relay helper includes holyWisp 0.5.4; see holyWisp-LICENSE.
