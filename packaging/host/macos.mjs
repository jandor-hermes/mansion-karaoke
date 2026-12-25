// macOS package: an ad-hoc signed Mansion Karaoke.app in a .zip. Signing needs a Mac.
import { chmodSync, copyFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const APP = 'Mansion Karaoke';

export function infoPlist(version) {
  const number = /^\d+\.\d+\.\d+/.exec(version)?.[0];
  if (!number) throw new Error(`Cannot make a macOS bundle version from "${version}"`);
  // LSUIElement: the executable never talks to AppKit, so a Dock icon would bounce and
  // then read "not responding". Firefox is its own app and keeps its own Dock icon.
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key>
  <string>en</string>
  <key>CFBundleDisplayName</key>
  <string>${APP}</string>
  <key>CFBundleExecutable</key>
  <string>${APP}</string>
  <key>CFBundleIconFile</key>
  <string>AppIcon</string>
  <key>CFBundleIdentifier</key>
  <string>com.mansionkaraoke.host.app</string>
  <key>CFBundleInfoDictionaryVersion</key>
  <string>6.0</string>
  <key>CFBundleName</key>
  <string>${APP}</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>CFBundleShortVersionString</key>
  <string>${number}</string>
  <key>CFBundleVersion</key>
  <string>${number}</string>
  <key>LSApplicationCategoryType</key>
  <string>public.app-category.entertainment</string>
  <key>LSMinimumSystemVersion</key>
  <string>13.0</string>
  <key>LSUIElement</key>
  <true/>
  <key>NSHighResolutionCapable</key>
  <true/>
  <key>NSLocalNetworkUsageDescription</key>
  <string>Mansion Karaoke serves the guest queue to phones on your local Wi-Fi.</string>
</dict>
</plist>
`;
}

/** Tests on other systems pass `hostPlatform: 'darwin'` together with a fake `run`. */
export async function assemble(context) {
  if ((context.hostPlatform ?? process.platform) !== 'darwin') {
    throw new Error('The macOS app must be built on a Mac: it needs codesign and ditto, and Apple Silicon Macs refuse to run unsigned programs.');
  }
  const app = join(context.outputDir, `${APP}.app`);
  const contents = join(app, 'Contents');
  const resources = join(contents, 'Resources');
  const executable = join(contents, 'MacOS', APP);
  const archive = join(context.outputDir, `Mansion-Karaoke-${context.version}-macOS-${context.arch}.zip`);
  rmSync(app, { recursive: true, force: true });
  rmSync(archive, { force: true });
  mkdirSync(join(contents, 'MacOS'), { recursive: true });
  mkdirSync(resources);

  writeFileSync(join(contents, 'Info.plist'), infoPlist(context.version));
  await context.compile(executable);
  chmodSync(executable, 0o755);
  await context.copyExtension(resources);
  copyFileSync(join(context.root, 'packaging/macos/AppIcon.icns'), join(resources, 'AppIcon.icns'));
  // Loose files directly in Contents would break the signature, so these go in Resources too.
  for (const file of ['LICENSE', 'NOTICE.md']) copyFileSync(join(context.root, file), join(resources, file));

  // The executable is the bundle's only program, so signing the bundle signs everything; --deep has
  // nothing to add. --force replaces Bun's own signature, whose last page hash is wrong in 1.3.13
  // (oven-sh/bun#39837). Bun's JIT entitlements only matter with the hardened runtime, which
  // ad-hoc signing leaves off; notarizing later needs `--options runtime` plus those entitlements.
  await context.run('codesign', ['--force', '--sign', '-', app]);
  await context.run('codesign', ['--verify', '--strict', '--verbose=2', app]);
  await context.run('ditto', ['-c', '-k', '--sequesterRsrc', '--keepParent', app, archive]);
  return archive;
}
