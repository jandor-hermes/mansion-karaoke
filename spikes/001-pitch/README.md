# 001 — Firefox pitch transposition proof of concept

This is **Phase 1 only**, not the completed remote-key feature. Server, queue data model, phone UI and playback protocol are deliberately unchanged until the runtime/quality/sync gate passes. See `../../PITCH-TRANSPOSITION-PLAN.md`.

## Run the interactive prototype

From the repository root:

```sh
bun run firefox:check
bun run firefox:build
bun run firefox:verify
bun run firefox:test
```

1. In Firefox, open `about:debugging` -> This Firefox -> Load Temporary Add-on, choosing `players/firefox-extension/dist/manifest.json`. If already loaded, reload that development extension. Do not replace a party's live extension while it is playing.
2. Open the managed YouTube watch page (or a separate test watch page). No companion server is required for this local experiment.
3. Click the Mansion Karaoke extension button, then **Pitch experiment** in its existing Experimental section. Opening diagnostics does not enable audio capture.
4. Select the intended YouTube tab and click **Enable Pitch**. It is disabled by default and starts at zero.
5. Play the video using its page controls. Try integer semitones from -6 to +6, then **Reset (0)**. First activation may require a real click/key in the YouTube page; the phone/debug page is not a gesture in that document.
6. **Disable** must restore bypass. Skip, queue-entry load, completion or navigation revokes this experiment; explicitly re-enable on the next intended song. Settings are not saved by video ID or singer.

This prototype has no production phone controls. Use a spare test session; do not infer quality or lyric synchronization from an `applied` status alone.

Debug selectors: `#tab-select`, `#enable-btn`, `#disable-btn`, `#semitones`, `#apply-btn`, `#reset-btn`, `#refresh-btn`, `#pitch-status` (JSON), `#debug-status`, `#pitch-state`.

## Reproduce processor measurements

```sh
node spikes/001-pitch/measure-processor.mjs
```

The harness evaluates the **actual vendored Signalsmith 1.3.2 worklet/glue/WASM** in a minimal Node worklet simulator, uses stereo 128-frame quanta at 48 kHz and synthetic fixtures, and writes `processor-results.json`. It tests its spectral estimator against known tones before characterizing the processor. The data is characterization, not a quality or browser-reliability pass. Check measured pitch error rather than only a success exit code.

No audio is fabricated as execution evidence. Synthetic signals are explicitly test inputs. Worklet-reported latency and synthetic envelope arrival are not physical output AV latency.

## Reproduce packaged Firefox smoke test

Use Python with `selenium` installed and geckodriver available (tested with Selenium 4.36.0 and geckodriver 0.37.1). Keep an optional test virtualenv in your scratch directory, not in the repository. On this host the tools are under `~/.hermes/cache/scratch/pitch-firefox-venv` and `pitch-geckodriver`.

```sh
python spikes/001-pitch/firefox-runtime.py --geckodriver /path/to/geckodriver
python spikes/001-pitch/firefox-runtime.py --geckodriver /path/to/geckodriver \
  --preset lowlatency --output spikes/001-pitch/firefox-lowlatency-results.json
```

The script launches a **separate, disposable headless Firefox profile**, installs a temporary XPI, and streams the official Big Buck Bunny YouTube upload (`aqz-KE-bpKQ`) as a playback fixture. It does not use the user's Firefox profile or credentials. Physical output is muted in that test profile. Firefox's explicit geckodriver system-access mode is used only to open the installed extension diagnostics page in this disposable browser.

The temporary test XPI adds an external MAIN-world probe that taps source/processor amplitude. In the quality experiment it overrides the private engine configuration before first capture (120 ms blocks/30 ms interval/split computation). The low-latency experiment leaves the actual prototype default intact (30 ms blocks/7.5 ms interval/split computation). **That probe/config override is not shipped** in the normal extension. These runs exercise the same bundled processor/engine/bridge, not an inline script replacement. The harness tests all semitone steps, reset/bypass, video-clock continuity and speed, non-silent processed output, pause/resume and seeking. Ad-class simulations are labeled synthetic and do not establish real advertisement handling. It saves a structured JSON result and driver log, including failures. The low-latency default is experimental, not an accepted production setting.

Direct `new AudioContext()` from Selenium's evaluation sandbox can stall in Firefox even when a genuine page-world context runs. The test invokes the actual page play controls and uses an external MAIN-world probe; readyState or a resolved play promise alone is not proof of media progress.

## Acceptance and evidence

See `RESULTS.md` for the current verdict and exact completed checks. Do not mark the spike validated until:

- processing and ordinary playback are reliable in real Firefox/YouTube;
- representative music sounds acceptable at typical shifts and both extremes;
- additional AV delay and long-run drift meet the agreed acceptance criteria on the target output route;
- ads, seeking, pause/resume, source replacement, queue changes and reloads do not leak old audio/pitch or break playback.

Human listening/lyric-sync approval and physical-output AV measurement remain separate from unit tests, simulated DSP, muted headless checks and a reported latency number. Bluetooth latency must be reported separately. If latency and quality cannot both meet the requirement, stop downstream integration rather than silently changing the product contract.
