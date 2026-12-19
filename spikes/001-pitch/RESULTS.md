# Phase 1 pitch POC results

## Verdict: human listening check passed (user, 2026-12-18); physical AV measurement and long-run/real-ad checks remain open

An opt-in extension-only prototype is built and exercised. **This is not the completed server/queue/phone feature and is not a release approval.** No production server schema, remote controls or transport was added, and the user's normal Firefox profile was not updated. The prototype is off until enabled on an explicitly selected YouTube tab.

## Verified artifact and implementation

- Static local Signalsmith Stretch **1.3.2** processor and embedded WASM, loaded through an extension resource in a real page MAIN-world AudioWorklet.
- Processor SHA256: `97530b11d5bc01015af4cde40d6aa55ff10c40aa1294ca4c8c5762027d517a46`.
- Vendored archive/provenance and full MIT notice in the build. No GPL Modulate implementation/tests copied, CDN, runtime download, or scratch-directory build dependency.
- Main-world engine singleton and per-element source cache; context kept alive for bypass after capture.
- Explicit tab opt-in, live -6..+6 controls, reset/disable, ad-class bypass, pause/seek discontinuity handling, and diagnostic status.
- Content-level regression tests revoke the experiment and reset on disable, skip, natural completion, SPA video change and a new queue entry (including the same video ID).
- Experimental prototype default: **30 ms blocks, 7.5 ms interval, split computation**. This is a provisional low-latency experiment, not an accepted production quality profile.

## Real Firefox/YouTube smoke tests

Browser: **Firefox 161.0.1**, isolated headless profiles, **48 kHz** processing, physical output muted by a test-profile preference. Selenium **4.36.0**, geckodriver **0.37.1**. Playback fixture: official Big Buck Bunny YouTube upload `aqz-KE-bpKQ`.

Evidence:

- `firefox-lowlatency-results.json`: **smokePassed: true** using the actual prototype default.
- `firefox-results.json`: **smokePassed: true** with a test-only quality configuration override.
- Corresponding `.log` files preserve driver diagnostics.

Each run exercised all 13 integer settings (the 12 nonzero values and zero), verified non-silent input/processed samples at all 12 nonzero steps, and checked that the YouTube video clock continued to advance with playbackRate exactly 1. No video navigation/restart was requested for pitch changes. It also exercised:

- no AudioContext before first nonzero request;
- real page pause -> DSP bypass -> real page resume -> pitch restored;
- real media seek -> pitch restored;
- synthetic ad-class entry/exit -> bypass and restoration;
- reset and disable.

The temporary test XPI adds MAIN-world analyser taps. The quality comparison additionally overrides engine configuration before capture; neither probe nor override ships in the ordinary extension. Non-silent samples prove that this was not only an acknowledged command, but **do not establish musical quality, absence of glitches or physical speaker output**.

### Processor-reported latency, not measured lyric lag

- Prototype low-latency profile: **38 ms** in the browser's rounded diagnostic; official worklet reports **37.5 ms** in the simulator.
- Quality reference profile (120/30/split): **150 ms** in Firefox and simulator.
- A 60/15/split profile reports **75 ms** in simulation only; it has not received the real Firefox comparison run or listening acceptance.

These values exclude the complete context/device path and any downstream limiter/lookahead. They are **not end-to-end AV measurements**. The quality reference alone exceeds the plan's proposed additional-lag target; the low-latency profile only creates headroom and still needs actual quality/sync validation. Burned-in lyrics are not independently delayed by this implementation.

## Actual processor characterization

`node spikes/001-pitch/measure-processor.mjs` ran successfully against the repo-vendored artifact. `processor-results.json` records:

- 10/10 spectral-estimator validation fixtures passed.
- Synthetic sine transposition through every integer step at multiple input frequencies, plus chord/config comparisons and frame-processing samples.
- Synthetic envelope arrival close to the processor's reported latency; this is not video/speaker capture.
- Verified reset behavior: filling the actual processor with tone, calling its **configure with explicit blockMs** (which invokes upstream WASM `_reset`), then feeding silence produced **peakAfterReset = 0**. Merely toggling `schedule.active` is not treated as a flush.

Limitations: the spectrum estimator uses a finite window; some low-frequency estimates deviate noticeably (e.g. 130.81 Hz at -5 semitones estimated 18.65 cents high). These are reported, not labeled quality passes or silently octave-corrected into success. Short timing samples in Node are not Firefox deadline reliability evidence. Synthetic chord measurements do not substitute for listening to backing tracks.

## Automated verification

Executed successfully:

- `bun run firefox:check` — TypeScript check.
- `bun run firefox:build` — static assets and processor hash verified.
- `bun run firefox:verify` — 14 assets verified, no embedded secrets detected.
- `bun run firefox:test` — **133 tests, 14 files passed** at this checkpoint.
- Control-plane suite — **110 tests, 10 files passed**.
- `bun run macos:test` — **18 tests passed**, including branded-bundle/resource and packaged-controller checks.

The existing negative-path/background tests print expected failures and a connection-refused diagnostic for a non-running local controller; their assertions pass. This is not presented as a warning-free log. No live party server or installed app was replaced.

## Issues found and fixed during verification

