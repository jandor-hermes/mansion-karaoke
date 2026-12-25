// Linux package: one folder in a .tar.gz, runnable in place, with optional per-user menu entry scripts.
import { chmodSync, copyFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const EXECUTABLE = 'mansion-karaoke';

// In both scripts, avoid ${...}: JavaScript would substitute it.
const SHARED = String.raw`#!/bin/sh
set -eu

if [ -n "$(printenv SUDO_USER || true)" ]; then
    echo "Please run this without sudo; it only changes your own app menu." >&2
    exit 1
fi

data_home=$(printenv XDG_DATA_HOME || true)
case "$data_home" in
    /*) ;;
    *) data_home="$HOME/.local/share" ;;
esac
entry="$data_home/applications/mansion-karaoke.desktop"

refresh_menu() {
    if command -v update-desktop-database >/dev/null 2>&1; then
        update-desktop-database "$data_home/applications" >/dev/null 2>&1 || true
    fi
}
`;

const INSTALL = SHARED + String.raw`
here=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)
newline='
'
case "$here" in
    *"$newline"* | *=* | *%*)
        echo "Menu entries cannot point into a folder whose path contains '=', '%' or a line break. Rename it and try again." >&2
        exit 1
        ;;
esac

# Desktop Entry spec: quote the program, escape \ " $ and backquote with a backslash,
# then double every backslash (string escaping). % is refused above because GLib
# looks for the program before undoing the spec's %% escape, and hides the entry.
program=$(printf '%s' "$here/mansion-karaoke" | sed -e 's/[\"\`$]/\\&/g' -e 's/\\/\\\\/g')
icon=$(printf '%s' "$here/mansion-karaoke.png" | sed -e 's/\\/\\\\/g')

mkdir -p "$data_home/applications"
cat > "$entry" <<END
[Desktop Entry]
Type=Application
Version=1.0
Name=Mansion Karaoke
Comment=Host a karaoke party on this computer
Exec="$program"
Icon=$icon
Terminal=false
Categories=AudioVideo;Audio;
END
refresh_menu
echo "Mansion Karaoke is now in your app menu."
echo "Keep this folder where it is; if you move it, run install.sh again."
`;

const UNINSTALL = SHARED + String.raw`
if [ -e "$entry" ]; then
    rm -f -- "$entry"
    refresh_menu
    echo "Removed Mansion Karaoke from your app menu."
else
    echo "Mansion Karaoke was not in your app menu."
fi

state="$data_home/mansion-karaoke"
if [ -d "$state" ]; then
    echo "Nothing else was deleted. Its private Firefox and settings are still in:"
    echo "    $state"
    echo "To remove everything, quit Mansion Karaoke, then delete that folder and this one."
fi
`;

export async function assemble(context) {
  const name = `Mansion-Karaoke-${context.version}-Linux-${context.arch}`;
  const folder = join(context.outputDir, name);
  const archive = join(context.outputDir, `${name}.tar.gz`);
  rmSync(folder, { recursive: true, force: true });
  mkdirSync(folder, { recursive: true });

  await context.compile(join(folder, EXECUTABLE));
  chmodSync(join(folder, EXECUTABLE), 0o755);
  await context.copyExtension(folder);

  const files = {
    'packaging/macos/AppIcon.iconset/icon_256x256.png': 'mansion-karaoke.png',
    LICENSE: 'LICENSE',
    'NOTICE.md': 'NOTICE.md',
    'FRIEND_SETUP_LINUX.md': 'FRIEND_SETUP_LINUX.md',
  };
  for (const [source, target] of Object.entries(files)) {
    copyFileSync(join(context.root, source), join(folder, target));
    chmodSync(join(folder, target), 0o644);
  }
  for (const [script, text] of [['install.sh', INSTALL], ['uninstall.sh', UNINSTALL]]) {
    writeFileSync(join(folder, script), text);
    chmodSync(join(folder, script), 0o755);
  }

  await context.run('tar', ['-czf', archive, '--numeric-owner', '-C', context.outputDir, name]);
  rmSync(folder, { recursive: true, force: true });
  return archive;
}
