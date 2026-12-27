# Working on Perch

Ideas and problems are welcome as [issues](https://github.com/Imaginairium/perch/issues/new/choose). For a bigger change,
please open an issue first, so nobody does work that doesn't fit. What you add is
shared under the [MIT license](LICENSE).

## Run it

You need Node 24, ffmpeg and libheif's `heif-convert`.

```sh
npm install
npm run dev    # http://localhost:3400, restarts when you change the server
npm test
```

Uploads go to `data/`. Set `DATA_DIR` to use another folder and `PORT` for another port.

## Where things are

| Folder | What it holds |
|---|---|
| `server/` | The server: Fastify and Node's built-in SQLite |
| `web/` | The site: plain HTML, CSS and JavaScript with no build step |
| `ios/` | The iPhone app, in SwiftUI |
| `desktop/` | The Windows app, in Electron |
| `test/` | Tests for the server, for updates from older versions and for the finished Docker image |

Good places to start: `web/themes.js` lists the themes, `web/app.css` holds the styling, `web/ui.js` holds the animations,
and `OPTIONS` in `server/db.js` lists every setting.

## Keep in mind

- **Never lose files.** Database changes go at the end of `UPGRADES` in `server/db.js`, and `test/upgrade.test.js` must pass.
- **Keep it smooth.** Animate only `transform` and `opacity`, and respect the motion setting.
- **Keep it plain.** Few dependencies, and words that make sense to someone who doesn't write code.

## Release a version

**Server:** raise `version` in `package.json` and add it to `CHANGELOG.md`. A push to main builds and tests the image, then
publishes it as `latest` and as that version.

**iPhone app:** raise `MARKETING_VERSION` in `ios/project.yml` and describe it in `ios/CHANGELOG.md`. A push to main then
publishes the IPA and updates the source.

**Windows app:** raise `version` in `desktop/package.json` (`npm version --no-git-tag-version`) and describe it in
`desktop/CHANGELOG.md`. A push to main tries it on Windows, publishes the installer, and installed apps update themselves.

`ios/test.sh` tries the app in a simulator against a real server.
