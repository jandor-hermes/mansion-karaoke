# Real-time key transposition — implementation plan

Status: Phase 1 opt-in extension prototype built and exercised in real Firefox; quality/physical AV-sync gate remains open. Server/queue/phone integration has not started. See `spikes/001-pitch/RESULTS.md` for measured results, limits, and the current PARTIAL verdict.
Baseline: `c101dcc2cd88ac1589c2a64ff71d7df3ef9b881b`.

## Goal and non-goals

Transpose the managed YouTube player's audio from -6 to +6 integer semitones without changing speed, restarting the video, or moving processing off Firefox. Reset means 0. Each queue entry owns its setting; a new entry starts at 0 even if the same video was previously tuned. Preserve existing guest UI styling, queue rotation/manual ordering, advertisements, fullscreen, and playback controls.

No tempo control, automatic musical-key detection, singer presets, cross-session song library, new transport, server-side DSP, CDN, or unrelated playback refactor.

## Findings and decision

Use the MIT-licensed Signalsmith Stretch Web Audio/WASM processor, with a small independently written adapter. Read Modulate as an architectural reference only: do not copy its GPL engine, bridge, tests, or UI. Review the license notices of the exact processor artifact and bundled dependencies before shipping. Pin the package/revision and include applicable notices in the extension and Mac distribution.

References inspected:

