# Mansion Karaoke: Linux setup

For any desktop Linux that can run Firefox. Set it up before party day; guests need only a phone on the same Wi-Fi.

## Install

1. Download the **Linux-x64.tar.gz** file (or **Linux-arm64** for a 64-bit ARM computer) from the [latest release](https://github.com/jandor-hermes/mansion-karaoke/releases/latest).
2. Extract it somewhere it can stay, such as your home folder.
3. Open **mansion-karaoke** in the extracted folder. If a double-click does nothing, open a terminal there and run `./mansion-karaoke`.

To add it to your app menu, run `./install.sh` in that folder, without `sudo`.

The first launch downloads a private copy of Firefox (about 95 MB); your own browser is not changed. Accept Firefox's terms when they appear. When you see the QR code, you are ready.

## Party

- Put the karaoke window on the TV and press **F11** for fullscreen.
- Guests scan the QR code to add songs. Press **Skip** if a video will not play.
- Keep the computer plugged in, with its lid open. The app stops it sleeping while the karaoke window is showing, so do not minimize or cover it.
- **Closing the karaoke window ends the party and clears the queue.**

Use only Wi-Fi you trust: anyone with the QR code can control the party.

## If something goes wrong

- **A phone cannot connect:** check that it is on the same Wi-Fi, not a guest network, and turn off any VPN on the computer. If you use a firewall, allow the port shown after the colon in the address the phone opens, normally 3010: `sudo ufw allow 3010/tcp` on Ubuntu or Mint, `sudo firewall-cmd --add-port=3010/tcp` on Fedora or openSUSE. Leave the firewall on.
- **YouTube refuses to play anything:** open **Add-ons and themes** in the karaoke window's menu and turn off uBlock Origin.
- **Anything else:** close the app and open it again. If that fails, send `~/.local/share/mansion-karaoke/host.log` to the person who gave you the app.

To remove the app, close it, run `./uninstall.sh`, then delete the extracted folder and `~/.local/share/mansion-karaoke`.
