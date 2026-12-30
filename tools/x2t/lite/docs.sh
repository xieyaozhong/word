#!/usr/bin/env bash
# 收集範例檔案：各種軟體、程式庫公開的測試檔，約一萬一千個（0.9 GB）。只用來執行、比較，不放進文房。
#
#   tools/x2t/lite/docs.sh <目錄>
set -euo pipefail
templates=$(cd "$(dirname "$0")/../../../templates" && pwd)
mkdir -p "$1" && cd "$1"
get() {
  local name=$1 from=$2
  shift 2
  [ -d "$name" ] && return
  git clone --quiet --depth 1 --filter=blob:none --sparse "https://github.com/$from.git" "$name"
  git -C "$name" sparse-checkout set --no-cone "$@"
}
office=('*.docx' '*.xlsx' '*.pptx' '*.docm' '*.xlsm' '*.pptm' '*.dotx' '*.xltx' '*.potx' '*.ppsx' '*.csv')
get poi apache/poi '/test-data/document/*' '/test-data/spreadsheet/*' '/test-data/slideshow/*' '/test-data/openxml4j/*' '/test-data/integration/*'
get lo LibreOffice/core '/sw/qa/extras/ooxmlimport/data/*.docx' '/sw/qa/extras/ooxmlexport/data/*.docx' '/sw/qa/extras/layout/data/*.docx' '/sc/qa/unit/data/xlsx/*.xlsx' \
  '/sd/qa/unit/data/pptx/*.pptx' '/oox/qa/unit/data/*.*x' '/chart2/qa/extras/data/*x/*.*x'
while read -r name from; do get "$name" "$from" "${office[@]}"; done <<'LIST'
pydocx python-openxml/python-docx
pypptx scanny/python-pptx
mammoth mwilliamson/mammoth.js
pandoc jgm/pandoc
exceljs exceljs/exceljs
closedxml ClosedXML/ClosedXML
ooxmlsdk dotnet/Open-XML-SDK
excelize qax-os/excelize
phpss PHPOffice/PhpSpreadsheet
phpword PHPOffice/PHPWord
phppres PHPOffice/PHPPresentation
templates ONLYOFFICE/document-templates
xlsxwriter jmcnamara/XlsxWriter
docxtpl elapouya/python-docx-template
docx4j plutext/docx4j
epplus EPPlusSoftware/EPPlus
npoi nissl-lab/npoi
docxtemplater open-xml-templating/docxtemplater
miniword mini-software/MiniWord
miniexcel mini-software/MiniExcel
poitl Sayi/poi-tl
easyexcel alibaba/easyexcel
markitdown microsoft/markitdown
docling docling-project/docling
unstructured Unstructured-IO/unstructured
LIST
mkdir -p own && cp "$templates"/*.{docx,xlsx,pptx} own/
