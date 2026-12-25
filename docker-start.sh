#!/bin/sh
# Make sure the data folder is writable, then run as an ordinary user instead of root.
set -e
PUID="${PUID:-1000}"
PGID="${PGID:-1000}"
mkdir -p "$DATA_DIR"
if [ "$(stat -c %u:%g "$DATA_DIR")" != "$PUID:$PGID" ]; then chown -R "$PUID:$PGID" "$DATA_DIR"; fi
exec setpriv --reuid="$PUID" --regid="$PGID" --clear-groups node server/index.js
