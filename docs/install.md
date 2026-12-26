# Install and update

The [README](../README.md#install) has the short version. This page has the details.

## A public address

Perch works at home without one, but Discord's servers and your friends can only open links that work from the internet.

1. Point an address such as `i.example.com` at port 3400, with a reverse proxy (Caddy, Nginx Proxy Manager, Traefik) or a
   tunnel. It should start with `https://`, or Discord won't play videos.
2. Put that address in **Settings → Links → Public address** and press **Save**.
3. Download the ShareX file again, so that ShareX uses the new address.

If big uploads fail, check your proxy's or tunnel's size limit. It can be lower than the one in Perch. Cloudflare
Tunnel has one, for example. At home, you can skip it by using the server's own address.

## Options in the compose file

| Under `environment:` | Normally | What it does |
|---|---|---|
| `PUID`, `PGID` | `1000` | The user and group that own the files in `data` |
| `LOG_LEVEL` | `warn` | `info` also writes every request to the log |

If port 3400 is taken, change the first number in `"3400:3400"`. Everything else is in the site's own Settings.

## Update, or go back

Press **Update** in Dockge, or run `docker compose pull && docker compose up -d`. When an update changes the database,
Perch first saves a copy as `data/perch-before-upgrade-….db`.

To stay on one version, change `latest` in the compose file to a version such as `0.9.0`. An older version may not
understand a newer database, so when you go back, put the copy from before the upgrade in place too.
[Backups](backups.md#put-the-list-back) explains how.

## Forgot the password?

Run this in the folder with the compose file:

```sh
docker compose exec -u 1000 perch node server/set-password.js "a new password"
```

If you changed `PUID`, use that number instead of 1000.

## Build it yourself

Download the repository and run `docker compose -f compose.build.yaml up -d`.
