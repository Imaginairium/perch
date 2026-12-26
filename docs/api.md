# Uploading from other tools

Anything that can send a file over HTTP can upload to Perch. You need your upload key: open the file from
**Settings → ShareX → Download ShareX file** in a text editor and copy what comes after `Bearer`. Keep it secret.
**Settings → ShareX** can also make a new key, which stops the old one from working.

## Upload a file

```sh
curl -H "Authorization: Bearer YOUR_KEY" -F "file=@clip.mp4" https://i.example.com/api/upload
```

Send one file at a time, as multipart form data. PNG, JPG, WebP, AVIF, GIF, MP4, WebM, MOV and MKV work. The answer:

| Field | What it is |
|---|---|
| `url` | The link to share, in the form you chose in Settings |
| `page` | The page with the preview |
| `file` | The file itself |
| `thumbnail` | A small preview picture |
| `delete` | A page that asks before it deletes the file |
| `item` | Details such as `id`, `kind`, `size`, `w` and `h` |

For a video, the answer can take up to 9 seconds, so that the link already plays in Discord.

## Make a short link

```sh
curl -H "Authorization: Bearer YOUR_KEY" -d "url=https://example.com/a/long/address" -d "name=my-link" https://i.example.com/api/shorten
```

Leave out `name` for a random ending. The answer's `url` is the short link.

## When something goes wrong

The answer has an `error` field with a sentence you can show to people.

| Status | Meaning |
|---|---|
| 400 | No file was sent, or the address doesn't work |
| 401 | Wrong upload key |
| 409 | That short link ending is taken |
| 413 | The file is over the size limit in Settings |
| 415 | Not a kind of file Perch can show, or it looks damaged |
| 507 | The server's disk is almost full, so nothing was saved |

The other addresses under `/api` belong to the site and the iPhone app, and may change in any version.