- Mock-only tests missed an initial AudioContext statechange race that invalidated the first graph build. The real Firefox test caught it; shared startup and generation guards were corrected.
- Initial code omitted active:true, actual element binding, complete stereo options and build portability. Review caught these before runtime acceptance.
- Disabling/retiring previously failed to clear pitch; content regression tests now cover those paths.
- Disconnecting only the source left delayed wet output connected; bypass now disconnects wet output and resets DSP before reactivation/discontinuity.
- Active:false/true was incorrectly assumed to flush buffers; replaced with verified configure/reset behavior.
- Startup now has a bounded processor deadline, and late module completion cannot create an abandoned processor after cancellation. Gesture retry re-arms after a failed gesture.
- WebDriver-sandbox AudioContext construction stalled while a genuine MAIN-world script ran. Runtime probes therefore use the same real external-script realm boundary as the extension. YouTube Trusted Types also rejects WebDriver-sandbox script-src assignment; the test-only probe is injected by its temporary extension content script, not by weakening page CSP.

## In-graph delay measurement attempt (recorded as blocked)

`av-sync-measure.py` cross-correlates a volume-dip envelope between source and wet-path analyser taps in real Firefox. The method did not converge:

- raw-waveform correlation gave spurious peaks (+3 semitones: 141 ms, -3: 0 ms) because a pitch-shifted output is not a time-shifted input;
- envelope correlation around volume steps read inconsistent input-tap energy across runs (sometimes silent), and reported 0-2.4 ms delays that contradict the worklet's own 37.5-38 ms report;
- root causes are analyser window timing nondeterminism relative to the dip transient in headless automation, and inconsistent element-volume/MediaElementSource interaction in Firefox.

**Conclusion: no end-to-end AV offset number was measured.** The trustworthy figure remains the processor-reported 37.5-38 ms DSP latency (low-latency profile), which excludes context/device output latency and any limiter look-ahead, and needs a physical capture to confirm. Do not treat the harness's residual JSON as a measurement; it is kept only as the record of the attempt. Physical-output measurement requires a visible browser and audible output (screen + system-audio loopback capture) and should be run deliberately, not autonomously.

## Still unverified / limitations before downstream integration

1. **Human listening:** real backing tracks at +/-1..3 and both extremes, chords, bass/transients, transition clicks, clipping/limiter behavior and bypass/processed loudness matching.
2. **Physical-output AV sync:** known audiovisual fixture, baseline versus processed capture and a ten-minute drift check on the target output route. The proposed 80 ms extra-lag / 20 ms drift targets have not been passed. Bluetooth/device delay remains separate.
3. **Real served ads:** the automated ad check toggles CSS classes only, not a real pre-roll/mid-roll with source replacement.
4. **Broader lifecycle matrix:** actual element A -> B -> A, extension reload/update on a captured element, bfcache and unavailable/blocked-source conflicts are not fully exercised on real YouTube. Some invariants have fake-graph tests only.
5. **Natural song tail:** the existing player can report end 0.75 s before duration and pauses at that point. This POC resets/bypasses at retirement; preserving the DSP tail without delaying explicit Skip needs a production-boundary test before shipping. No end-detection rewrite was made.
6. **UI/state is diagnostic only:** no remote per-entry pitch settings, authoritative client convergence, capability acknowledgement, or phone controls exist yet. Those are deliberately Phase 2+.
7. **Peak/loudness behavior:** the active path has experimental peak protection; gain matching and hot-track behavior are not accepted. Do not evaluate quality solely from volume differences.

## User listening/lyric-sync acceptance (2026-12-18)

**Update after Phase 2 E2E:** the user ran the real feature end-to-end (phone controls driving the live tab) and reports pitch shifting works but sounds **slightly warbly** at the default low-latency profile (30 ms blocks / 7.5 ms interval / split). This matches the known latency/quality trade-off: tiny FFT blocks shimmer. Candidate fix (not yet applied): raise blockMs to 60–120 ms for quality; 60/15/split measured ~75 ms worklet delay in simulation, 120/30/split measured ~150 ms — both need real-Firefox runs and a listening check before becoming the default. Warble acceptance is the user's call; no default change made yet.


The user ran the interactive prototype on a real YouTube tab via the packaged debug controls and accepted both sound quality and lyric synchronization at the default low-latency profile ("it seems okay"). This is a real human acceptance of the shipped code path, distinct from the automated smoke tests: same vendored processor, same MAIN-world engine, real audible output.

Scope of that acceptance: informal, short-duration, one user, one device, the default profile. It does not cover the 150 ms quality profile, long-run drift, real pre/mid-roll ads, Bluetooth output, or party-scale session dynamics. Those remain open below.

## Next gate

The listening/sync acceptance plus the automated matrix clear the Phase 1 bar for proceeding. Phase 2 (authoritative per-entry server state, `setPitch` command through the existing protocol, phone controls) may start. Physical-output AV measurement and long-run/real-ad lifecycle checks should still be completed before a real party relies on this feature. Keep the feature off for normal parties until Phase 2 lands the real remote controls and the remaining lifecycle checks pass. If quality and sync cannot both meet the requirement at party scale, record the failure and revisit the audio configuration rather than expanding server/UI work further.
