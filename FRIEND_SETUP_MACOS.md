# Mansion Karaoke: Mac setup

For macOS 13 or newer. Set it up before party day; guests need only a phone on the same Wi-Fi.

## Install

1. Download the ZIP for your Mac from the [latest release](https://github.com/jandor-hermes/mansion-karaoke/releases/latest): **macOS-arm64** for an Apple chip (M1 or newer), **macOS-x64** for Intel. **Apple menu → About This Mac** shows which you have.
2. Double-click the ZIP and drag **Mansion Karaoke** into **Applications**. If an older version is there, quit it and move it to the Trash first.
3. Open it. macOS will block it, because it is not notarized by Apple. Dismiss the warning, go to **System Settings → Privacy & Security**, scroll down, and choose **Open Anyway**. Only do this for a copy from the link above. Each new version needs it once.
4. If macOS asks about **incoming connections** or **devices on your local network**, choose **Allow**. This lets guests' phones connect.

The first launch downloads a private copy of Firefox (about 170 MB); your own browser is not changed. Accept Firefox's terms when they appear. When you see the QR code, you are ready.

Mansion Karaoke has no Dock icon of its own. If you lose the karaoke window, click the Firefox icon in the Dock.

## Party

- Put the karaoke window on the TV and make it fullscreen.
- Guests scan the QR code to add songs. Press **Skip** if a video will not play.
- Keep the Mac plugged in, with its lid open. The app stops it sleeping while the karaoke window is showing, so do not minimize or cover it.
- **Closing the karaoke window ends the party and clears the queue.**

Use only Wi-Fi you trust: anyone with the QR code can control the party.

## If something goes wrong

- **A phone cannot connect:** check that it is on the same Wi-Fi, not a guest network, and turn off any VPN on the Mac. Then allow Mansion Karaoke in **System Settings → Privacy & Security → Local Network** and **System Settings → Network → Firewall → Options**. Leave the firewall on.
- **YouTube refuses to play anything:** open **Add-ons and themes** in the karaoke window's menu and turn off uBlock Origin.
- **Anything else:** close the app and open it again. If that fails, choose **Go → Go to Folder…** in Finder, paste `~/Library/Application Support/Mansion Karaoke Host`, and send `host.log` to the person who gave you the app.

To remove the app, close it, then delete it from Applications along with the `Mansion Karaoke Host` folder above.
