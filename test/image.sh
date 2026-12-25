#!/bin/sh
# Starts the finished Docker image and sends it a real GIF and video. Usage: sh test/image.sh perch:test
set -eu
name=perch-image-test
site=http://127.0.0.1:3499
work=$(mktemp -d)
trap 'docker logs "$name" 2>&1 | tail -20; docker rm -f "$name" >/dev/null; rm -rf "$work"' EXIT
docker run -d --name "$name" -p 127.0.0.1:3499:3400 "$1" >/dev/null
for _ in $(seq 30); do curl -sf "$site/health" >/dev/null && break; sleep 1; done
curl -sf -c "$work/cookies" -H 'content-type: application/json' -d '{"password":"just for testing"}' "$site/api/setup" >/dev/null
key=$(curl -sf -b "$work/cookies" "$site/api/sharex" | sed -n 's/.*\(Bearer [^"]*\)".*/\1/p')
for type in gif mp4; do
  docker exec "$name" ffmpeg -v error -y -f lavfi -i testsrc=size=320x180:rate=10:duration=1 -pix_fmt "$([ $type = gif ] && echo rgb8 || echo yuv420p)" "/tmp/clip.$type"
  docker cp "$name:/tmp/clip.$type" "$work/clip.$type" >/dev/null
  curl -sf -H "Authorization: $key" -F "file=@$work/clip.$type" "$site/api/upload" | grep -q "\"ext\":\"$type\""
  echo "$type upload works"
done
