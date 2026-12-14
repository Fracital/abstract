# Music

Deezer search and 30-second previews work without a downloader. Music uses Deezer for browsing and search.

To enable server downloads with [kmille/deezer-downloader](https://github.com/kmille/deezer-downloader), add `DEEZER_COOKIE_ARL` to the host's ignored `.env` file. Keep this account cookie private. Run:

```sh
docker compose -f compose.music.yaml up -d
export MUSIC_DEEZER_URL=http://127.0.0.1:15000
npm run build
npm start
```

For development, run `npm run dev` in the same shell instead of building and starting. For an existing downloader, set `MUSIC_DEEZER_URL` in the app process environment to its private base URL and skip Docker setup.

To persist this setting, put `MUSIC_DEEZER_URL=http://127.0.0.1:15000` in `.env.local` and restart the app. The downloader must expose its `/downloads/songs/` route privately to the app server.

All listeners can press Play to save and play the full track. Owners and admins can also use the download button to save without playing. A checkmark means the download finished. The first play waits for the file; subsequent plays reuse it. The downloader stores tracks in `data/deezer/songs` until you remove them. Without a configured downloader, all listeners get previews.
