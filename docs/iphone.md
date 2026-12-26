# iPhone app

The app backs up your camera roll to your own server, like iCloud Photos does to Apple's. It needs iOS 17 or later
and Perch 0.8 or later. To install it and get its updates, add this source in FlareStore, SideStore or AltStore:

```
https://raw.githubusercontent.com/Imaginairium/perch/app-source/apps.json
```

In FlareStore, turn on automatic updates in its settings. Always sign with the same certificate and keep the bundle ID
`app.perch.ios`, or iOS treats an update as a different app. You can also download `Perch.ipa` from
[Releases](https://github.com/Imaginairium/perch/releases) and sign it yourself.

The app and the server update separately. If one gets too old for the other, the app's Backup page says which to update.

## Start backing up

1. Sign in with your site's address and password.
2. Turn on **Back up this iPhone** on the Backup page. The first time, leave the app open on Wi-Fi with the charger in.
3. Optional, but much faster: on the Backup page, open **At home** and enter your server's address in the house, such as `192.168.0.20:3400`.

## Find your way around

- **Photos** shows everything by day, month or year, with a search for months, names and kinds.
- **Collections** sort themselves: On this day, Favorites, Videos, Live Photos, Screenshots and more.
- **Files** holds what you shared, with a button to copy each link.
- **Backup** shows how far along the backup is, how fast it goes and about how long it still takes.
- The gear on Photos and Backup opens Settings: light or dark mode, the **At home** address, About and signing out.

## What to know

- Uploads from your iPhone and your PC stay apart. **PC**, **iPhone** and **Everything** switch between them on the site and
  under Files in the app. If one is in the wrong place, move it from its menu.
- Photos go into a private library, apart from Files. It has a **Photos** page on the site, and nothing in it has a
  public link. **Copy link** makes a copy in Files without the location, and that copy gets the link.
- Originals are kept exactly: Live Photos with their clip, edited photos with the version before the edit, and raw files.
- Each file is checked after it arrives. Big videos go in pieces and carry on after a lost connection.
- Deleting a photo in Apple's Photos app never deletes it from Perch. After you delete one from Perch only, it isn't sent again.
- iOS decides when an app may work in the background. If backups fall behind, open the app for a moment.
- After **Free up space**, your server holds the only copy, so back up the whole `data` folder.
- Changing your password signs phones out. **Settings → Account** lists them, and can sign out one that got lost.
