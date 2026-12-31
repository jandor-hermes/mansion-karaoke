# Local control plane

Phase 2's minimal loopback control-plane vertical slice. It owns queue state and emits provider-neutral playback commands; the Firefox extension remains a separate playback agent and reports events back to `/events`.

## Run

From the repository root, install the locked workspace dependencies and run the controller from source:

```sh
bun install --no-save
KARAOKE_TOKEN=change-me KARAOKE_ROOM_ID=local bun apps/control-plane/src/server.ts
```

For the complete friend-facing developer workflow, including token generation and the Firefox build, use `./scripts/karaoke-dev.sh run` and follow [Develop from source](../../README.md#develop-from-source-macos-or-linux).

The service binds `0.0.0.0` (all interfaces) so phones on the same Wi-Fi can load the guest page; set `KARAOKE_BIND=127.0.0.1` to restrict it to loopback again. **Security tradeoff:** binding LAN-wide exposes an authenticated control API (queue, playback controls) to everyone on the local network — anyone with the `KARAOKE_TOKEN` party secret can steer playback, so use a long random token and treat it as shared, revocable, and unsuitable for untrusted networks. At startup the server prints its loopback URL plus `guest UI (phones on this Wi-Fi): http://<LAN-IP>:<PORT>/` lines for every LAN IPv4 address it detects.

Every API request except `GET /` requires `Authorization: Bearer <KARAOKE_TOKEN>`.

## All-in-one app

`src/host/main.ts` is the entry point of the packaged app for Linux, Windows and macOS. It runs this controller together with a private copy of Firefox and the player extension. [Build it](../../README.md#build-the-all-in-one-app) with `bun run host:build`; differences between operating systems live in `src/host/platform/`.

These environment variables apply to the packaged app only:

| Variable | Effect |
| --- | --- |
| `KARAOKE_LAN_ADDRESS` | LAN IPv4 address to put in the join QR code. Ignored unless this computer has that address. By default the app uses the address of its internet connection. |
| `MANSION_STATE_DIR` | Folder for the private Firefox, its profile, the party token and `host.log` |
| `MANSION_EXTENSION_DIR` | Built extension to load instead of the packaged one |
| `MANSION_FIREFOX` | Firefox executable to run instead of downloading one |
| `MANSION_HEADLESS=1` | Run Firefox without a window |
| `MANSION_SMOKE=1` | Exit successfully once the player connects |

`PORT` (default 3010) and `KARAOKE_AUTO_KJ=off` work here too. If the port is taken, the app picks another.

## Guest UI (phones)

Open `http://<Mac-LAN-IP>:3010/` on a phone on the same Wi-Fi (the exact URL is printed at startup, e.g. `http://192.168.4.31:3010/`). The page is a single self-contained HTML document served by the control plane, assembled from the files in `src/guest/` — dark party styling, big touch targets, no framework or build step. On first load it asks for a display name and shows the party token as ordinary text for easy entry, then stores both in that phone browser's `localStorage` (the token remains a shared party secret, not a personal credential). New queue items carry the display name as `requestedBy`, which appears in Now Playing, Queue, and History; guests can edit their name or token through Profile. It supports search, a Now playing + queue view polled from `GET /status` every 2.5 s, and pause/resume, skip, volume ±0.25, and fullscreen control buttons. Each queued card has `↑`/`↓` buttons (move up/down via `POST /queue/move`) and a `✕` button (remove via `POST /queue/remove`); the currently playing card has no such buttons.

CORS: the control plane allows the Firefox extension origin plus same-LAN `http:` origins (`192.168.x.x`, `10.x.x.x`, `172.16–31.x.x`, `localhost`/`127.0.0.1`), so the phone-served page can call the API; `https` and public-host origins are rejected.

## API

Request bodies over 64 KB are refused with `413`.

- `POST /queue` — enqueue a song; accepts `{ "itemId": "song-1", "videoId": "YouTubeId", "title": "optional", "channel": "optional", "duration": "optional", "thumbnail": "optional", "requestedBy": "optional display name" }` (duplicate item IDs are idempotent). Returns `400` if a text field is too long and `409` when 200 songs are waiting
- `POST /queue/next` — put a song at the front of the waiting queue; starts immediately when idle. Has the same limits as `POST /queue`
- `POST /queue/play-now` — interrupt and play a new song immediately while preserving the waiting queue
- `POST /queue/play` — JSON `{ "itemId": "song-1" }`; play an existing queued item immediately while preserving the stored order of every other waiting item
- `POST /queue/clear` — clears all waiting items without interrupting the currently playing song or changing history
- `GET /join-info` — authenticated endpoint for the TV extension; returns a LAN join URL whose fragment carries the shared party token for one-scan entry
- `GET /status` includes newest-first `history` for ended, skipped, and replaced songs (up to 100 entries in memory)
- `POST /queue/remove` — JSON `{ "itemId": "song-1" }`; removes a queued item and returns `{ "queue": [...] }`. Returns `409` for the currently playing item (skip instead) and `404` if the item is not queued.
- `POST /queue/move` — JSON `{ "itemId": "song-1", "position": 0 }`; 0-based index within the remaining queue as listed (playback order), invalid positions are clamped. Returns `400` for the currently playing item or an unknown itemId, plus the updated `{ "queue": [...] }` on success.
- `GET /player` — what the player should be doing now: the song to play (`play`, or `null`), `paused`, `volume`, the songs for the TV overlay, and counters for requests that are not a state (`fullscreenRequests`, and `pauseRequests` so that pressing Resume again retries blocked playback). Schema: `desiredPlayerStateSchema` in `packages/playback-protocol`
- `POST /events` — accepts schemas from `packages/playback-protocol` (an `ended` event for the current item advances the queue)
- `POST /control/pause`, `/control/resume`, `/control/skip`
- `POST /control/volume` — JSON `{ "volume": 0.0..1.0 }`
- `GET /status` — current item, queued items in playback order, `upcoming` (the estimated wait for each queued item)
- `POST /search` — JSON `{ "query": "karaoke", "continuation": "optional-token" }`; delegates to an injected search adapter. Without one, returns `503 { "error": "search_not_configured" }`.
- `GET /suggest?q=...` — no-key YouTube autocomplete suggestions; authenticated like the other API routes.

### Search

`src/youtube-search.ts` exposes `createInnertubeSearchAdapter(client)`, which posts `/youtubei/v1/search` through the `client.http.post` of a `youtubei` client, without an official Data API key. It parses raw `videoRenderer`/continuation nodes and returns normalized `{ items, continuation }`. `src/bootstrap.ts` supplies the client. The parser and adapter are fixture-tested without network access.

Run `npm --prefix apps/control-plane run search:smoke [query]` for an optional no-secret smoke. It only checks the fixture-backed adapter seam and prints `SKIP` for live network access; live YouTube search is not exercised or claimed.

The player polls `GET /player` and applies whatever differs from what it did last, so it needs no saved position after a restart. Each start of a song has its own `commandId`, which the player sends back in its events. `instanceId` changes when this service restarts. Queue authority stays in this service.

## Tests

```sh
npm --prefix apps/control-plane test
```

The integration tests cover authentication, enqueue/play-next, ended advancement, skip, pause/resume/volume, idempotent queueing, provider restart polling recovery, queue removal (including the currently-playing guard), and queue reordering with position clamping.

The implementation retains the repository's MIT attribution and uses the existing provider-neutral protocol schemas.
