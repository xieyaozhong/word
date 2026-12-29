#!/usr/bin/env bash
# 重建三個觸控編輯器（iPhone、iPad、Android 用），把編輯功能接回去。
#
#   tools/mobile/build.sh <輸出目錄> [web-apps 原始碼目錄]
#
# 需要：Linux、git、Node 20 以上。輸出交給 tools/engine/build.sh（MOBILE=<輸出目錄>）。
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
source "$HERE/../engine/versions.env"
OUT=${1:?用法：tools/mobile/build.sh <輸出目錄> [web-apps 原始碼目錄]}
CACHE=${CACHE:-$HOME/.cache/wenfang}
SRC=${2:-$CACHE/web-apps-$ONLYOFFICE_VERSION.$ONLYOFFICE_BUILD}
TAG="v$ONLYOFFICE_VERSION.$ONLYOFFICE_BUILD"
mkdir -p "$OUT" && OUT=$(cd "$OUT" && pwd)

[ -d "$SRC/apps" ] || git -c advice.detachedHead=false clone --quiet --depth 1 --branch "$TAG" https://github.com/ONLYOFFICE/web-apps "$SRC"
# 對原始碼本身的修改（每一處都有「2026-12-29 文房」的註解）
git -C "$SRC" apply --reverse --check "$HERE/changes.patch" 2>/dev/null || git -C "$SRC" apply "$HERE/changes.patch"
cd "$SRC/vendor/framework7-react"
[ -d node_modules ] || npm ci --ignore-scripts --no-audit --no-fund

for pair in word:documenteditor cell:spreadsheeteditor slide:presentationeditor; do
  target=${pair%%:*} editor=${pair#*:}
  app="$SRC/apps/$editor/mobile"
  cp "$HERE/shared.jsx" "$app/src/lib/wenfang.jsx"
  cp "$HERE/$target.jsx" "$app/src/lib/patch.jsx"
  rm -rf "$app/dist" "$app"/css/*.css
  git -C "$SRC" checkout --quiet -- "apps/$editor/mobile/css" 2>/dev/null || true
  NODE_ENV=production PRODUCT_VERSION=$ONLYOFFICE_VERSION BUILD_NUMBER=$ONLYOFFICE_BUILD TARGET_EDITOR=$target node ./build/build.js
  rm -rf "$OUT/$editor" && mkdir -p "$OUT/$editor/mobile"
  cp -r "$app/dist" "$app/css" "$app/index.html" "$OUT/$editor/mobile/"
  find "$OUT/$editor" -name '*.map' -delete
done
