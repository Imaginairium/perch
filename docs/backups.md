# Backups

Everything is in the `data` folder: uploads, photos, links, settings and the database. Copy that folder to back up or
move the site. Stop the stack first, so that nothing changes while you copy.

> [!IMPORTANT]
> If you use **Free up space** in the iPhone app, your server holds the only copy of those photos. Keep a second copy of `data` somewhere else.

| In `data` | What it holds |
|---|---|
| `files` | Your uploads, exactly as you sent them |
| `photos` | The iPhone library's originals |
| `perch.db` | The list of files, links, settings and passwords |
| `backups` | Daily copies of `perch.db`, for the last 7 days |
| `converted`, `photo-views` | Smaller copies, made again when needed |
| `thumbs`, `photo-thumbs` | Small previews. Keep these in your backup |

The daily copy holds only the list, not the uploads or photos themselves. You can also download one from **Settings → Storage**.

## Put the list back

1. Stop the stack.
2. In `data`, delete `perch.db-wal` and `perch.db-shm` if they are there.
3. Copy the backup over `data/perch.db`.
4. Start the stack.
