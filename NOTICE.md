# 用到的作品與授權

文房（Copyright © 2026 xieyaozhong）以 [GNU AGPL 第 3 版](LICENSE)公開。它建立在下面這些作品上；各作品的著作權屬於原作者。
文房和 Ascensio System SIA、Microsoft、Apple 都沒有合作關係，也沒有經過它們認可。

## ONLYOFFICE（編輯器與檔案轉換器）

- 原作：Ascensio System SIA，<https://www.onlyoffice.com>
- 授權：GNU AGPL 第 3 版加上附加條款（[engine/…/LICENSE.txt](engine/10.0.0-4/LICENSE.txt)）；圖示、說明文字等非程式碼的部分是 CC BY-SA 4.0
- 版本：10.0.0（build 169）

**這是修改過的版本，以 Ascensio System SIA 的 ONLYOFFICE 為基礎，修改日期 2026 年 12 月 29 日至 30 日。** ONLYOFFICE 是 Ascensio System SIA 的商標；商標不在授權範圍內，所以畫面上用文字註明出處，不使用它的標誌。

改了什麼：

| 修改 | 在哪裡 |
| --- | --- |
| 不連伺服器：連線、轉檔、讀寫檔案都改在瀏覽器裡完成 | `tools/engine/socket-shim.js`、`app/server.js`、`sw.js` |
| 手機、平板用手指操作的編輯畫面：從原始碼重建，補上編輯功能的接線（原本的公開版本沒有），修正中文介面、選單位置、取代等問題 | `tools/mobile/` |
| 補齊繁體中文介面，換成台灣用語，功能名稱跟著 Office 中文版 | `tools/engine/translate.py`、`tools/engine/zh-tw.json`、`tools/engine/names.json`、`tools/engine/names-touch.json` |
| 換上繁體中文字型與字型對照表；字型分成好幾份，用到哪些字才下載哪幾份 | `tools/engine/fonts.py`、`tools/engine/parts.py`、`tools/engine/editor.js`、`tools/engine/patch.py` |
| 配色、隱藏標誌與單人用不到的項目 | `tools/engine/editor.css` |
| 中文不做英文拼字檢查、字型清單顯示中文名稱、修正合併列印的錯誤、程式檔照順序執行、Mac 的列印視窗、簡報者檢視的標題 | `tools/engine/patch.py` |
| 從主畫面打開時補正瀏覽器的名稱；可以先載入好、等著收檔案；少了程式檔會自己重新載入 | `tools/engine/editor.js` |
| 轉換器 x2t 編譯成 WebAssembly；另外做一個只留 docx、xlsx、pptx 的精簡版，兩個版本都把啟動時的初始化先跑好 | `tools/x2t/`、`tools/x2t/lite/` |
| 拿掉用不到的語言、說明文件、舊瀏覽器支援 | `tools/engine/build.sh` |

對應的原始碼：[web-apps](https://github.com/ONLYOFFICE/web-apps/tree/v10.0.0.169)、[sdkjs](https://github.com/ONLYOFFICE/sdkjs/tree/v10.0.0.169)、[core](https://github.com/ONLYOFFICE/core/tree/v10.0.0.169)、[server](https://github.com/ONLYOFFICE/server/tree/v10.0.0.169)，加上這個專案裡的 `tools/`。照 `tools/x2t/README.md`、`tools/x2t/lite/README.md` 和 `tools/engine/build.sh` 就能重新組出 `engine/`。

## 其他

| 作品 | 作者 | 授權 | 用在哪裡 |
| --- | --- | --- | --- |
| [officelocal](https://github.com/JmiCast/officelocal) | JmiCast | AGPL-3.0 | 在瀏覽器裡扮演文件伺服器的作法（`app/server.js`、`sw.js`）、編譯 x2t 的設定（`tools/x2t/`） |
| [onlyoffice-x2t-wasm](https://github.com/cryptpad/onlyoffice-x2t-wasm) | CryptPad | AGPL-3.0 | 把 x2t 編譯成 WebAssembly 的方法 |
| [Electron](https://www.electronjs.org) | OpenJS Foundation 與貢獻者 | MIT | Mac app |
| Noto Sans TC、Noto Serif TC、Liberation、Carlito、Caladea、Gelasio 等字型 | 見各字型 | SIL OFL 1.1 等 | [engine/…/license/fonts](engine/10.0.0-4/license/fonts/fonts-zh.txt) |
| 全字庫正楷體 | 國家發展委員會 | 政府資料開放授權條款第 1 版 | 標楷體、app 的標準字與圖示 |
| [OpenCC](https://github.com/BYVoid/OpenCC) | BYVoid 與貢獻者 | Apache-2.0 | 產生繁體中文介面 |

編輯器裡其他開放原始碼元件的授權在 [engine/…/3rd-Party.txt](engine/10.0.0-4/3rd-Party.txt) 和 [engine/…/license](engine/10.0.0-4/license)。
