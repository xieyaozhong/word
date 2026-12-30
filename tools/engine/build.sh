#!/usr/bin/env bash
# 組出 engine/<版本>/：官方的 ONLYOFFICE 編輯器（靜態檔）＋中文字型＋檔案轉換器。
#
#   tools/engine/build.sh <x2t 目錄> [觸控編輯器目錄]
#
# 沒有給觸控編輯器目錄時，會用 tools/mobile/build.sh 做一份（另外需要 git 和 Node 20 以上）。
#
# 組好之後還有三步，少了也能用，只是載入比較慢：
#   node tools/templates/ready.mjs                                    空白檔案和範本先轉成編輯器的格式
#   python3 tests/serve.py & python3 tools/engine/warm.py http://127.0.0.1:8811/word/     列出開檔要先下載哪些檔
#   python3 tools/engine/brotli.py                                    給 Safari 用的，下載小兩成多
#
# 需要：Linux x86_64、curl、dpkg-deb、gzip、python3（fonttools、opencc-python-reimplemented），
# 以及 Noto CJK 與全字庫字型（Ubuntu：fonts-noto-cjk、fonts-cns11643-kai）。
# 只有升級引擎時才要跑；平常改 app 不需要。
set -euo pipefail
cd "$(dirname "$0")/../.."
source tools/engine/versions.env
X2T=${1:?用法：tools/engine/build.sh <放 x2t.js、x2t.wasm.gz、x2t-lite.wasm.gz 的目錄（tools/x2t/lite/make.mjs 的輸出）>}
CACHE=${CACHE:-$HOME/.cache/wenfang}
ID="$ONLYOFFICE_VERSION-$ENGINE_REV"
OUT="engine/$ID"
log() { printf '\033[1m==> %s\033[0m\n' "$*"; }

mkdir -p "$CACHE"
DEB="$CACHE/onlyoffice-$ONLYOFFICE_VERSION.deb"
if [ ! -f "$DEB" ]; then
  log "下載官方 ONLYOFFICE $ONLYOFFICE_VERSION"
  curl -fL --retry 3 -o "$DEB.part" "https://github.com/ONLYOFFICE/DocumentServer/releases/download/v$ONLYOFFICE_VERSION/onlyoffice-documentserver_amd64.deb"
  mv "$DEB.part" "$DEB"
fi
echo "$ONLYOFFICE_DEB_SHA256  $DEB" | sha256sum --check --quiet

DS="$CACHE/ds-$ONLYOFFICE_VERSION/var/www/onlyoffice/documentserver"
if [ ! -d "$DS" ]; then
  log "解開（不含說明文件）"
  mkdir -p "$CACHE/ds-$ONLYOFFICE_VERSION"
  dpkg-deb --fsys-tarfile "$DEB" | tar -x -C "$CACHE/ds-$ONLYOFFICE_VERSION" --exclude='*/main/resources/help' ./var/www/onlyoffice/documentserver
fi

FONTS="$CACHE/fonts-$ID"
if [ ! -f "$FONTS/AllFonts.js" ]; then
  log "字型"
  rm -rf "$FONTS.part" && mkdir -p "$FONTS.part"
  python3 tools/engine/fonts.py "$DS" "$FONTS.part" "${FONT_SOURCE:-/usr/share/fonts}"
  python3 tools/engine/parts.py "$FONTS.part/fonts" "$FONTS.part/AllFonts.js"
  mv "$FONTS.part" "$FONTS"
fi

MOBILE=${2:-$CACHE/mobile-$ID}
if [ ! -d "$MOBILE" ]; then
  log "觸控編輯器"
  tools/mobile/build.sh "$MOBILE"
fi

log "複製編輯器，去掉用不到的部分"
rm -rf engine && mkdir -p "$OUT"
LANGS='en|zh|zh-tw|ja'
rsync -a --prune-empty-dirs \
  --exclude='*_ie.js' --exclude='sdk-all.bin' --exclude='/web-apps/vendor/monaco/monaco-for-ie/' \
  --exclude='/web-apps/vendor/monaco/monaco/min/vs/language/css/' --exclude='/web-apps/vendor/monaco/monaco/min/vs/language/html/' \
  --exclude='/web-apps/apps/*/embed/' --exclude='/web-apps/apps/*/forms/' --exclude='/web-apps/apps/api/wopi/' --exclude='/web-apps/apps/visioeditor/mobile/' \
  --exclude='/sdkjs/common/Native/' --exclude='/sdkjs/slide/themes/src/' --exclude='/sdkjs/common/Images/fonts_thumbnail*' --exclude='/sdkjs/common/serviceworker/' \
  --exclude='*.map' --exclude='api.js.tpl' --exclude='cache-scripts.html' --exclude='preload.html' \
  "$DS/web-apps" "$DS/sdkjs" "$OUT/"
