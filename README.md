# Abstract

Run `npm ci` and `npm run dev` to start the app locally. For a production build, run `npm run build` followed by `npm start` using Node.js 22.18 or newer. The server listens on port 8080 by default; override it with `PORT`.

Browser uses powerMouse (STomp) with Epoxy and the server's `/wisp/` WebSocket relay. In production, serve the app over HTTPS and forward WebSocket upgrades on `/wisp/` to the Node server. A static-only deployment does not provide the relay. The default proxy setup shares the app's origin; use powerMouse's origin isolation mode when hosting arbitrary, untrusted content in production.

Profiles and settings are saved in the current browser.

Music uses the Deezer catalog. For full-length playback in Abstract, set `MUSIC_LIBRARY_DIR` in the server environment to a directory of audio files you’re authorized to serve. Name each file with its Deezer track ID, for example `3135553.mp3`. Abstract supports MP3, FLAC, M4A, Ogg, and WAV files and serves them through the built-in player.

The Games page uses LuminSDK for its catalog, covers, and game player. Favourites and recently played games are saved in the current browser.

Abstract AI streams through Routera. Set `ai_key` in `.env`, or set `ROUTERA_API_KEY` in the server environment, then restart the server. The model picker offers Claude Haiku 4.5, GPT-6 Luna, GPT-5.6 Sol, GPT-5.6 Luna, and GPT-5.6 Terra. Replies are capped at 512 output tokens. Abstract also truncates visible GPT replies on the server if Routera ignores the requested cap; Routera’s usage can still include tokens generated upstream.
