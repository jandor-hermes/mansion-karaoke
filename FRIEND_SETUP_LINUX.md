# Mansion Karaoke: Linux Setup Guide

This is the simplest way to host Mansion Karaoke from a Linux computer. It is a private beta, not a finished consumer release. There is nothing else to install: the app brings its own private copy of Firefox and never touches the Firefox you normally use. Guests need only a phone on the same Wi-Fi.

You need an ordinary desktop Linux (one that can already run Firefox), internet access, and about 1 GB of free disk space.

## Download and open

1. Get the **specific version your host coordinator has rehearsed**, from [Mansion Karaoke releases](https://github.com/jandor-hermes/mansion-karaoke/releases) or a private handoff:
   - **Most PCs and laptops:** `Mansion-Karaoke-…-Linux-x64.tar.gz`
   - **64-bit ARM computers:** `Mansion-Karaoke-…-Linux-arm64.tar.gz`
2. Extract it (right-click → **Extract**) somewhere it can stay, such as your home folder.
3. Open the extracted folder and run **mansion-karaoke**. If a double-click does nothing, right-click inside the folder, choose **Open in Terminal**, and type `./mansion-karaoke`.

**Optional:** run `./install.sh` from a terminal in that folder to add Mansion Karaoke to your app menu. It does not need `sudo`. If you move the folder later, run it again.

## The first launch

1. The app downloads Firefox from Mozilla (about 95 MB). A page in your normal browser shows the progress. Later launches skip this. It also adds the uBlock Origin ad blocker to that private copy only. If YouTube refuses to play videos because of it, open **Add-ons and themes** in the karaoke window's menu and turn it off.
2. Firefox opens and shows Mozilla's terms once. Read and accept them.
3. The karaoke screen appears with a **join QR code**. You are ready.

Do this before party day, not while guests wait.

## Start the party

1. Put the Firefox window on the TV and make it fullscreen (**F11**).
2. Have guests join the same Wi-Fi and scan the QR code.
3. Guests enter a name, search for karaoke videos, and add them to the shared queue.

**Closing the Firefox window ends the party and clears the queue.**

Beforehand, rehearse a few songs with two real phones: test pause, Skip, one song running into the next, and sound from the TV. Keep the computer plugged in with its lid open, and turn off automatic suspend and screen blanking in your power settings.

YouTube may play ads, or a video may be unavailable. Press **Skip** to move on.

## Use trusted Wi-Fi only

Anyone with the QR code can control the party, and the connection is not encrypted. Use the app only on a home network you trust. Never expose it with router port forwarding or a public tunnel.

## Troubleshooting

### A phone cannot open the guest page

- Check that the phone and computer are on the same Wi-Fi, and not a guest network that isolates devices.
- A firewall may be blocking the app. It uses **TCP port 3010**, or another port if 3010 is taken; the address the phone tries to open shows the real one (the number after the colon). Allow that port, replacing 3010 if yours differs:

  ```sh
  # Ubuntu, Mint and others using ufw
  sudo ufw allow 3010/tcp

  # Fedora, openSUSE and others using firewalld (lasts until the next restart)
  sudo firewall-cmd --add-port=3010/tcp
  ```

  Do not turn the firewall off. To close the ufw port after the party, run `sudo ufw delete allow 3010/tcp`.
- A VPN on the computer can make the QR code show the wrong address. Disconnect it if you are allowed to, then reopen the app.

### The app says "xz" is missing

Install it, then open the app again: `sudo apt install xz-utils` on Ubuntu, Debian and Mint, or `sudo dnf install xz` on Fedora.

### The first download fails

Check the internet connection and free disk space, then open the app again.

### Something else goes wrong

Close everything and open the app again. If it keeps failing, send your host coordinator the log file: `~/.local/share/mansion-karaoke/host.log`.

## Update or remove

To update, close the app, extract the newer version, and run its `install.sh` if you use the app menu entry. You can then delete the old folder.

To remove it, run `./uninstall.sh`, then delete the app folder. The private Firefox and the app's settings stay in `~/.local/share/mansion-karaoke` until you delete that folder too.