for editor in documenteditor spreadsheeteditor presentationeditor; do
  app="$OUT/web-apps/apps/$editor/mobile"
  rm -rf "$app/dist" "$app/css" "$app"/index*.html
  cp -r "$MOBILE/$editor/mobile/." "$app/"
  rm -f "$app"/css/framework7-rtl.css
done
find "$OUT/web-apps/apps" -path '*/locale/*.json' -o -path '*/formula-lang/*.json' | grep -Ev "/($LANGS)(_desc)?\.json$" | xargs rm -f

# 官方套件安裝後會自己產生的兩樣東西：api.js 和投影片佈景主題的縮圖
cp "$DS/web-apps/apps/api/documents/api.js.tpl" "$OUT/web-apps/apps/api/documents/api.js"
if [ ! -f "$DS/sdkjs/common/Images/themes_thumbnail.png" ]; then
  log "投影片佈景主題縮圖"
  cp "$FONTS/AllFonts.js" "$DS/sdkjs/common/AllFonts.js"
  LD_LIBRARY_PATH="$DS/server/FileConverter/bin" "$DS/server/tools/allfontsgen" --input="$DS/core-fonts" --allfonts="$DS/server/FileConverter/bin/AllFonts.js" \
    --selection="$DS/server/FileConverter/bin/font_selection.bin" --use-system=false --use-system-user-fonts=false
  LD_LIBRARY_PATH="$DS/server/FileConverter/bin" "$DS/server/tools/allthemesgen" --converter-dir="$DS/server/FileConverter/bin" --src="$DS/sdkjs/slide/themes" --output="$DS/sdkjs/common/Images"
fi
cp "$DS"/sdkjs/common/Images/themes_thumbnail* "$OUT/sdkjs/common/Images/"
rsync -a "$DS/sdkjs/slide/themes/" "$OUT/sdkjs/slide/themes/" --exclude='/src/'

log "字型表、拼字字典、翻譯、介面配色"
cp "$FONTS/AllFonts.js" "$OUT/sdkjs/common/AllFonts.js"
cp "$FONTS"/Images/* "$OUT/sdkjs/common/Images/"
cp -r "$FONTS/fonts" "$OUT/fonts"
mkdir -p "$OUT/dictionaries"
for lang in en_US en_GB; do cp -r "$DS/dictionaries/$lang" "$OUT/dictionaries/"; done
python3 tools/engine/translate.py "$OUT/web-apps/apps"
cp tools/engine/themes.json tools/engine/plugins.json "$OUT/"
python3 tools/engine/patch.py "$OUT" tools/engine

log "檔案轉換器"
mkdir -p "$OUT/x2t"
cp "$X2T/x2t.js" "$X2T/x2t.wasm.gz" "$X2T/x2t-lite.wasm.gz" "$OUT/x2t/"

log "授權文件"
cp "$DS/LICENSE.txt" "$DS/3rd-Party.txt" "$OUT/"
cp -r "$DS/license" "$OUT/"
mkdir -p "$OUT/license/fonts"
(cd "$DS/core-fonts" && find . \( -iname 'LICENSE*' -o -iname 'OFL*' \) -type f) | while read -r file; do
  name=$(dirname "$file" | sed 's,^\./,,; s,/,-,g'); [ "$name" = . ] || cp "$DS/core-fonts/$file" "$OUT/license/fonts/$name.txt"
done
cp tools/engine/fonts-zh.txt "$OUT/license/fonts/"

# 瀏覽器不會自動壓縮的大檔先壓好；sw.js 會在送給編輯器時解開。
log "壓縮大檔"
( cd "$OUT"
  { find fonts dictionaries -type f; find sdkjs web-apps -type f \( -name '*.wasm' -o -name '*.bin' -o -name '*.dic' \) -size +60k; } | LC_ALL=C sort > /tmp/packed.txt
  xargs -d '\n' -P "$(nproc)" -n 8 gzip -9 -n < /tmp/packed.txt
  { printf '// 這些檔案只有壓縮版（.gz），由 sw.js 解開。\nself.ENGINE = { id: "%s", packed: new Set([\n' "$ID"; sed "s/.*/  '&',/" /tmp/packed.txt; printf ']) };\n'; } > packed.js
)
printf '// 由 tools/engine/build.sh 產生。\nexport const ENGINE_ID = "%s";\n' "$ID" > app/engine-id.js
echo "importScripts('engine/$ID/packed.js');" > sw-engine.js
sed -i "s#engine/[0-9.]*-[0-9]*/#engine/$ID/#g" NOTICE.md
du -sh "$OUT"; find "$OUT" -type f | wc -l
