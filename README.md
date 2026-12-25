# Mansion Karaoke

A local-network karaoke host for house parties. A controller runs on one computer and drives a dedicated Firefox/YouTube player; guests search, queue songs, and control playback from their phones on the same Wi-Fi.

## Current status

There are two ways to run Mansion Karaoke:

- **All-in-one app for Linux, Windows and macOS** — one download with nothing to set up. On first launch it fetches its own copy of Firefox and the uBlock Origin ad blocker from Mozilla, loads the player and connects it. Your normal Firefox is never touched.
- **Run from source (macOS or Linux)** — the [developer workflow](#develop-from-source-macos-or-linux) builds and runs the controller and Firefox player from a clone. This is the path for contributors.

The all-in-one app has not been widely tested, and no published release includes it yet; it will arrive with the next tagged release. Releases up to v0.1.5 contain only the older Mac app, which has been retired.

## Quick start

Once a release includes the app, download it from [GitHub Releases](https://github.com/jandor-hermes/mansion-karaoke/releases) and follow the guide for the host computer:

- [Linux](FRIEND_SETUP_LINUX.md) (x64 or ARM64)
- [Windows](FRIEND_SETUP_WINDOWS.md) 10 or 11 (x64)
- [Mac](FRIEND_SETUP_MACOS.md), macOS 13 or newer (Apple Silicon or Intel)

To check a download, get the `.sha256` file next to it and run `sha256sum -c <file>.sha256` (`shasum -a 256 -c` on a Mac), or compare it with `Get-FileHash` in PowerShell.

The host needs an internet connection. The TV/player page displays a QR code; guest phones on the same Wi-Fi scan it to join.

## Build the all-in-one app

```sh
bun run host:build --target linux-x64   # or linux-arm64, windows-x64, macos-arm64, macos-x64
bun run host:smoke --target linux-x64   # starts the packaged app hidden and waits for the player to connect
```

Archives land in `dist/host/<target>/`. Mac builds need a Mac. Windows builds made elsewhere work without an icon or version details. The **Host app** GitHub Actions workflow builds and starts every target on its own system. Pushing a `v*` tag that matches the version in `package.json` also publishes the archives as a GitHub Release.

### Release a new version

Run the **Release** workflow from the Actions tab on `main`, or from a terminal:

```sh
gh workflow run release.yml -f bump=patch   # or minor, major
```

It raises the version in `package.json` and the Firefox extension's `manifest.json`, commits that to `main`, tags it, and starts the **Host app** workflow on the tag. The release appears once every platform has built and passed. If a build fails because of a temporary problem, rerun its failed jobs; running **Release** again would skip to the next version.

## Develop from source (macOS or Linux)

The source workflow is a single shell script that runs unmodified in Bash on both macOS and Linux. It builds the Firefox extension and starts a controller from source for local testing.

Prerequisites:

- **Bun** exactly **1.3.13** — install from <https://bun.sh>. The launcher looks for it in `~/.bun/bin` and rejects other versions.
- **Node.js** 24 or newer (builds and launcher tests run with plain `node`).
- **openssl** — used to generate the random party token on first run.
- **Firefox** — required to load the player extension and actually play songs.

`.tool-versions` pins tested Bun and Node.js versions. If you use [asdf](https://asdf-vm.com) with its `bun` and `nodejs` plugins, `asdf install` sets up both.

Clone and run:

```sh
git clone https://github.com/jandor-hermes/mansion-karaoke.git
cd mansion-karaoke
./scripts/karaoke-dev.sh run
```

`run` installs the locked dependencies (`bun install --no-save`), builds the Firefox extension, prints the controller URL and party token, then starts the controller on port `3010`.

To play a song you must load the player extension once:

1. Open `about:debugging` in Firefox → **This Firefox** → **Load Temporary Add-on…**, and select `players/firefox-extension/dist/manifest.json`.
2. Open the **Mansion Karaoke Firefox Player** toolbar button, enter the controller URL and party token printed by the launcher, then **Save & start**.
3. Put Firefox on the TV; guests on the same Wi-Fi scan the on-screen QR (or open the printed LAN URL) to search and queue songs.

The flow is intentionally Unix: `karaoke-dev.sh` is Bash and runs unchanged on macOS and Linux. Windows is not a supported source-workflow target; use the packaged [all-in-one app](#quick-start) there.

## Developer commands

```sh
# Install dependencies and build the Firefox extension
./scripts/karaoke-dev.sh prepare

# Start the controller (after prepare)
./scripts/karaoke-dev.sh start

# Prepare and start
./scripts/karaoke-dev.sh run

# Launcher tests
bun run karaoke:dev:test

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
- The packaged app is a developer preview. The Mac build is ad-hoc signed, not Developer ID signed, and not notarized, so macOS needs a Gatekeeper override. The Windows build is unsigned, so SmartScreen may warn about it.

Source workflow only; the all-in-one app handles these itself:

- Firefox must be installed separately, from the [official Firefox download page](https://www.mozilla.org/firefox/new/).
- The temporary Firefox extension must be loaded again after Firefox restarts.
- The temporary extension must also be reloaded after an update, because the generated extension files change.

## Project layout

```text
apps/control-plane/                 local controller and guest web UI
players/firefox-extension/          Firefox playback provider
packages/playback-protocol/         shared command and event schemas
scripts/karaoke-dev.sh              developer setup and launcher (macOS + Linux)
apps/control-plane/src/host/        all-in-one app: private Firefox, setup and shutdown
packaging/host/                     all-in-one app packages for each system
FRIEND_SETUP_LINUX.md               host guide for the all-in-one app on Linux
FRIEND_SETUP_MACOS.md               host guide for the all-in-one app on macOS
FRIEND_SETUP_WINDOWS.md             host guide for the all-in-one app on Windows
NOTICE.md                           upstream attribution and license notice
```

## Origin and license

Mansion Karaoke began as a derivative of [vkara](https://github.com/lehuygiang28/vkara) by Lê Huy Giang and retains its MIT license and copyright notice. The local control-plane architecture, Firefox playback provider, guest party workflow, and developer distribution flow have since diverged substantially. See [NOTICE.md](NOTICE.md) for attribution details.

This project does not download or re-stream YouTube media and is not affiliated with or endorsed by YouTube. Users are responsible for complying with YouTube's terms and applicable copyright law.