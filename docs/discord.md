# Discord previews

Discord's servers fetch your links, so they need a [public address](install.md#a-public-address) that starts with `https://`.

## Full embed or just the picture

**Settings → Discord** switches between a full embed and just the picture. Right-click a file
to change only that one. **Which files get it** can limit the embed to videos, so images and GIFs show
as just the picture. Discord remembers a link for about 30 minutes, so test with a new upload.

## Video quality and speed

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

## The link above a video

Discord hides the address above a lone picture, but never above a video, and a site can't change that.
**Copied video links** works around it by copying `[name](address)`, which Discord shows as just the
name, or as a blank line. Paste those only in Discord. This also applies to links ShareX copies.

## No preview?

1. Open the link in a private browser window, away from your home Wi-Fi. If it doesn't open there, Discord can't reach it either.
2. Check that **Settings → Links → Public address** starts with `https://`.
3. Upload the file again and send the new link, because Discord remembers the old one for about 30 minutes.
4. For a video, look at **Settings → Storage**. It shows copies that are still being made or that failed, with a **Try again** button.
5. Files with a password show only "Locked file". That is on purpose.
