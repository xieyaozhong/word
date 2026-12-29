#!/bin/bash
# 在真的 macOS 上試用打包好的 app：從 Finder 的路徑開檔、打字、存檔、列印、設成預設程式。
#
#   test/app.sh <文房.app> <templates 目錄> <放畫面的目錄>
set -u
APP=$1 TEMPLATES=$2 OUT=$3
ID=io.github.xieyaozhong.wenfang
DESK="$HOME/Desktop/文房測試"
mkdir -p "$OUT" "$DESK"
shot() { sleep "${2:-1}"; screencapture -x "$OUT/$1.png" && echo "畫面：$1"; }
keys() { osascript -e "tell application \"System Events\" to $1" 2>&1 | sed 's/^/  按鍵：/'; }

echo "== 簽章"; codesign --verify --deep --strict --verbose=1 "$APP" 2>&1 | tail -3
codesign -dv "$APP" 2>&1 | grep -E 'Identifier|Signature|Format'
/usr/libexec/PlistBuddy -c 'Print :LSMinimumSystemVersion' "$APP/Contents/Info.plist"
lipo -archs "$APP/Contents/MacOS/"*
du -sh "$APP"

ditto "$APP" /Applications/文房.app
/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister -f /Applications/文房.app
cp "$TEMPLATES/minutes.docx" "$DESK/會議紀錄.docx"; cp "$TEMPLATES/quote.xlsx" "$DESK/報價單.xlsx"; cp "$TEMPLATES/pitch.pptx" "$DESK/提案簡報.pptx"
defaults write com.apple.dock autohide -bool true; killall Dock 2>/dev/null

echo "== 第一次打開"
open /Applications/文房.app; shot app-1-首頁 9
keys 'key code 53'; shot app-2-關掉詢問 1

echo "== 從 Finder 開 Word 檔"
open -a /Applications/文房.app "$DESK/會議紀錄.docx"; shot app-3-文件 14
before=$(stat -f %m "$DESK/會議紀錄.docx")
keys 'keystroke "Hello Mac "'; sleep 1
keys 'keystroke "s" using command down'; sleep 5
after=$(stat -f %m "$DESK/會議紀錄.docx")
[ "$before" != "$after" ] && echo "通過 ⌘S 存回原檔" || echo "不對 ⌘S 沒有存回原檔"
shot app-4-存檔 1
keys 'keystroke "z" using command down'; sleep 1; shot app-5-復原 1
keys 'keystroke "s" using command down'; sleep 4

echo "== 列印"
keys 'keystroke "p" using command down'; shot app-6-列印 9
keys 'key code 53'; sleep 2

echo "== 選單"
osascript -e 'tell application "System Events" to tell (first process whose frontmost is true) to get name of every menu bar item of menu bar 1' 2>&1
osascript -e 'tell application "System Events" to tell (first process whose frontmost is true) to click menu bar item "檔案" of menu bar 1' 2>&1 | head -1; shot app-7-選單 1
keys 'key code 53'

echo "== 預設程式"
cat > /tmp/defaults.js <<'JS'
const Module = require('module');
const load = Module._load;
Module._load = (name, ...rest) => (name === 'electron' ? { app: { getPath: () => '/tmp' } } : load(name, ...rest));
const files = require(process.argv[2]);
(async () => {
  console.log('設定前', await files.defaults('get', process.argv[3]));
  console.log('設定', await files.defaults('set', process.argv[3]));
  console.log('設定後', await files.defaults('get', process.argv[3]));
})().catch((error) => console.log('失敗', error.message));
JS
node /tmp/defaults.js "$(cd "$(dirname "$0")/.." && pwd)/files.js" "$ID"
open "$DESK/報價單.xlsx"; shot app-8-點兩下開試算表 12
open "$DESK/提案簡報.pptx"; shot app-9-點兩下開簡報 12
osascript -e 'tell application "System Events" to get name of every window of (every process whose bundle identifier is "io.github.xieyaozhong.wenfang")' 2>&1
osascript -e 'tell application "Finder" to open folder "文房測試" of desktop' 2>&1 | head -1; shot app-10-Finder 3
open -a /Applications/文房.app "$DESK/會議紀錄.docx"; sleep 2
keys 'keystroke "a" using command down'; keys 'keystroke "c" using command down'; sleep 1; pbpaste | head -3 | sed 's/^/  拷貝到：/'
osascript -e 'quit app "文房"' 2>&1; sleep 4
pgrep -fl "文房.app/Contents/MacOS" && echo "還沒結束" || echo "通過 正常結束"
cp "$DESK/會議紀錄.docx" "$OUT/app-會議紀錄.docx"
