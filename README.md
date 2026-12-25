# Perch

Your own home for images, GIFs and videos, with ShareX uploads and Discord previews.
"Perch" is a working name. You can change what the site calls itself in Settings.

## Install with Dockge

1. In Dockge, press **+ Compose**, name it `perch`, and paste in [`compose.yaml`](compose.yaml).
2. Press **Deploy**.
3. Open `http://<that machine's address>:3400` and choose a password. Do this before you
   make the site reachable from the internet, because the first visitor picks the password.
4. Go to **Settings → ShareX → Download ShareX file** and double-click the file on your PC.

It runs beside Zipline without touching it, so you can try both.

## Discord previews

Discord's servers fetch your links, so they need an address that works from the internet.
Put that address in **Settings → Links → Public address**, then download the ShareX file again.
Video previews also need the address to start with `https://`.
If you use a Cloudflare Tunnel, check its upload size limit. It can be lower than the one in Settings.

**Settings → Discord** switches between a full embed and just the picture. Right-click a file
to change only that one. **Which files get it** can limit the embed to videos, so images and GIFs show
as just the picture. Discord remembers a link for about 30 minutes, so test with a new upload.

Before anyone can watch, Discord downloads the video from your home, so smaller videos appear sooner. It
also gives up on slow or very big files, and only plays some kinds of video. So when a file needs it, Perch
makes a smaller copy just for Discord. **Quality in Discord** sets how good that copy is:

| | Biggest picture | Aims for |
|---|---|---|
| Automatic | 1080p | about 4 seconds of download, at the speed Discord got from you lately (6 to 25 MB) |
| Fast | 720p, 30 frames per second | 8 MB |
| Balanced | 1080p | 25 MB |
| Best | 1440p | 45 MB |

Videos under that size that Discord can play are sent unchanged. Long videos may go over it, but stay under
45 MB, and over about 14 minutes Discord may show only a picture. **Settings → Storage** shows how fast
Discord could download from you.

When a video takes a while to convert, Perch first makes a rough version, so a link you send right after the
upload already plays. ShareX gets the link when that version is ready, or after 9 seconds at most.

Your site always has full quality: people get your original there, or a full-size copy if browsers can't
play it. If a smaller copy exists, a button on the page switches to it for slow connections, and
**Settings → Links → Videos play** picks which one starts. Downloads are always your original.

The copies are in `data/converted` and are made again if you delete them. Give a long clip a minute or
two after uploading before you share it: a small spinner on it in Files means it isn't ready yet.

Discord hides the address above a lone picture, but never above a video, and a site can't change that.
**Copied video links** works around it by copying `[name](address)`, which Discord shows as just the
name, or as a blank line. Paste those only in Discord. This also applies to links ShareX copies.

## Short links

**Links** in the menu makes an address such as `https://i.example.com/my-link` that sends people
somewhere else. You can change where it leads later. **Settings → ShareX** has a second file that adds
your site to ShareX as a URL shortener.

## Locking a file

Right-click a file and choose **Lock with a password**. The page, the file, its preview and its
downloads all need the password, and Discord shows only "Locked file". Copies that Discord or a
visitor already saved can't be taken back, so lock a file before you share it.

## Good to know

- Everything is in the `data` folder. Copy that folder to back up or move the site.
- To update, press **Update** in Dockge. Your `data` folder stays as it is. When an update changes the
  database, it first saves a copy as `data/perch-before-upgrade-….db`.
- Settings are kept only when you press **Save**. Until then you see a preview. The view buttons and sorting on
  the Files page, and “Use as background”, save right away.
- Once a day the list of files, links and settings is copied to `data/backups`, for the last 7 days. The
  uploads themselves are not copied there, so still back up the whole `data` folder now and then.
- To put a backup of the list back: stop the stack, delete `perch.db-wal` and `perch.db-shm` in `data` if they are
  there, copy the backup over `data/perch.db`, and start it again.
- Uploads are refused when less than about 300 MB is free, because a full disk can damage the database.
- To stay on one version, or go back, change `latest` in the compose file to a version such as `0.7.0`.
- To build it yourself instead of downloading it, use `compose.build.yaml`.
- Files are stored and served exactly as you sent them, including any location info in phone photos.
- Deleted files stop working at once and wait in the trash (**Settings → Storage**) for 7 days, or as long as you choose.
- If custom CSS breaks the page, open the site with `?safe` at the end of the address.
- Forgot the password? Run
  `docker compose exec -u 1000 perch node server/set-password.js "a new password"`.
- Shortcuts: `/` search, `Ctrl+A` select all, arrow keys to browse, `F` favorite, `C` copy link, `Del` delete.

## Changing it

The page is plain HTML, CSS and JavaScript in `web/`, with no build step.
`themes.js` lists the themes, `app.css` holds the styling, and `ui.js` holds the animation springs.
Run `npm install`, then `npm run dev` (needs Node 24 and ffmpeg) or `npm test`.
