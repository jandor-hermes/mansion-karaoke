# Mansion Karaoke: Mac setup

You need macOS 13 or newer and an internet connection. You need nothing else installed. Guests need only a phone on the same Wi-Fi.

## 1. Download and check

Choose **Apple menu → About This Mac**, then download the matching file from the link you were given:

- **Chip: Apple M1 or newer:** `Mansion-Karaoke-<version>-macOS-arm64.zip`
- **Processor: Intel:** `Mansion-Karaoke-<version>-macOS-x64.zip`

Download the `.zip.sha256` file next to it too. To check the download, open **Terminal** and run this, with the real file name:

```sh
cd ~/Downloads && shasum -a 256 -c Mansion-Karaoke-<version>-macOS-arm64.zip.sha256
```

It must end in `OK`. If it does not, delete both files and tell the person who sent you the link. (If it says the ZIP does not exist, your browser already unpacked it; download it again with another browser to check it.)

Double-click the ZIP and drag **Mansion Karaoke** into **Applications**.

**If you used the older Mac app** (the one where you loaded the Firefox extension yourself): quit it and drag it from **Applications** to the Trash first, because both are named **Mansion Karaoke**. You no longer load anything into your own Firefox. The new app makes its own party token. You can also delete what the old one left behind: the **Mansion Karaoke Extension** folder on your Desktop, and `~/Library/Application Support/Mansion Karaoke` (not the folder ending in `Host`, which belongs to the new app).

## 2. Open it the first time

The app is not notarized by Apple, so macOS blocks the first launch. If the check above printed `OK`:

1. Open **Mansion Karaoke**, then dismiss the warning. Do not move the app to the Bin.
2. Open **System Settings → Privacy & Security** and scroll down to the message about Mansion Karaoke.
3. Choose **Open Anyway**, then confirm. macOS may ask for your password.

You need to do this once per version.

## 3. Allow your home network

If macOS asks whether Mansion Karaoke may **accept incoming network connections** or **find devices on your local network**, choose **Allow**. This is how guests' phones reach the app.

If you chose the wrong answer, look in **System Settings → Network → Firewall → Options** and **System Settings → Privacy & Security → Local Network**. Leave the firewall on.

## 4. First launch

A page in your browser shows progress while the app downloads its own copy of Firefox from Mozilla (about 170 MB, first launch only). Your usual browser and its settings are not changed. It also adds the uBlock Origin ad blocker to that private copy only. If YouTube refuses to play videos because of it, open **Add-ons and themes** in the karaoke window's menu and turn it off.

The karaoke window then opens. If you do not see it, click the Firefox icon in the Dock. Firefox shows Mozilla's terms once; read and accept them to continue. When the QR code appears, guests can scan it to join and add songs.

Mansion Karaoke itself has no Dock icon or menu. The Firefox window is the app.

## During the party

Keep the Mac plugged in with its lid open. To stop it sleeping, open **Terminal**, run `caffeinate -di`, and leave that window open until the party ends.

## Ending the party

Close the karaoke window, or choose **Firefox → Quit Firefox** while it is in front. Either one ends the party and clears the queue. Wait about 15 seconds before opening the app again.

## If something goes wrong

- **A phone cannot open the page:** check that it is on the same Wi-Fi (not a guest network) and repeat step 3.
- **Anything else:** in Finder choose **Go → Go to Folder…**, paste `~/Library/Application Support/Mansion Karaoke Host`, and send `host.log` to the person who gave you the app.

## Removing the app

End the party, then delete **Mansion Karaoke** from Applications and the `Mansion Karaoke Host` folder above.
