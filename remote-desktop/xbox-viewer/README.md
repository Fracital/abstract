# Abstract Remote for Xbox and Windows (UWP)

This x64 UWP app hosts the existing Abstract React viewer in WinUI 2 WebView2.
It is a **viewer for your PC**, not a host for the Xbox operating system.
Microsoft does not support general dashboard/game capture or console-wide input
injection on retail Xbox. Use the macOS, Windows, or Linux desktop app as host.

## Security

- Navigation is restricted to `https://staging.abstracteducation.loan` over TLS.
- Popups and external navigation are blocked.
- Pairing codes are not stored by the web viewer or included in QR/copy links.
- Every viewer must be approved on the desktop before capture/input starts.
- Only `internetClient` and `privateNetworkClientServer` are requested. The
  latter permits direct LAN WebRTC; Wisp uses the normal secure internet route.
- No filesystem, microphone, camera, Xbox capture, or broad run-full-trust
  capability is requested.
- Cloudflare Access must allow the signed-in Xbox/WebView2 session.

## Build

Use 64-bit Windows 11, Visual Studio 2022, the **Universal Windows Platform
development** workload, and a Windows 10/11 SDK supporting target `22621`.
Open `AbstractRemote.csproj`, restore NuGet packages, select **Release | x64**,
then build. For development deployment, enable Developer Mode on the PC/Xbox and
use Visual Studio remote deployment or Device Portal.

For a distributable MSIX, create a signing certificate with Visual Studio's
Packaging project or Partner Center. Do not distribute an unsigned package as
production-ready. Store publication and the publisher identity/certificate are
account-specific and are not included here.

Official implementation references:

- https://learn.microsoft.com/microsoft-edge/webview2/get-started/winui2
- https://learn.microsoft.com/uwp/extension-sdks/uwp-limitations-on-xbox
- https://learn.microsoft.com/microsoft-edge/webview2/how-to/remote-debugging-xbox

## Controller

The React viewer uses the standard Gamepad mapping:

| Input | Action |
|---|---|
| Left stick | Move the remote pointer |
| Right stick | Scroll the remote desktop |
| A | Left mouse button |
| X | Right mouse button |
| Left bumper | Enter |
| Right bumper | Tab |
| Left trigger | Shift |
| Right trigger | Control |
| Y | Stream settings |
| Menu | Fullscreen |
| B / D-pad | Back / navigate setup controls |

A keyboard and mouse can also be used where Xbox/WebView2 supports them.
The browser Gamepad API must receive controller events after interaction with
the app. Reserved console/system buttons are not intercepted.

## Validation status

The project XML and shared TypeScript controller module are checked on macOS.
The UWP project has **not** been compiled or run here: building requires a
Windows UWP SDK and Visual Studio; console behavior requires Xbox hardware.
Verify pairing, desktop Allow/Deny, video, mouse, keyboard, controller loss,
suspend/resume, fullscreen, and both transports on Xbox One and Series X|S
before calling the packaged app production-ready. The Xbox Edge viewer is the
zero-install fallback; input behavior can vary by console/browser version.
