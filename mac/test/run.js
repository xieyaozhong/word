// 自動試用：真的打開 app、從「Finder」開一個 Word 檔、打字、存檔，再檢查檔案內容。
//
//   electron test/run.js <templates 目錄> <放結果和畫面的目錄>

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { app, dialog, BrowserWindow } = require('electron');

const [input, output] = process.argv.slice(-2).map((arg) => path.resolve(arg));
fs.mkdirSync(output, { recursive: true });
process.env.WENFANG_TEST = '1';
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'wenfang-')));
const main = require('../main.js');

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const log = (...text) => console.log('[測試]', ...text);
let failed = 0;
const check = (name, ok, more = '') => {
  if (!ok) failed += 1;
  log(ok ? '通過' : '不對', name, more);
};

async function until(name, test, seconds = 60) {
  for (let i = 0; i < seconds * 4; i++) {
    const value = await test();
    if (value) return value;
    await wait(250);
  }
  throw new Error(`等不到：${name}`);
}

async function shot(self, name) {
  fs.writeFileSync(path.join(output, `${name}.png`), (await self.win.webContents.capturePage()).toPNG());
}
const run = (self, code) => self.win.webContents.executeJavaScript(code, true);
const opened = (self) => until('編輯器打開', () => run(self, 'Boolean(window.wenfangDebug?.doc?.editor?.ready) && document.querySelector("#opening").hidden'));
const state = (self) => run(self, 'document.querySelector("#doc-state").textContent');
const type = async (self, text) => {
  for (const char of text) self.win.webContents.sendInputEvent({ type: 'char', keyCode: char });
  await wait(600);
};
const key = (self, keyCode, modifiers = []) => {
  self.win.webContents.sendInputEvent({ type: 'keyDown', keyCode, modifiers });
  self.win.webContents.sendInputEvent({ type: 'keyUp', keyCode, modifiers });
};
/** 拿範本當測試檔。 */
const sample = (template, name) => {
  const file = path.join(output, name);
  fs.copyFileSync(path.join(input, template), file);
  return file;
};
const mod = process.platform === 'darwin' ? 'meta' : 'control';

async function test() {
  const home = await until('首頁', () => [...main.windows.values()].find((self) => self.ready));
  home.win.webContents.on('console-message', (event) => event.level === 'error' && !/unload is not allowed/.test(event.message) && log('頁面錯誤', event.message.slice(0, 500)));
  await wait(1500);
  await shot(home, '1-首頁');

  const file = sample('minutes.docx', '會議紀錄.docx');
  const inode = fs.statSync(file).ino;
  let start = Date.now();
  await main.openPath(file);
  await opened(home);
  log(`開 Word 檔花了 ${((Date.now() - start) / 1000).toFixed(1)} 秒`);
  await wait(1200);
  await shot(home, '2-文件');
  check('沒有開新視窗', main.windows.size === 1, main.windows.size);
  check('標題', home.win.getTitle() === '會議紀錄.docx', home.win.getTitle());

  await type(home, 'Typed on Mac. ');
  check('顯示有修改', (await state(home)) === '有修改還沒存', await state(home));
  check('視窗標示已修改', home.edited);
  key(home, 'S', [mod]);
  await until('存好', async () => /^已存檔/.test(await state(home)));
  check('存回原檔', fs.readFileSync(file).length > 1000 && fs.statSync(file).ino === inode);
  await shot(home, '3-存檔後');

  const sheet = sample('budget.xlsx', '每月收支.xlsx');
  await main.openPath(sheet);
  const second = await until('第二個視窗', () => [...main.windows.values()].find((self) => self.path === sheet || self !== home));
  await opened(second);
  await wait(1200);
  await shot(second, '4-試算表');
  check('各開一個視窗', main.windows.size === 2, main.windows.size);
  await main.openPath(sheet);
  await wait(500);
  check('同一個檔案不重複開', main.windows.size === 2);

  // 選單：另存新檔、輸出 PDF（代替使用者選位置）
  const answers = [];
  dialog.showSaveDialog = async (_, options) => ({ canceled: false, filePath: path.join(output, answers.shift() ?? path.basename(options.defaultPath)) });
  await run(home, 'wenfangDebug.saveAs("odt")');
  check('另存成 ODT', fs.existsSync(path.join(output, '會議紀錄.odt')), await state(home));
  await run(home, 'wenfangDebug.saveAs("pdf")');
  check('輸出 PDF', fs.readFileSync(path.join(output, '會議紀錄.pdf')).subarray(0, 5).toString() === '%PDF-');

  // 沒存就關視窗：要先問
  await type(home, 'x');
  home.win.close();
  await until('問要不要存', () => run(home, 'document.querySelector("dialog")?.innerText.includes("要存檔嗎")'), 10);
  await shot(home, '5-關閉前');
  await run(home, '[...document.querySelectorAll("dialog button")].find((b) => b.textContent === "不要存").click()');
  await until('關掉', () => home.win.isDestroyed(), 10);
  check('關掉一個視窗', main.windows.size === 1);

  const deck = sample('pitch.pptx', '提案簡報.pptx');
  await main.openPath(deck);
  const third = await until('第三個視窗', () => [...main.windows.values()].find((self) => self !== second));
  await opened(third);
  await wait(1200);
  await shot(third, '6-簡報');

  // 簡報者檢視：另開一個視窗，關掉它放映就結束
  const showing = () => run(third, '(() => { const e = document.querySelector("iframe").contentDocument.querySelector("#pe-preview"); return Boolean(e?.offsetHeight); })()');
  await run(third, '[...document.querySelector("iframe").contentDocument.querySelectorAll("a")].find((a) => a.textContent.includes("簡報者檢視")).click()');
  const presenter = await until('簡報者檢視', () => BrowserWindow.getAllWindows().find((win) => win.webContents.getURL().includes('index.reporter.html')), 15);
  await wait(4000);
  check('簡報者檢視', presenter.getTitle().includes('簡報者檢視') && (await showing()), presenter.getTitle());
  fs.writeFileSync(path.join(output, '7-簡報者檢視.png'), (await presenter.webContents.capturePage()).toPNG());
  presenter.close();
  await wait(1500);
  check('關掉簡報者檢視就結束放映', !(await showing()));
  return third;
}

app.whenReady().then(test).then(async (last) => {
  if (process.env.WENFANG_MORE) await require(path.resolve(process.env.WENFANG_MORE))({ main, last, output, input, log, check, run, wait, until, shot, opened, state, key, mod });
}).catch(async (error) => {
  failed += 1;
  log('失敗', error.stack);
  for (const self of main.windows.values()) await shot(self, `失敗-${self.name}`).catch(() => {});
}).finally(() => {
  log(failed ? `${failed} 項有問題` : '全部通過');
  app.exit(failed ? 1 : 0);
});
