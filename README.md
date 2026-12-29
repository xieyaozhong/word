# 文房

在 Mac 上開啟、編輯 Word、Excel、PowerPoint 和 PDF 檔案。不用安裝 Office，檔案只在你的電腦裡處理，不會上傳。

- **[下載 Mac app](https://github.com/xieyaozhong/word/releases)**（macOS 13 以上，Apple 晶片和 Intel 都能用）
- **[直接用網頁版](https://xieyaozhong.github.io/word/)**（電腦、手機都能開）

![在文房裡編輯 Word 檔案](docs/word.webp)

## 安裝 Mac app

1. 下載 `Wenfang-….dmg`，打開後把文房拖到「應用程式」。
2. 打開文房。Mac 會說無法驗證這個 app，按「完成」。
3. 打開「系統設定」，點「隱私權與安全性」，捲到「安全性」，在文房旁邊按「強制打開」，再輸入登入密碼。

第 2、3 步只要做一次。會有這個警告，是因為文房沒有付費加入 Apple 的開發者計畫，沒有經過 Apple 公證。

第一次打開時，文房會問要不要設為 Word、Excel、PowerPoint 檔案的預設程式。設定之後，在 Finder 點兩下檔案就會用文房打開。之後也能從選單列的「文房」裡設定。

## 能做什麼

| | 開啟 | 存檔 | 功能 |
| --- | --- | --- | --- |
| Word | docx、docm、dotx、doc、odt、rtf、txt、md、html、epub、Pages | docx、docm、dotx、odt、rtf、PDF | 樣式、目錄、註腳、表格、圖片、方程式、註解、追蹤修訂、比較文件、合併列印、密碼 |
| Excel | xlsx、xlsm、xlsb、xls、ods、csv、Numbers | xlsx、xlsm、xltx、ods、csv、PDF | 公式、圖表、樞紐分析表、篩選、設定格式化的條件、資料驗證、凍結窗格 |
| PowerPoint | pptx、pptm、ppsx、ppt、odp、Keynote | pptx、ppsx、potx、odp、PDF、圖片、GIF、影片 | 佈景主題、轉場、動畫、圖表、備忘稿、簡報播放 |
| PDF | pdf、xps、djvu | PDF | 改文字、加圖片、註解、簽名、表單、增減頁面 |

另外有六份範本：會議紀錄、簽呈、履歷表、報價單、每月收支、提案簡報。有修改還沒存的時候會自動留備份，下次打開可以接回來。

## 和 Office 不一樣的地方

- VBA 巨集會留在檔案裡，但不會執行。
- 沒有多人同時編輯，也不連 OneDrive。
- 沒有附微軟的字型。「微軟正黑體、新細明體、標楷體、Calibri」等會用相近的開放字型顯示，檔案裡記的字型名稱不變。複雜的版面，換行位置可能和 Word 差一點。
- `.doc`、`.xls`、`.ppt` 等舊格式打得開，修改會另存成新格式，原來的檔案不動。
- Pages、Numbers、Keynote 檔案打得開，但版面和公式可能會跑掉。

重要的檔案，第一次用文房存檔前請先留一份原檔。

## 網頁版

- 第一次開檔要下載大約 50 MB 的編輯器，之後就不用再下載，沒有網路也能用。
- Chrome 和 Edge 可以直接存回原檔。Safari 和手機的瀏覽器不能寫回檔案，存檔會變成下載。

## 給開發者

網頁版沒有建置步驟，整個專案就是網站：

```
python3 tests/serve.py     # 開 http://127.0.0.1:8811/word/
```

| 目錄 | 內容 |
| --- | --- |
| `app/`、`index.html`、`sw.js` | 文房自己的程式：首頁、開檔存檔、備份，以及在瀏覽器裡扮演文件伺服器 |
| `engine/` | 組好的編輯引擎。不要直接改，由 `tools/engine/build.sh` 產生 |
| `tools/` | 組引擎、編譯轉換器、做範本和圖示的程式 |
| `mac/` | Mac app（Electron），畫面和網頁版是同一份程式 |
| `templates/` | 空白檔案和範本，由 `tools/templates/make.py` 產生 |

`main` 每次更新，GitHub Actions 都會做好 `.dmg`，在 Apple 晶片和 Intel 的 Mac 上試用過，放在那次執行的 Artifacts。

發佈新的 Mac 版：改 `mac/package.json` 的版本號和 `mac/release.md`，等「Mac app」在 `main` 上做完，再到 Releases 用同樣的版本號（例如 `v1.0.1`）發佈，`.dmg` 會自動附上去。

## 授權

[GNU AGPL 第 3 版](LICENSE)。編輯器是 Ascensio System SIA 的 ONLYOFFICE 修改版，改了什麼、還用到哪些作品，寫在 [NOTICE.md](NOTICE.md)。文房和 ONLYOFFICE、Microsoft、Apple 沒有合作關係。
