# The Windows app

Your whole Perch in a window of its own, plus features that only work on a PC. Each one switches on or off on the
**Features** page:

- **GIF picker.** Press **Alt+G** in any program to open your GIFs. Pick one, and its link is pasted where you were typing.
- **Discord channel.** Your GIFs are posted to a Discord channel of yours, where one click on the star adds each to your Discord favorites.
- **Clip folder.** New videos and GIFs in a folder, such as your Medal clips, upload by themselves.

## Install

1. Download **[Perch-Setup.exe](https://github.com/Imaginairium/perch/releases/download/desktop-1.1.0/Perch-Setup.exe)** and open it.
2. Windows may say **Windows protected your PC**, because the app isn't signed with a paid certificate. Press
   **More info**, then **Run anyway**.
3. Type your Perch address and password.

It needs Windows 10 or later and Perch 0.8 or later on your server. New versions install by themselves while you're away from the PC.

## Discord favorites

Discord doesn't let any program change your favorite GIFs, and programs that control your account can get it banned. The
Discord channel feature does the part that is allowed: it puts your GIFs in front of you in Discord, so all that's left is
a click on the star.

1. In a server of yours, make a channel only you can see.
2. Open **Edit Channel → Integrations → Webhooks**, press **New Webhook**, then **Copy Webhook URL**.
3. In Perch, open **Features**, switch on **Discord channel**, paste the link and press **Save**.

Choose whether new GIFs are sent, or the ones you favorite in Perch. For older GIFs, right-click one in the GIF picker and
choose **Send to your Discord channel**. Your Perch needs a public `https://` address for this.

## Clip folder

Files that were in the folder before you switched it on are left alone. A clip uploads once it is finished, and clips made
while Perch wasn't running go up the next time it runs. Nothing in the folder is changed or deleted.

## Keys in the GIF picker

| Key | What it does |
|---|---|
| Alt+G | Open or close the picker. You can change it in Features |
| Arrow keys | Move around |
| Enter, or a click | Paste the link |
| Shift+Enter, or Shift and a click | Only copy the link |
| Typing | Search by name |
| Esc | Close |

Right-click a GIF to rename it, which makes it easy to search for later.

## Good to know

- The link stays on your clipboard after pasting.
- Windows doesn't let normal programs type into ones that run as administrator. There, press Ctrl+V yourself.
- The app keeps a sign-in of its own, encrypted by Windows. To sign it out from elsewhere, remove it under the signed-in
  devices in your Perch's Settings. Changing your password signs it out too.
