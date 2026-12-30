# 檔案轉換器 x2t（WebAssembly）

把 ONLYOFFICE 官方原始碼 [`ONLYOFFICE/core`](https://github.com/ONLYOFFICE/core)
（標籤寫在 `../engine/versions.env`）編譯成瀏覽器能執行的 WebAssembly，
負責 docx、xlsx、pptx 等檔案和編輯器內部格式之間的轉換。

編譯在 GitHub Actions 上跑（`.github/workflows/x2t.yml`），不用在自己的電腦安裝任何東西。
編好之後再用 [`lite/`](lite/README.md) 做出載入比較快的兩個版本，網站用的是那兩個。

## 來源與修改

- 原始程式：ONLYOFFICE core，Copyright (C) Ascensio System SIA，AGPL-3.0。
- 編譯方法與 `patches/core-wasm.patch`、`stubs/`、`icu/`、`pre-js.js`：來自
  [JmiCast/officelocal](https://github.com/JmiCast/officelocal)（AGPL-3.0），
  它又改自 [cryptpad/onlyoffice-x2t-wasm](https://github.com/cryptpad/onlyoffice-x2t-wasm)（AGPL-3.0）。
- 2026-12-29 在這裡的修改：加入真正的 C++ 例外處理（`EH=1`），堆疊加大到 8 MB。
