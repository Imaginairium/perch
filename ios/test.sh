#!/bin/bash
# Tries the whole app in an iPhone simulator against a real Perch server, then checks that every byte arrived.
# Needs a Mac with Xcode, xcodegen, Node 24, ffmpeg and libheif. Run it from the repository's main folder.
set -euo pipefail
work="$HOME/perch-try" # the simulator can't read files in the usual temporary folder
rm -rf "$work"
shots=/tmp/perch-shots
rm -rf "$shots"; mkdir -p "$shots" "$work/data" "$work/media" "$work/later"
export DATA_DIR="$work/data" PORT=3400
node server/index.js >"$work/server.log" 2>&1 &
server=$!
trap 'kill $server 2>/dev/null || true; tail -30 "$work/server.log"' EXIT
for _ in $(seq 30); do curl -sf localhost:3400/health >/dev/null && break; sleep 1; done
curl -sf -H 'content-type: application/json' -d '{"password":"just for testing"}' -c "$work/cookies" localhost:3400/api/setup >/dev/null

for i in 1 2 3 4 5 6 7 8; do
  ffmpeg -v error -f lavfi -i "gradients=s=1600x1200:seed=$i:n=5:d=1" -frames:v 1 "$work/media/scene$i.jpg"
done
sips -s format heic "$work/media/scene7.jpg" --out "$work/media/iphone.heic" >/dev/null
sips -s format tiff "$work/media/scene8.jpg" --out "$work/media/odd.tiff" >/dev/null # the server can't show this one, so the app has to help
ffmpeg -v error -f lavfi -i "gradients=s=1280x720:seed=4:speed=0.02:r=30" -f lavfi -i sine=440 -t 6 -c:v h264 -b:v 60M -minrate 60M -pix_fmt yuv420p -c:a aac "$work/media/clip.mov" ||
  ffmpeg -v error -y -f lavfi -i "testsrc2=s=1920x1080:r=30,noise=alls=60:allf=t" -t 5 -c:v libx264 -crf 10 -pix_fmt yuv420p "$work/media/clip.mov"
ffmpeg -v error -y -f lavfi -i "testsrc2=s=1920x1080:r=30,noise=alls=60:allf=t" -t 3 -c:v libx264 -crf 24 -pix_fmt yuv420p "$work/media/big.mov" # needs several pieces
ffmpeg -v error -f lavfi -i "gradients=s=900x1600:seed=77:n=4:d=1" -frames:v 1 "$work/later/late.jpg"
ls -la "$work/media"
# Something from a PC, which the app should keep apart from the phone's own.
ffmpeg -v error -f lavfi -i "gradients=s=1200x800:seed=50:n=3:d=1" -frames:v 1 "$work/from-the-pc.png"
curl -sf -b "$work/cookies" -H 'x-perch: 1' -F "file=@$work/from-the-pc.png" localhost:3400/api/upload >/dev/null

(cd ios && xcodegen generate -q)
phone=$(xcrun simctl list devices available -j | node -e 'const d=JSON.parse(require("fs").readFileSync(0)).devices;const k=Object.keys(d).filter(x=>x.includes("iOS")&&d[x].some(p=>p.name==="iPhone 17")).sort((a,b)=>a.localeCompare(b,"en",{numeric:true})).pop();console.log(d[k].find(p=>p.name==="iPhone 17").udid)')
xcrun simctl boot "$phone" || true
xcrun simctl bootstatus "$phone" -b >/dev/null
xcrun simctl status_bar "$phone" override --time 9:41 --batteryState charged --batteryLevel 100 || true
xcodebuild build-for-testing -project ios/Perch.xcodeproj -scheme Perch -destination "id=$phone" -derivedDataPath "$work/build" CODE_SIGN_IDENTITY=- >"$work/xcode.log" 2>&1 || { grep error: "$work/xcode.log" | sort -u; exit 1; }
add() { # a simulator that has just started sometimes isn't ready for this yet, and now and then needs a push
  for try in $(seq 14); do
    if xcrun simctl addmedia "$phone" "$1" >"$work/add.log" 2>&1; then [ "$try" = 1 ] || echo "Took $(basename "$1") on try $try"; return 0; fi
    case $try in
      3) xcrun simctl launch "$phone" com.apple.mobileslideshow || true ;;
      6) xcrun simctl shutdown "$phone"; xcrun simctl boot "$phone"; xcrun simctl bootstatus "$phone" -b >/dev/null ;;
      10) xcrun simctl shutdown "$phone"; xcrun simctl erase "$phone"; xcrun simctl boot "$phone"; xcrun simctl bootstatus "$phone" -b >/dev/null ;;
    esac
    sleep 4
  done
  echo "The simulator refused $(basename "$1")"; head -4 "$work/add.log"; return 1
}
add "$work/media/scene1.jpg"
for f in "$work"/media/*; do [ "$(basename "$f")" = scene1.jpg ] || add "$f"; done
(set +e; while [ ! -e "$shots/add-one" ]; do sleep 0.3; done; echo "adding late.jpg $(date +%T)"; add "$work/later/late.jpg"; echo "added $(date +%T)"
  while [ ! -e "$shots/still-away" ]; do sleep 0.3; done
  node ios/check.mjs "$work" away >"$work/away.log" 2>&1) &
adder=$!
code=0
walk() { xcodebuild test-without-building -project ios/Perch.xcodeproj -scheme Perch -destination "id=$phone" -derivedDataPath "$work/build" "-only-testing:PerchUITests/PerchUITests/$1" CODE_SIGN_IDENTITY=- >"$work/xcode.log" 2>&1; }
walk testEverything || code=$?
kill $adder 2>/dev/null || true
grep -E "error:|warning: .*swift|Test Case|\*\* " "$work/xcode.log" | sort -u | head -60 || true
xcrun simctl spawn "$phone" log show --last 6m --style compact --predicate 'process == "Perch" AND messageType == fault' 2>/dev/null | tail -15 || true
cat "$work/away.log" || code=1
grep -q "arrived late.jpg" "$work/away.log" || code=1
node ios/check.mjs "$work" || code=1

node ios/many.mjs "$work/data" 20000
walk testManyPhotos || code=$?
grep -E "error:|Test Case|\*\* " "$work/xcode.log" | sort -u | head -30 || true
cat "$shots/many.txt" || code=1
echo
xcrun simctl spawn "$phone" log show --last 10m --style compact --predicate 'subsystem == "app.perch.ios" AND category == "speed"' | grep -o "shown .*" >"$work/speed.log" || true
cat "$work/speed.log"
# Compared with the start before that on the same Mac, as a simulator alone can take 10 seconds.
awk '$2 < 20000 { few = $5 } $2 >= 20000 { seen = 1; if ($5 > few + 6) slow = 1 } END { exit !seen || slow }' "$work/speed.log" || { echo "Too slow with 20,000 photos"; code=1; }
exit $code
