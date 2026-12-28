<div align="center">

<img src="web/icon.svg" width="96" height="96" alt="">

# Perch

**Your own home for images, GIFs and videos.**<br>
Upload with ShareX, share links that look right in Discord, and back up your iPhone, all on your own server.

[![Docker image](https://github.com/Imaginairium/perch/actions/workflows/image.yml/badge.svg?branch=main)](https://github.com/Imaginairium/perch/actions/workflows/image.yml)
[![MIT license](https://img.shields.io/badge/license-MIT-ff5c6c)](LICENSE)
[![iPhone app](https://github.com/Imaginairium/perch/actions/workflows/ios.yml/badge.svg?branch=main)](https://github.com/Imaginairium/perch/actions/workflows/ios.yml)

[Install](#install) · [iPhone app](#iphone-app) · [Windows app](docs/windows.md) · [Guides](#guides) · [What's new](CHANGELOG.md)

<img src="docs/images/home.webp" alt="Perch's Home page, with counts of files and opens above a gallery of recent uploads">

</div>

## What it does

- **ShareX uploads.** Download one setup file and double-click it. New uploads slide into the open gallery by themselves.
- **Discord previews that play.** Choose the title, text and color of the embed, or show just the picture. Perch makes a
  smaller copy of a video when Discord needs one, and keeps your original.
- **A Windows app.** [It](docs/windows.md) holds your whole library, opens your GIFs over any program with a shortcut, posts them to
  your Discord channel and uploads new clips from a folder. Each feature switches on or off.
- **iPhone backup.** The app sends your camera roll to a private library on your server, in original quality.
- **A page worth sharing.** People who open your link can watch in full quality, copy the link, or download in the format they want.
- **Locked files.** Put a password on any file. Discord then shows only "Locked file".
- **Short links.** Send people to any address from a short one on your own domain, from the site or from ShareX.
- **Yours to change.** 17 ready-made themes or your own colors, plus fonts, layout, link styles and custom CSS.
- **Careful with your files.** Deleted files wait in a trash, dropped uploads try again, and uploads stop before the disk is full.

Perch is made for one person: there is one password and one library.

<table>
<tr>
<td width="50%"><img src="docs/images/menu.webp" alt="The right-click menu on a video, with copy link, download, rename, lock and delete"><br><sub>Right-click any file for everything you can do with it</sub></td>
<td width="50%"><img src="docs/images/discord.webp" alt="The Discord settings beside a live preview of the embed"><br><sub>Design the Discord embed with a live preview</sub></td>
</tr>
<tr>
<td><img src="docs/images/share.webp" alt="The page people see when they open a link, with buttons to copy the link and download"><br><sub>What people see when they open your link</sub></td>
<td><img src="docs/images/look.webp" alt="The Look settings, with a grid of themes and accent colors"><br><sub>Themes, colors, fonts and more</sub></td>
</tr>
</table>

## Install

You need a computer that stays on and runs Docker. In Dockge, press **+ Compose**, name it `perch`, paste this in and press **Deploy**:

```yaml
services:
  perch:
    image: ghcr.io/imaginairium/perch:latest
    container_name: perch
    restart: unless-stopped
    ports:
      - "3400:3400"
    volumes:
      - ./data:/data
```

Without Dockge, save it as `compose.yaml` and run `docker compose up -d`.

1. Open `http://<your server's address>:3400` and choose a password. Do this **before** the site can be reached from the
   internet, because the first visitor picks the password.
2. Go to **Settings → ShareX → Download ShareX file** and double-click the file on your PC.
3. Take a screenshot.

To update, press **Update** in Dockge, or run `docker compose pull && docker compose up -d`. Your files and settings stay in the `data` folder.

For Discord, Perch needs a public `https://` address. The [install guide](docs/install.md) explains that part.

## iPhone app

<p align="center">
<img src="ios/screens/photos.jpg" width="30%" alt="The app's Photos page, with pictures grouped by day">
<img src="ios/screens/viewer.jpg" width="30%" alt="A photo opened full screen, with a Copy link button">
<img src="ios/screens/backup.jpg" width="30%" alt="The app's Backup page, with a progress ring that says 100% backed up">
</p>

The app backs up your camera roll to your own Perch and lets you browse, share and save from there. Live Photos, edits and
raw files are kept exactly as they are, and Collections sort themselves. It needs iOS 17 or later.

Add this source in FlareStore, SideStore or AltStore to install it and get its updates:

```
https://raw.githubusercontent.com/Imaginairium/perch/app-source/apps.json
```

You can also take `Perch.ipa` from [Releases](https://github.com/Imaginairium/perch/releases) and sign it yourself.
The [iPhone guide](docs/iphone.md) covers signing, the first backup and what the app never does.

## Guides

| | |
|---|---|
| [Install and update](docs/install.md) | Public address, options, going back a version, a forgotten password |
| [Using Perch](docs/using.md) | Locks, short links, trash, settings and shortcuts |
| [Discord previews](docs/discord.md) | Embeds, video quality and speed, and what to try when a preview is missing |
| [iPhone app](docs/iphone.md) | Installing, backing up and freeing space |
| [Backups](docs/backups.md) | What to copy, and how to put it back |
| [Uploading from other tools](docs/api.md) | The upload and short link addresses, with `curl` examples |

## Help and ideas

[Open an issue](https://github.com/Imaginairium/perch/issues/new/choose) for a problem or an idea.
[CONTRIBUTING.md](CONTRIBUTING.md) explains how the code is laid out and how to run it. Report security problems
[privately](SECURITY.md), please.

## Credits

Made by [Imaginairium](https://github.com/Imaginairium) with Claude. Inspired by
[Zipline](https://github.com/diced/zipline) and [Fireshare](https://github.com/ShaneIsrael/fireshare).

Built with [Node.js](https://nodejs.org), [Fastify](https://fastify.dev), [SQLite](https://sqlite.org),
[FFmpeg](https://ffmpeg.org), [sharp](https://sharp.pixelplumbing.com), [libheif](https://github.com/strukturag/libheif)
and the [Onest](https://fontsource.org/fonts/onest) font.

Perch is free to use, change and share under the [MIT license](LICENSE).
