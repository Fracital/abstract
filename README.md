# Abstract

Run `npm ci` and `npm run dev` to start the app locally. For a production build, run `npm run build` followed by `npm start` using Node.js 22.18 or newer. The server listens on port 8080 by default; override it with `PORT`.

Browser uses powerMouse (STomp) with Epoxy and the server's `/wisp/` WebSocket relay. In production, serve the app over HTTPS and forward WebSocket upgrades on `/wisp/` to the Node server. A static-only deployment does not provide the relay. The default proxy setup shares the app's origin; use powerMouse's origin isolation mode when hosting arbitrary, untrusted content in production.

Profiles and settings are saved in the current browser.
