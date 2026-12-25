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

## Good to know

- Everything is in the `data` folder. Copy that folder to back up or move the site.
- Files are stored and served exactly as you sent them, including any location info in phone photos.
- Deleted items stop working at once. The files are erased a day later, so Undo can work.
- To update, press **Update** in Dockge. Your `data` folder stays as it is.
- To build it yourself instead of downloading it, use `compose.build.yaml`.
- Forgot the password? Run
  `docker compose exec -u 1000 perch node server/set-password.js "a new password"`.
- Shortcuts: `/` search, `Ctrl+A` select all, arrow keys to browse, `F` favorite, `C` copy link, `Del` delete.

## Changing it

The page is plain HTML, CSS and JavaScript in `web/`, with no build step.
`app.css` starts with the colors, and `ui.js` holds the animation springs.
Run `npm install`, then `npm run dev` (needs Node 24 and ffmpeg) or `npm test`.
