# Music

Deezer search and 30-second previews work without a downloader. The source menu also offers Audius, Openverse, Internet Archive and live radio.

To enable server downloads with [kmille/deezer-downloader](https://github.com/kmille/deezer-downloader), add `DEEZER_COOKIE_ARL` to the host's ignored `.env` file. Keep this account cookie private. Run:

```sh
docker compose -f compose.music.yaml up -d
export MUSIC_DEEZER_URL=http://127.0.0.1:5000
npm run build
npm start
```

For development, run `npm run dev` in the same shell instead of building and starting. For an existing downloader, set `MUSIC_DEEZER_URL` in the app process environment to its private base URL and skip Docker setup.

Sign in as an owner or admin. The download icon on Deezer rows queues a track in the downloader; a checkmark means the request was accepted. Check the downloader on localhost:5000 for completion. Files are stored under `data/deezer` with this Compose setup. Playback in the site remains a preview.
