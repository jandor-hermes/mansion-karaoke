# Mansion Karaoke: Windows setup

For Windows 10 or 11 on a 64-bit Intel or AMD computer. Set it up before party day; guests need only a phone on the same Wi-Fi.

## Install

1. Download the **Windows-x64.zip** file from the [latest release](https://github.com/jandor-hermes/mansion-karaoke/releases/latest).
2. Right-click it, choose **Extract All…**, and open **Mansion Karaoke.exe** in the extracted folder.
3. If Windows says it **protected your PC**, choose **More info → Run anyway**. This appears because the app is not signed; only do it for a copy from the link above.
4. If Windows Firewall asks, allow **Private networks** only. This lets guests' phones connect.

The first launch downloads a private copy of Firefox (about 95 MB); your own browser is not changed. Accept Firefox's terms when they appear. When you see the QR code, you are ready.

## Party

- Put the karaoke window on the TV and press **F11** for fullscreen.
- Guests scan the QR code to add songs. Press **Skip** if a video will not play.
- Keep the computer plugged in, with its lid open. The app stops it sleeping while the karaoke window is showing, so do not minimize or cover it.
- **Closing the karaoke window ends the party and clears the queue.**

Use only Wi-Fi you trust: anyone with the QR code can control the party.

## If something goes wrong

- **A phone cannot connect:** check that it is on the same Wi-Fi, not a guest network, and turn off any VPN on the computer. In Windows Settings, your Wi-Fi must be set to **Private network**. Then search the Start menu for **Allow an app through Windows Firewall** and tick **Private** for Mansion Karaoke. Leave the firewall on.
- **YouTube refuses to play anything:** open **Add-ons and themes** in the karaoke window's menu and turn off uBlock Origin.
- **Anything else:** close the app and open it again. If that fails, send `host.log` from `%LOCALAPPDATA%\Mansion Karaoke` to the person who gave you the app. If your antivirus blocks the app, leave it on and tell them.

To remove the app, close it, then delete the extracted folder and `%LOCALAPPDATA%\Mansion Karaoke`.
