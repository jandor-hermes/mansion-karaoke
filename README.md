# Mansion Karaoke

A local-network karaoke host for house parties. A controller runs on one computer and drives a dedicated Firefox/YouTube player; guests search, queue songs, and control playback from their phones on the same Wi-Fi.

## Current status

There are three ways to run Mansion Karaoke:

- **Mac app (private beta)** — a self-contained macOS app that hosts a party without a developer checkout. It requires macOS 13.0 or newer (the app build target).
- **All-in-one app for Linux, Windows and macOS (in testing, not yet published)** — one download with nothing to set up. On first launch it fetches its own copy of Firefox and the uBlock Origin ad blocker from Mozilla, loads the player and connects it. Your normal Firefox is never touched. See the [Linux](FRIEND_SETUP_LINUX.md), [Windows](FRIEND_SETUP_WINDOWS.md) and [Mac](FRIEND_SETUP_MACOS.md) guides.
- **Run from source (macOS or Linux)** — the developer workflow below builds and runs the controller and Firefox player from a clone. This is the path for contributors and for those running on Linux today.

## Quick start (Mac app)

Host requirements:

- macOS
- Firefox
- An internet connection (YouTube search and playback are online services)

1. Download the Apple Silicon or Intel ZIP from [GitHub Releases](https://github.com/jandor-hermes/mansion-karaoke/releases).
2. Move **Mansion Karaoke.app** to Applications.
3. Follow [Friend Setup](FRIEND_SETUP.md) for the one-time Gatekeeper override and Firefox steps. The app exposes the temporary extension manifest at `Desktop/Mansion Karaoke Extension/manifest.json` when possible, with a Copy Manifest Path fallback.

The TV/player page displays a QR code. Guest phones on the same Wi-Fi scan it to join.

## Build the all-in-one app

```sh
bun run host:build --target linux-x64   # or linux-arm64, windows-x64, macos-arm64, macos-x64
bun run host:smoke --target linux-x64   # starts the packaged app hidden and waits for the player to connect
```

Archives land in `dist/host/<target>/`. Mac builds need a Mac. Windows builds made elsewhere work without an icon or version details. The **Host app** GitHub Actions workflow builds and starts every target on its own system.

## Develop from source (macOS or Linux)

The source workflow is a single shell script that runs unmodified in Bash on both macOS and Linux. It builds both components and starts a controller for local testing.

Prerequisites:

- **Bun** exactly **1.3.13** — install from <https://bun.sh>. The launcher looks for it in `~/.bun/bin` and rejects other versions.
- **Node.js** 22.2 or newer (builds and launcher tests run with plain `node`, and packaging the all-in-one app needs a recent version).
- **openssl** — used to generate the random party token on first run.
- **Firefox** — required to load the player extension and actually play songs.

`.tool-versions` pins tested Bun and Node.js versions. If you use [asdf](https://asdf-vm.com) with its `bun` and `nodejs` plugins, `asdf install` sets up both.

Clone and run:

```sh
git clone https://github.com/jandor-hermes/mansion-karaoke.git
cd mansion-karaoke
./scripts/karaoke-dev.sh run
```

`run` installs the locked dependencies (`bun install --no-save`), builds both the Firefox extension and the control plane, prints the controller URL and party token, then starts the controller on port `3010`.

To play a song you must load the player extension once:

1. Open `about:debugging` in Firefox → **This Firefox** → **Load Temporary Add-on…**, and select `players/firefox-extension/dist/manifest.json`.
2. Open the **Mansion Karaoke Firefox Player** toolbar button, enter the controller URL and party token printed by the launcher, then **Save & start**.
3. Put Firefox on the TV; guests on the same Wi-Fi scan the on-screen QR (or open the printed LAN URL) to search and queue songs.

The flow is intentionally Unix: `karaoke-dev.sh` is Bash and runs unchanged on macOS and Linux. Windows is not a supported source-workflow target; the Windows build is the packaged [all-in-one app](#build-the-all-in-one-app), not a development environment.

## Developer commands

```sh
# Install dependencies and build both components
./scripts/karaoke-dev.sh prepare

# Start an already-built controller
./scripts/karaoke-dev.sh start

# Prepare and start
./scripts/karaoke-dev.sh run

# Launcher tests
bun run karaoke:dev:test

# Build and test the self-contained Mac app
bun run macos:build
bun run macos:test

# Test the all-in-one app's packaging
bun run host:test

# Firefox checks
bun run firefox:test
bun run firefox:check
bun run firefox:verify

# Controller tests
bun --cwd apps/control-plane test
```

The `bun`-prefixed commands expect Bun on your `PATH` (the launcher script adds `~/.bun/bin` for you, but a plain `bun run` does not).

## How it works

Mansion Karaoke keeps playback and party coordination separate:

- **Local control plane** — owns the queue and room state, serves the guest phone UI, searches YouTube, accepts controls, and advances the queue.
- **Firefox player extension** — controls one normal YouTube watch tab and reports observed playback events to the controller.
- **Guest phones** — use the controller's local web page; no app or account is required.

The controller binds to the local network during a session. Anyone with the displayed QR code or party token can control playback, so use it only on a trusted network.

## Current limitations

All versions:

- Queue state is in memory and is cleared when the controller stops.
- YouTube may show ads or videos that are unavailable, restricted, or removed. Use **Skip** to recover to the next queue item; retrying may require searching for another upload.
- Firefox is the only supported player browser.
- YouTube page changes may require compatibility maintenance.
- App updates are manual downloads.
- The packaged apps are developer previews. The Mac apps are ad-hoc signed and not notarized, so macOS needs a Gatekeeper override. The Windows app is unsigned, so SmartScreen may warn about it.

Mac app (private beta) and source workflow only; the all-in-one app handles these itself:

- Firefox must be installed separately, from the [official Firefox download page](https://www.mozilla.org/firefox/new/).
- The temporary Firefox extension must be loaded again after Firefox restarts.
- The temporary extension must also be reloaded after an update, because the generated extension files change.

## Project layout

```text
apps/control-plane/                 local controller and guest web UI
players/firefox-extension/          Firefox playback provider
packages/playback-protocol/         shared command and event schemas
scripts/karaoke-dev.sh              developer setup and launcher (macOS + Linux)
packaging/macos/                    native launcher and app bundle builder
apps/control-plane/src/host/        all-in-one app: private Firefox, setup and shutdown
packaging/host/                     all-in-one app packages for each system
FRIEND_SETUP.md                     host guide for the Mac app (private beta)
FRIEND_SETUP_LINUX.md               host guide for the all-in-one app on Linux
FRIEND_SETUP_MACOS.md               host guide for the all-in-one app on macOS
FRIEND_SETUP_WINDOWS.md             host guide for the all-in-one app on Windows
NOTICE.md                           upstream attribution and license notice
```

## Origin and license

Mansion Karaoke began as a derivative of [vkara](https://github.com/lehuygiang28/vkara) by Lê Huy Giang and retains its MIT license and copyright notice. The local control-plane architecture, Firefox playback provider, guest party workflow, and developer distribution flow have since diverged substantially. See [NOTICE.md](NOTICE.md) for attribution details.

This project does not download or re-stream YouTube media and is not affiliated with or endorsed by YouTube. Users are responsible for complying with YouTube's terms and applicable copyright law.