- Modulate revision `69d265d4d8b190eaaafe0648f9c95cd69fab3de3`: [AGENTS.md](https://github.com/Maikuh/modulate/blob/69d265d4d8b190eaaafe0648f9c95cd69fab3de3/AGENTS.md), [audio engine](https://github.com/Maikuh/modulate/blob/69d265d4d8b190eaaafe0648f9c95cd69fab3de3/lib/audioEngine.ts), [injected script](https://github.com/Maikuh/modulate/blob/69d265d4d8b190eaaafe0648f9c95cd69fab3de3/entrypoints/injected.ts), [content script](https://github.com/Maikuh/modulate/blob/69d265d4d8b190eaaafe0648f9c95cd69fab3de3/entrypoints/content.ts). GPL-3.0 reference, not a dependency.
- Signalsmith Stretch revision `88061fd4eda56a2353c5d65c74aa3f4ccf76f9da`: [Web Audio documentation](https://github.com/Signalsmith-Audio/signalsmith-stretch/blob/88061fd4eda56a2353c5d65c74aa3f4ccf76f9da/web/release/README.md), [MIT license](https://github.com/Signalsmith-Audio/signalsmith-stretch/blob/88061fd4eda56a2353c5d65c74aa3f4ccf76f9da/LICENSE.txt). Official Web wrapper supports live input, `schedule({semitones, active})`, `configure`, and `latency()`; live input ignores its rate/input/loop controls.
- SoundTouchJS revision `d9e39a7ddcf74c7a145bbba45856f30068c82b79`: [repository](https://github.com/cutterbl/SoundTouchJS/tree/d9e39a7ddcf74c7a145bbba45856f30068c82b79), [MPL-2.0 license](https://github.com/cutterbl/SoundTouchJS/blob/d9e39a7ddcf74c7a145bbba45856f30068c82b79/LICENSE). Credible alternative but not the initial engine. Modulate documents better chord/transient quality after switching to Signalsmith; these are upstream findings, not our measurements.

Firefox-specific lessons from the reference:

1. Construct the AudioContext, source, worklet, and worklet options in the page's MAIN execution context, not Firefox's content-script sandbox; the latter has cross-realm structured-clone failure modes.
2. Load a packaged external main-world script and a packaged, web-accessible worklet module. Do not use inline injection, CDN, data URLs, or the upstream factory's Blob worklet URL on YouTube. Validate current YouTube CSP and WASM startup in real Firefox.
3. `createMediaElementSource` is once per element for the document lifetime, not once per context. Closing the context does not restore native element output.
4. Only capture after the context is running and the processor has successfully initialized. A remote-phone button is not a user gesture inside the YouTube document.
5. Modulate pins `signalsmith-stretch` 1.3.2, uses explicit stereo to avoid a channel-change bug, and uses split computation to meet Firefox rendering deadlines. Recheck these against the artifact we actually pin.
6. Critically, Modulate explicitly reports approximately 145 ms worklet delay, plus audio-device/context latency, and DOES NOT delay video. It does not establish that our lyric-synchronization requirement is satisfied.

## Existing integration points

- `packages/playback-protocol/src/index.ts`: Zod command/event schemas. Commands already carry room/command identity; play carries item/video identity.
- `apps/control-plane/src/index.ts`: queue item parsing/serialization, current/queue/history, command issuance, status, authenticated controls, and Auto-KJ scheduling.
- `apps/control-plane/src/guest-ui.ts`: existing controls and shared client status updates. Extend current render/status-deduplication logic rather than a separate pitch UI app.
- `players/firefox-extension/src/index.ts`: command router, player state, controller client and document bootstrap.
- `players/firefox-extension/src/background.ts`: 750 ms command polling, status fetching, reconciliation, content-event validation and publication. Reuse these paths; do not introduce WebSockets.
- `players/firefox-extension/src/content.ts`: playback session/load generations, ad guards, player-element discovery, and DOM bridge setup. Existing observer watches child-list changes, not player-class changes; pitch needs an explicit ad-class watcher.
- `players/firefox-extension/src/page-bridge.ts`: MAIN-world bridge already loaded via `page-bridge.js`; extend its bootstrap to install an independently implemented audio helper rather than create a competing navigation mechanism.
- `players/firefox-extension/scripts/build.mjs` and `manifest.json`: bundle the new helper into page-bridge and copy the processor as a separate web-accessible resource; preserve the current MV2/esbuild build. Add no broad new permissions.

## Phase 1 — extension-only proof of concept (hard gate)

Do this before queue schema, server endpoints, or production remote controls. Implement a bounded opt-in experimental mode inside the existing extension, default off. Use a temporary extension-local debug control for semitones/reset and a small diagnostic readout; it should target only the extension-managed player session, not arbitrary YouTube tabs. Keep the diagnostic harness removable.

Suggested modules:

- `src/pitch-engine.ts`: MAIN-world graph, source cache, routing, processing lifecycle.
- `src/pitch-messages.ts`: small side-effect-free validated JSON message/status types.
- `src/stretch-node.ts`: independent thin wrapper around the official processor protocol, if the factory cannot load a static URL directly.
- Build output `dist/signalsmith-processor.js`: exact licensed upstream processor artifact, copied by the build, not handwritten DSP.
- Reuse/extend the current page bridge's DOM-node JSON/event channel. No bearer tokens, extension APIs, arbitrary URLs, or server authority enter MAIN world. A DOM channel is not a security boundary against the page; validate it and derive the processor URL from our injected script's extension URL, not page-provided input.

### Audio graph and ownership

- One document-lifetime AudioContext and MAIN-world singleton. Cache sources with `WeakMap<HTMLMediaElement, MediaElementAudioSourceNode>`; serialize graph initialization and keep the latest requested state across awaits.
- Before first nonzero request: leave native audio completely untouched. Initialize the worklet and resume the context with bounded waits; only then capture the active element.
- Nonzero: source -> Signalsmith processor -> gain/peak protection if needed -> destination. Maintain stereo/channel correctness. Evaluate limiting and gain matching with actual audio rather than blindly copying compressor constants.
- Zero, advertisement, no matching managed song, or processor failure: source -> destination. Bypass means route around the processor, NOT stop/disconnect the only output or close a context that owns sources.
- Never send a source through dry and wet routes at full gain simultaneously. Brief controlled gain ramps may reduce clicks, but differently delayed paths can comb-filter/echo; measure reset and first-activation transitions.
- Preserve one source if an old video element returns; retired captured elements remain safely bypassed. Rebuild a failed worklet in the same live context only if needed, never recapture a previously captured element.
- Do not alter playbackRate for this feature. At normal karaoke speed it remains 1; keep browser pitch-preservation behavior unchanged. Do not use the worklet's live-input rate as tempo control. Test native YouTube speed interaction; do not expand this feature into speed control.
- At extension reinjection/update, adopt the existing MAIN-world singleton/channel. Never create a second context owner for the same element. Real document unload can dispose; bfcache suspension/restoration must not strand sources.
- Autoplay refusal: report `waiting-for-gesture`, preserve unprocessed audio where possible, and provide a precise instruction to click the TV's YouTube page or allow sound. Check `context.state`, not just a userActivation heuristic. Never silently report successful transposition.
- A suspended context after capture is a distinct recovery problem: bypass alone cannot restore sound until it resumes. Report this honestly; retry on a real page gesture, do not close it.
- Source capture may also fail if another extension has captured the element, or produce silence for a restricted/cross-origin media source. Include those in the spike; do not change YouTube's media URL/crossOrigin attribute and reload playback as a workaround.

### Lifecycle handling

- Couple apply requests to room, active play-command identity, item, video, and local load generation. Recheck after every async startup/resume/configure step so a reset/skip cannot be overtaken by an earlier request.
- Bypass and clear buffered state at retirement/load start; confirm the new video before applying its requested pitch. Returning from an ad reapplies only the current matching song's latest setting.
- Observe ad-showing/ad-interrupting class changes as well as element swaps and media load/empty events. Do not modify existing ad suppression or queue-advance authority.
- Seeking, pause/resume, and source discontinuities require a tested processor reset/flush strategy. Inspect official processor behavior before deciding whether reset requires configure or replacement of the worklet; do not invent an upstream flush API. Keep source/context ownership intact.
- Ensure old-song audio buffered inside the processor cannot leak into a new entry, an ad, or after a seek. Skip still cuts immediately; natural ending/drain requires separate handling below.

### Four feasibility questions

1. Given the packaged extension on real YouTube in Firefox, can static extension resources/WASM start and capture the managed player without silence, CSP failures, or cross-realm errors?
2. Given representative backing tracks, do live shifts through -6..+6 sound acceptable on chords, transients, bass, and sustained material without clicks, clipping, or tempo changes?
3. Given an audio/visual synchronization fixture, is additional lyric lead small and stable enough after first activation, reset, seeking, and a long run?
4. Given ads, SPA transitions, element replacement, autoplay blocking, and rapid reset/skip, does playback remain reliable with no pitch/tail carried into another entry?

### Latency and lyric-sync gate

Unchanged media duration prevents cumulative tempo drift but does NOT remove the fixed delay introduced by DSP. Karaoke lyrics are commonly burned into the video, so delaying an HTML lyric overlay or changing currentTime cannot compensate them independently of the audio.

Record reported processor latency and available context/device latency, but do not count their sum as an end-to-end measurement. Measure a known audio/visual event fixture before and after processing on real Firefox, using a local fixture plus an uploaded/available YouTube fixture where possible. Document sample rate, Firefox/macOS, output device, configuration, and observed additional AV offset. A loopback/capture setup must actually include the audio graph's output; synthetic/offline tests alone cannot pass this gate.

Try a small bounded comparison of low-latency and quality configurations (including split computation); Modulate's 120 ms block/30 ms interval is a quality reference, not an accepted default. Evaluate CPU deadline misses alongside latency.

Proposed engineering acceptance target, subject to the user's listening/visual validation: no more than 80 ms additional audio lag relative to baseline and no more than 20 ms offset drift over a ten-minute fixture. These are project acceptance proposals, not established universal perception limits. Require a human lyric-sync check and audible quality approval at the extremes and typical +/-1..3 shifts. Test built-in/wired output first; report Bluetooth/device delay separately, not as solved by DSP.

If acceptable quality cannot meet lyric sync, stop production integration and record PARTIAL/INVALIDATED with evidence. Do not claim schedule-time compensation aligns video. Do not silently relax synchronization or build frame-delayed/canvas video playback: that is a larger architecture change with fullscreen/DRM/performance costs requiring a separate decision.

### Spike evidence and verdict

Save a short results file with exact dependency version, configuration, real Firefox checks, latency/quality evidence, failure reproduction, and VALIDATED/PARTIAL/INVALIDATED verdict. Include a repeatable run command and local control instructions. Automated tests validate state/DSP; listening and AV sync remain explicit human acceptance items. No production remote controls before this gate passes.

## Phase 2 — authoritative per-entry state and existing transport

### State contract

Use one canonical field name, `pitchSemitones`, on QueueItem and play commands. Default absent legacy input to 0. Reject nonintegers, out-of-range values, strings, NaN/infinity, and null; do not silently clamp API requests. Persist with the entry for its current in-memory queue/history lifetime, not by YouTube video ID or singer. The existing queue clears on server restart; do not introduce persistence solely for pitch.

The controller owns requested pitch. The extension separately reports applied pitch/status for the current playback generation: `bypassed`, `pending`, `applied`, `waiting-for-gesture`, `ad`, or `error`, with optional measured/reported latency. The UI must not imply a requested pitch is audible before acknowledgement. During ads retain requested song pitch but show processing bypassed.

### API and protocol additions

- Add shared integer semitone schema in playback-protocol.
- Include `pitchSemitones` (default 0) on every play path: first enqueue, normal advancement, Play next when it becomes current, Play now, history replay, document bootstrap and reconciliation.
- Proposed authenticated endpoint: `POST /control/pitch` with `{ itemId, pitchSemitones }`. It updates that specific pending/current entry. Unknown/retired item returns 409; invalid payload 400; unauthorized 401. Never reinterpret a stale current-song request as targeting whichever song is now current.
- For a pending item: update state only. For current: update its canonical value and retained active play snapshot, increment the existing change/version mechanism and issue a targeted `setPitch` command.
- `setPitch` carries target itemId/videoId and the active play command's identity in a distinct field (e.g. `playCommandId`), plus existing room/command envelope. Its commandId identifies the control, not a new playback session. Include a monotonic pitch revision so older applies/acks cannot overwrite newer state within that generation.
- Add a nonterminal pitch-status event using the existing extension publication endpoint/validation, scoped to the same playback identity/revision. Do NOT report a DSP failure as an existing terminal song error: it must bypass, surface a pitch warning, and leave queue/playback running.
- Extend `/status` with canonical entry settings and current applied pitch/status/capability. Reuse the existing guest refresh/worker and overlay status fetch, not a new broadcast layer.

### Convergence and races

The current server exposes latest command plus authoritative status, not a durable per-control event stream. Pitch cannot rely only on seeing a `setPitch` command: a subsequent pause/volume command can supersede it before the next 750 ms poll.

Use the already fetched status to idempotently reconcile the active entry's desired pitch/revision each poll, including reconnect/restart. Do not navigate/replay the video merely to reconcile pitch. Update the retained active play payload too, so full document recovery gets current pitch rather than the original value. Ensure status parsing/dedup keys include the new fields.

Use absolute pitch writes rather than remote increment commands. Clients send the visible absolute target, server serializes writes, last accepted write wins, and all clients converge on canonical state. Rapid local taps may coalesce while retaining the newest desired value; no out-of-order HTTP result may roll back the display.

A skipped song's in-flight request/ack must not affect its successor. Duplicate YouTube videos with different item IDs remain independent. An async graph build and content session bootstrap must obey the same identities. New clients and disconnected/reconnected players receive the current state without a new video load.

Mixed versions: absent fields mean 0 for old entries. An old extension must not be shown as successfully applying pitch; expose unsupported/unknown capability with update instructions, or require coordinated extension/server update before enabling the controls. Do not let an unsupported command enter the existing generic COMMAND_FAILED song-error path.

## Phase 3 — remote controls, existing design

- Add an inline `Key: - / Original (0) / + / Reset` group beside existing playback controls, using existing button, hint, toast and status styles. Label signed semitone values, e.g. `Key: -2 semitones`; this is relative transposition, not detected musical key.
- One-step buttons, inclusive -6..+6 limits, reset sends 0; disable boundary buttons with explanatory labels. No confirmation modal. Disable when no current song, and show why when processing is unavailable or needs the TV-page gesture.
- Add the same compact editor to an existing queue-entry action/details area so pending entries can be configured independently, without a new screen or redesign.
- Render canonical state on all connected clients and distinguish pending/applied/ad-bypass/failure. Treat reset as a normal direct state update, not a video restart. Retain current controls and mobile layout.
- Replaying a history entry creates a new queue entry at 0 by default; do not accidentally inherit pitch through object spread. An explicit future 'replay with same key' option is out of scope.

## Phase 4 — tests, packaging, release gate

Automated tests, added alongside implementation:

- Protocol/API: all integers -6..+6, default/reset, invalid inputs, authorization, target/revision validation.
- Queue: independent entries including duplicate video IDs; pending edits; every play/start/replay path; movement/Auto-KJ unchanged; current setting reflected in activeCommand and status.
- Router/background/content: identity propagation; stale command/ack ignored; latest-state reconciliation after missed commands; rapid pitch+pause/volume; reconnect; current session recovered without restart; unsupported extension warning; pitch errors nonterminal.
- MAIN-world engine with fake graph: one source per element, one context owner across reinjection, element A -> B -> A, zero/ad/error bypass, startup timeouts, suspended context, processor crash, reset while awaiting initialization, flush/routing of song boundaries.
- Actual bundled processor/offline harness: expected pitch for all steps, unchanged frame/time progression, channel correctness, clipping/transients, reported delay and discontinuity behavior. This does not establish real Firefox deadline reliability or lyric sync.
- Build: static worklet and any WASM/data files present; no Blob/CDN dependency; manifest paths; dependency notices; packaged Mac app includes same extension assets. Verify hash/version of pinned processor artifact.

Real Firefox integration matrix (record evidence, do not substitute Chromium):

- Initially untouched zero, first activation, every semitone/reset during music, repeated rapid changes, no video reload.
- Pre-roll/mid-roll/return, ad element replacement/reuse; no modified ad behavior.
- Pause/resume, seek, buffering, fullscreen/theater, SPA and full navigation, normal ending, skip, manual Play now, duplicate-video queue entries, extension reload/update, reconnect, autoplay blocked/allowed.
- Ten-minute AV fixture and a full representative song/listening check; stereo and available mono material; common sample rates and target host output route.
- Two phones plus controller: set current/pending entry, simultaneous writes, reset and limit handling, transient disconnect; unchanged guest UI/queue/playlist workflows.

Important existing boundary: content.ts reports natural ending as early as 0.75 s before media duration and pauses the element. DSP adds a delayed tail on top. Test this explicitly; retain authority/identity guards, but ensure successful transposition does not introduce additional truncation or old-song tail overlap. Any pitch-specific drain handling must not turn an explicit Skip into a delayed stop. Avoid an unrelated rewrite of end detection.

Run existing protocol, control-plane, Firefox test/check/verify, and macOS packaging checks as applicable; record commands and results. Default production feature off until spike acceptance and regression gates pass. A rollback disables controls and bypasses the processor; captured elements still need a live graph, so disabling must not close their context.

## Work sequence and completion definition

1. Extension-only opt-in POC, packaged engine, source ownership and diagnostics.
2. Real Firefox quality/latency/lifecycle experiments; write verdict and limitations. If blocked, stop here.
3. Shared schema and controller-owned per-entry state with API tests.
4. Targeted commands, nonterminal acknowledgements, snapshot convergence, all playback transitions.
5. Existing-style current/pending controls and cross-client tests.
6. Real YouTube regression matrix, human listening/sync acceptance, full packaging verification and notices.

Done means all requirements exercised, not just audio heard at one pitch: evidence for unchanged speed, acceptable lyric sync, live changes/reset, no per-entry carryover, cross-client convergence and unchanged ads/queue/playback. Latency, autoplay, external audio-extension conflicts and tested hardware/browser limits must be documented in release notes. This plan itself does not mark any of those runtime checks passed.
