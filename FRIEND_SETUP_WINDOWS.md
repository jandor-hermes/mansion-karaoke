# Mansion Karaoke: Windows setup

For 64-bit Intel or AMD computers with Windows 10 or 11. You need nothing else installed. Guests need only a phone on the same Wi-Fi.

## 1. Download and check

From the project's [GitHub Releases](https://github.com/jandor-hermes/mansion-karaoke/releases) page, download `Mansion-Karaoke-<version>-Windows-x64.zip` and the `.zip.sha256` file next to it. Then open **PowerShell** and run this, with the real version number:

```powershell
cd "$HOME\Downloads"
$zip = "Mansion-Karaoke-<version>-Windows-x64.zip"
(Get-FileHash $zip).Hash -eq (-split (Get-Content "$zip.sha256"))[0]
```

It must print `True`. If it does not, delete both files and tell the person who sent you the link.

## 2. Extract

Right-click the ZIP, choose **Extract All…**, and pick a normal folder such as `Documents`. Do not run the app from inside the ZIP, and keep the files in the extracted `Mansion Karaoke` folder together.

## 3. Open the app

Open `Mansion Karaoke.exe`. The app is not signed, so Windows may show **Windows protected your PC**. If the check in step 1 printed `True`, choose **More info**, make sure the app is `Mansion Karaoke.exe`, then choose **Run anyway**.

If your antivirus blocks the app, leave your protection switched on and tell the person who sent you the link.

## 4. Allow your home network

When Windows Firewall asks about network access, allow **Private networks** only and leave **Public networks** unticked. This is how guests' phones reach the app. Windows may ask for an administrator's password.

Leave the firewall on. If you chose the wrong answer, search the Start menu for **Allow an app through Windows Firewall** and tick **Private** for Mansion Karaoke. Your Wi-Fi must also be set to **Private network** in **Settings → Network & internet**.

## 5. First launch

A page in your browser shows progress while the app downloads its own copy of Firefox from Mozilla (about 95 MB, first launch only). Your usual browser, its settings and your shortcuts are not changed. It also adds the uBlock Origin ad blocker to that private copy only. If YouTube refuses to play videos because of it, open **Add-ons and themes** in the karaoke window's menu and turn it off.

The karaoke window then opens. Firefox shows Mozilla's terms once; read and accept them to continue. When the QR code appears, guests can scan it to join and add songs.

## During the party

Keep the computer plugged in with its lid open. To stop it sleeping, search the Start menu for **Power & sleep settings** and set the plugged-in screen and sleep times to **Never**. Restore your usual settings afterward.

## Ending the party

Close the karaoke (Firefox) window. This ends the party and clears the queue.

## If something goes wrong

- **A phone cannot open the page:** check that it is on the same Wi-Fi (not a guest network) and repeat step 4. A VPN on the computer can make the QR code show the wrong address; disconnect it if you are allowed to, then reopen the app.
- **Anything else:** close the karaoke window and open the app again. If it keeps failing, paste `%LOCALAPPDATA%\Mansion Karaoke` into File Explorer's address bar and send `host.log` to the person who gave you the app.

## Removing the app

Close it, then delete the extracted folder and `%LOCALAPPDATA%\Mansion Karaoke` (paste that into File Explorer's address bar).
