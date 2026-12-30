#!/usr/bin/env bash
# 在 iOS 模擬器裡跑一遍：run.sh <iPhone|iPad> <放結果的目錄> [放結果的分支] [iOS 版本]
set -uo pipefail
KIND=$1; mkdir -p "$2"; OUT=$(cd "$2" && pwd); HERE=$(cd "$(dirname "$0")" && pwd); ROOT=$(cd "$HERE/../.." && pwd)
sw_vers; xcodebuild -version; xcrun simctl list runtimes | tee "$OUT/runtimes.txt"
VERSION=${4:-}
ID=$(xcrun simctl list -j devices available | python3 -c '
import json, sys, re
kind, version = sys.argv[1:3]
best = None
for runtime, devices in json.load(sys.stdin)["devices"].items():
    m = re.search(r"iOS-(\d+)-(\d+)", runtime)
    if not m or version and version != f"{m[1]}.{m[2]}": continue
    for d in devices:
        if not d["name"].startswith(kind) or re.search("Pro|mini|SE|Plus|16e|17e|Air" if kind == "iPhone" else "mini|Pro", d["name"]): continue
        key = (int(m[1]), int(m[2]), d["name"])
        if best is None or key > best[0]: best = (key, d["udid"])
print(best[0], file=sys.stderr); print(best[1])' "$KIND" "$VERSION")
echo "裝置 $ID"
defaults write com.apple.iphonesimulator ConnectHardwareKeyboard -bool false
# 開機前先把語言寫好，就不用開兩次
PREF=~/Library/Developer/CoreSimulator/Devices/$ID/data/Library/Preferences; mkdir -p "$PREF"
plutil -create binary1 "$PREF/.GlobalPreferences.plist" 2>/dev/null || true
python3 - "$PREF/.GlobalPreferences.plist" <<'P'
import plistlib, sys
open(sys.argv[1], 'wb').write(plistlib.dumps({'AppleLanguages': ['zh-Hant-TW', 'en-TW'], 'AppleLocale': 'zh_TW'}, fmt=plistlib.FMT_BINARY))
P
python3 - "$PREF/com.apple.keyboard.preferences.plist" <<'P'
import plistlib, sys
open(sys.argv[1], 'wb').write(plistlib.dumps({'DidShowContinuousPathIntroduction': True, 'DidShowGestureKeyboardIntroduction': True}, fmt=plistlib.FMT_BINARY))
P
( cd "$HERE" && xcodegen generate --quiet && xcodebuild build-for-testing -project Wenfang.xcodeproj -scheme Try -destination "id=$ID" -derivedDataPath /tmp/dd CODE_SIGNING_ALLOWED=NO > "$OUT/build.log" 2>&1 ) & BUILD=$!
date; xcrun simctl boot "$ID"; xcrun simctl bootstatus "$ID" -b > /dev/null; date
python3 "$HERE/serve.py" "$ROOT" "$OUT/page.log" & SERVER=$!
sleep 1; curl -s -o /dev/null -w '網站 %{http_code}\n' http://localhost:8811/word/
xcrun simctl openurl "$ID" http://localhost:8811/word/
for i in $(seq 1 90); do grep -q ' load ' "$OUT/page.log" 2>/dev/null && break; sleep 2; [ $((i % 30)) = 0 ] && xcrun simctl openurl "$ID" http://localhost:8811/word/; done
echo "網頁第一次載入：$((i * 2)) 秒"; xcrun simctl io "$ID" screenshot "$OUT/00-開始.png" > /dev/null 2>&1
wait $BUILD; date; cd "$HERE"
# 剛開機的時候很忙，等它靜下來再測
for i in $(seq 1 36); do L=$(sysctl -n vm.loadavg | awk '{ print int($2) }'); [ "$L" -lt 9 ] && break; sleep 10; done; echo "等了 $((i * 10 - 10)) 秒，負載 $(sysctl -n vm.loadavg)"
# 測試想拍照的時候會寫一個 shoot 檔
( while :; do [ -f "$OUT/shoot" ] && { NAME=$(cat "$OUT/shoot"); perl -e 'alarm 50; exec @ARGV' xcrun simctl io "$ID" screenshot "$OUT/$NAME.png" > /dev/null 2>&1; rm -f "$OUT/shoot"; }; sleep 0.2; done ) & CAMERA=$!
TEST_RUNNER_IDLE="${IDLE:-}" TEST_RUNNER_SKIP_SAFARI="${SKIP_SAFARI:-}" TEST_RUNNER_SKIP_APP="${SKIP_APP:-}" TEST_RUNNER_OUT="$OUT" TEST_RUNNER_SITE="http://localhost:8811/word/" xcodebuild test-without-building -project Wenfang.xcodeproj -scheme Try -destination "id=$ID" -derivedDataPath /tmp/dd CODE_SIGNING_ALLOWED=NO > "$OUT/xcodebuild.log" 2>&1 & TEST=$!
python3 "$HERE/stuck.py" "$OUT" > /dev/null 2>&1 & STUCK=$!
# 每兩分鐘先放一次目前的結果；最多跑 45 分鐘
for i in $(seq 1 22); do
  for j in $(seq 1 24); do kill -0 $TEST 2>/dev/null || break 2; sleep 5; done
  [ -n "${3:-}" ] && "$HERE/push.sh" "$OUT" "$3" > /dev/null 2>&1
done
kill $TEST 2>/dev/null
mkdir -p "$OUT/crash" && cp ~/Library/Logs/DiagnosticReports/*WebContent* "$OUT/crash/" 2>/dev/null; ls ~/Library/Logs/DiagnosticReports | tail -20
grep -E "【文房】|error:|Test Case|TEST" "$OUT/xcodebuild.log" | tail -60
kill $SERVER $CAMERA $STUCK 2>/dev/null
ls "$OUT" | head -80
