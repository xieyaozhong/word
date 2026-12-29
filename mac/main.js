// 文房的 Mac app。畫面和網頁版是同一份程式，這裡只負責 Mac 的部分：
// Finder 打開檔案、直接存回原檔、選單列、視窗、列印。

const { BrowserWindow, Menu, app, dialog, ipcMain, net, protocol, session, shell } = require('electron');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const files = require('./files.js');

const WEB = process.env.WENFANG_WEB ?? (app.isPackaged ? path.join(process.resourcesPath, 'web') : path.join(__dirname, '..'));
const HOME = 'app://wenfang/index.html';
const BUNDLE = 'io.github.xieyaozhong.wenfang';
const SITE = 'https://github.com/xieyaozhong/word';
const OPENABLE = ['docx', 'docm', 'dotx', 'dotm', 'doc', 'dot', 'odt', 'ott', 'fodt', 'rtf', 'txt', 'md', 'html', 'htm', 'mht', 'epub', 'wps', 'pages', 'hwp', 'hwpx',
  'xlsx', 'xlsm', 'xlsb', 'xltx', 'xltm', 'xls', 'xlt', 'ods', 'ots', 'fods', 'csv', 'tsv', 'et', 'numbers',
  'pptx', 'pptm', 'ppsx', 'ppsm', 'potx', 'potm', 'ppt', 'pps', 'pot', 'odp', 'otp', 'fodp', 'dps', 'key', 'pdf', 'xps', 'oxps', 'djvu', 'vsdx', 'vsdm', 'vstx'];

app.setName('文房');
protocol.registerSchemesAsPrivileged([{
  scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, allowServiceWorkers: true, codeCache: true },
}]);

// ------------------------------------------------------------------ 網頁

function serve() {
  session.defaultSession.protocol.handle('app', async (request) => {
    const { host, pathname } = new URL(request.url);
    const file = path.normalize(path.join(WEB, decodeURIComponent(pathname)));
    if (host !== 'wenfang' || !file.startsWith(WEB + path.sep)) return new Response(null, { status: 403 });
    try {
      const response = await net.fetch(pathToFileURL(file).href);
      const headers = new Headers(response.headers);
      headers.set('Cache-Control', 'no-cache');
      if (file.endsWith('.webmanifest')) headers.set('Content-Type', 'application/manifest+json');
      return new Response(response.body, { status: 200, headers });
    } catch {
      return new Response(null, { status: 404 });
    }
  });
  const fine = new Set(['clipboard-read', 'clipboard-sanitized-write', 'fullscreen', 'window-management']);
  session.defaultSession.setPermissionRequestHandler((_, permission, answer) => answer(fine.has(permission)));
  session.defaultSession.setPermissionCheckHandler((_, permission) => fine.has(permission));
  // 編輯器自己的「下載為」：選好位置再存
  session.defaultSession.on('will-download', (_, item) => {
    item.setSaveDialogOptions({ defaultPath: path.join(app.getPath('downloads'), item.getFilename()) });
  });
}

// ------------------------------------------------------------------ 視窗

/** 每個視窗：{ win, path, name, edited, ready, queue, leaving } */
const windows = new Map();
let quitting = false;

const stateFile = () => path.join(app.getPath('userData'), 'window.json');
let size = { width: 1280, height: 860 };

function userName() {
  try {
    return (process.platform === 'darwin' ? execFileSync('/usr/bin/id', ['-F'], { encoding: 'utf8' }).trim() : '') || os.userInfo().username;
  } catch {
    return os.userInfo().username;
  }
}

function open(file) {
  const front = BrowserWindow.getFocusedWindow() ?? [...windows.values()].at(-1)?.win;
  const place = front && !front.isDestroyed() && !front.isFullScreen() ? { x: front.getPosition()[0] + 24, y: front.getPosition()[1] + 24 } : {};
  const win = new BrowserWindow({
    ...size, ...place, minWidth: 640, minHeight: 460, show: false, title: '文房', titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 16, y: 15 }, backgroundColor: '#f3f5f3',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'), sandbox: true, contextIsolation: true, spellcheck: false, additionalArguments: [`--user-name=${userName()}`],
    },
  });
  const self = { win, path: null, name: '文房', edited: false, ready: false, queue: file ? [['open-file', file]] : [], leaving: false };
  const { id } = win.webContents;
  windows.set(id, self);

  win.once('ready-to-show', () => win.show());
  win.on('enter-full-screen', () => win.webContents.send('full-screen', true));
  win.on('leave-full-screen', () => win.webContents.send('full-screen', false));
  win.on('resize', () => { if (!win.isFullScreen() && !win.isMaximized()) [size.width, size.height] = win.getSize(); });
  win.on('close', (event) => {
    if (!self.edited || self.leaving) return;
    event.preventDefault(); // 有修改：由頁面問要不要存，答完再關
    win.show();
    send(self, 'close');
  });
  win.on('closed', () => {
    windows.delete(id);
    fs.writeFile(stateFile(), JSON.stringify(size)).catch(() => {});
    if (quitting) app.quit();
  });
  win.webContents.on('render-process-gone', async (_, { reason }) => {
    if (reason === 'clean-exit') return;
    self.edited = false;
    await dialog.showMessageBox(win, { type: 'warning', message: '這個視窗出了狀況，要重新載入。', detail: '沒存到的修改，回到首頁後可以從「沒存到的修改」接回來。', buttons: ['重新載入'] });
    win.reload();
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    // 簡報者檢視會另開一個視窗
    if (url.startsWith('app://wenfang/engine/')) return { action: 'allow', overrideBrowserWindowOptions: { width: 1100, height: 720, title: '簡報者檢視', autoHideMenuBar: true, webPreferences: { preload: undefined, sandbox: true, contextIsolation: true } } };
    if (/^(https?|mailto):/.test(url)) shell.openExternal(url);
    else if (/^app:\/\/wenfang\/(LICENSE|NOTICE)/.test(url)) shell.openPath(path.join(WEB, new URL(url).pathname));
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event) => {
    if (event.url.startsWith('app://wenfang/')) return;
    event.preventDefault();
    if (/^(https?|mailto):/.test(event.url)) shell.openExternal(event.url);
  });
  win.loadURL(HOME);
  return self;
}

/** 頁面還沒準備好之前，指令先排隊。 */
function send(self, name, value) {
  if (self.ready) self.win.webContents.send('command', name, value);
  else self.queue.push([name, value]);
}

const current = () => windows.get(BrowserWindow.getFocusedWindow()?.webContents.id);

/** 指令交給最前面的視窗；沒有視窗就開一個。 */
function command(name, value) {
  const self = current() ?? [...windows.values()].at(-1) ?? open();
  self.win.show();
  send(self, name, value);
}

/** 從 Finder、Dock 或「最近使用過的檔案」打開。 */
async function openPath(file) {
  files.allow(file);
  const already = [...windows.values()].find((self) => self.path === file);
  if (already) return already.win.show();
  try {
    const data = await files.read(file);
    const idle = [...windows.values()].find((self) => self.ready && !self.path && !self.edited && self.name === '文房' && self.queue.length === 0);
    if (!idle) return open(data);
    idle.path = file; // 馬上佔住，連續打開好幾個檔案時才不會搶同一個視窗
    idle.win.show();
    send(idle, 'open-file', data);
  } catch (error) {
    dialog.showErrorBox('打不開檔案', `${path.basename(file)}\n${error.code === 'ENOENT' ? '檔案不見了，可能被移走或刪掉。' : error.message}`);
  }
}

// ------------------------------------------------------------ 頁面的要求

/** 只回答 app 自己的主頁面，不回答 iframe。 */
function handle(name, work) {
  ipcMain.handle(name, async (event, ...args) => {
    try {
      const self = windows.get(event.sender.id);
      if (!self || event.senderFrame !== event.sender.mainFrame) throw new Error('不允許');
      return { ok: true, value: await work(self, ...args) };
    } catch (error) {
      return { ok: false, error: { name: error.code === 'ENOSPC' ? 'QuotaExceededError' : error.code === 'EACCES' || error.code === 'EPERM' ? 'NotAllowedError' : error.name, code: error.code, message: error.message, reason: error.reason } };
    }
  });
}
const listen = (name, work) => ipcMain.on(name, (event, ...args) => {
  const self = windows.get(event.sender.id);
  if (self && event.senderFrame === event.sender.mainFrame) work(self, ...args);
});

handle('pick-open', async ({ win }) => {
  const { filePaths: [file] } = await dialog.showOpenDialog(win, {
    properties: ['openFile'], filters: [{ name: '文件、試算表、簡報、PDF', extensions: OPENABLE }, { name: '所有檔案', extensions: ['*'] }],
  });
  if (!file) return null;
  const other = [...windows.values()].find((self) => self.path === file && self.win !== win);
  if (other) {
    other.win.show();
    return null;
  }
  files.allow(file);
  return files.read(file);
});
handle('pick-save', async (self, name, filters) => {
  const folder = self.path ? path.dirname(self.path) : app.getPath('documents');
  const { filePath } = await dialog.showSaveDialog(self.win, { defaultPath: path.join(folder, path.basename(name)), filters, properties: ['createDirectory', 'showOverwriteConfirmation'] });
  if (filePath) files.allow(filePath);
  return filePath || null;
});
handle('read', (_, file) => files.read(file));
handle('write', (_, file, data) => files.write(file, data));
handle('changed', (_, file, stamp) => files.changed(file, stamp));
handle('print', (_, data, name) => files.print(data, String(name)));
handle('fetch-remote', async (_, url) => {
  if (!/^https?:/.test(url)) throw new Error('只能抓網頁上的圖片');
  const response = await net.fetch(url, { credentials: 'omit' });
  const type = response.headers.get('Content-Type') ?? '';
  if (!response.ok || !/^(image|application\/octet-stream|binary)/.test(type)) throw new Error(`不是圖片（${response.status} ${type}）`);
  return { data: new Uint8Array(await response.arrayBuffer()), type };
});

listen('allow', (_, file) => files.allow(file));
listen('reveal', (_, file) => shell.showItemInFolder(file));
listen('ready', (self) => {
  self.ready = true;
  for (const [name, value] of self.queue.splice(0)) self.win.webContents.send('command', name, value);
});
listen('document', (self, { name, path: file, edited }) => {
  Object.assign(self, { name, path: file, edited: Boolean(edited) });
  self.win.setTitle(name);
  if (process.platform === 'darwin') self.win.setRepresentedFilename(file ?? '');
  self.win.setDocumentEdited(self.edited);
  if (file) app.addRecentDocument(file);
});
listen('close', (self) => {
  self.leaving = true;
  self.win.close();
});
listen('stay', () => { quitting = false; }); // 按了「取消」，不結束了

// ------------------------------------------------------------------ 選單

function menu() {
  const to = (name, value) => () => command(name, value);
  const blank = [
    { label: '新文件', accelerator: 'CmdOrCtrl+N', click: () => fresh('new-word') },
    { label: '新試算表', accelerator: 'CmdOrCtrl+Alt+N', click: () => fresh('new-cell') },
    { label: '新簡報', accelerator: 'CmdOrCtrl+Shift+N', click: () => fresh('new-slide') },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    {
      label: '文房',
      submenu: [
        { label: '關於文房', click: to('about') },
        { type: 'separator' },
        { label: '設定…', accelerator: 'CmdOrCtrl+,', click: to('settings') },
        { label: '用文房打開 Office 檔案…', click: () => askDefault(true) },
        { type: 'separator' },
        { role: 'services', label: '服務' },
        { type: 'separator' },
        { role: 'hide', label: '隱藏文房' },
        { role: 'hideOthers', label: '隱藏其他' },
        { role: 'unhide', label: '顯示全部' },
        { type: 'separator' },
        { role: 'quit', label: '結束文房' },
      ],
    },
    {
      label: '檔案',
      submenu: [
        ...blank,
        { type: 'separator' },
        { label: '打開…', accelerator: 'CmdOrCtrl+O', click: to('open') },
        { role: 'recentDocuments', label: '打開最近使用過的檔案', submenu: [{ role: 'clearRecentDocuments', label: '清除選單' }] },
        { label: '回到首頁', accelerator: 'CmdOrCtrl+Shift+H', click: to('home') },
        { type: 'separator' },
        { role: 'close', label: '關閉視窗' },
        { label: '存檔', accelerator: 'CmdOrCtrl+S', click: to('save') },
        { label: '另存新檔…', accelerator: 'CmdOrCtrl+Shift+S', click: to('save-as') },
        { label: '輸出成 PDF…', click: to('pdf') },
        { label: '在 Finder 顯示', click: () => current()?.path && shell.showItemInFolder(current().path) },
        { type: 'separator' },
        { label: '列印…', accelerator: 'CmdOrCtrl+P', click: to('print') },
      ],
    },
    {
      label: '編輯',
      submenu: [
        { label: '復原', accelerator: 'CmdOrCtrl+Z', click: to('undo') },
        { label: '重做', accelerator: 'CmdOrCtrl+Shift+Z', click: to('redo') },
        { type: 'separator' },
        { role: 'cut', label: '剪下' },
        { role: 'copy', label: '拷貝' },
        { role: 'paste', label: '貼上' },
        { role: 'selectAll', label: '全選' },
      ],
    },
    {
      label: '顯示方式',
      submenu: [
        { label: '深色或淺色', click: to('theme') },
        { type: 'separator' },
        { role: 'togglefullscreen', label: '進入或離開全螢幕' },
        ...(app.isPackaged ? [] : [{ role: 'toggleDevTools', label: '開發者工具' }]),
      ],
    },
    {
      role: 'windowMenu', label: '視窗',
      submenu: [
        { role: 'minimize', label: '縮到最小' },
        { role: 'zoom', label: '縮放' },
        { type: 'separator' },
        { role: 'front', label: '將所有視窗移至最前' },
      ],
    },
    {
      role: 'help', label: '輔助說明',
      submenu: [
        { label: '使用說明', click: () => shell.openExternal(`${SITE}#readme`) },
        { label: '檢查新版本', click: () => shell.openExternal(`${SITE}/releases/latest`) },
        { label: '回報問題', click: () => shell.openExternal(`${SITE}/issues`) },
      ],
    },
  ]));
  app.dock?.setMenu(Menu.buildFromTemplate(blank));
}

/** 開新文件：目前視窗是首頁就用它，不然開新視窗。 */
function fresh(name) {
  const self = current();
  if (self && self.name === '文房') return send(self, name);
  open().queue.push([name]);
}

/** 問要不要把文房設為 Office 檔案的預設程式。 */
async function askDefault(always) {
  if (process.platform !== 'darwin') return;
  const asked = path.join(app.getPath('userData'), 'asked-default');
  if (!always && await fs.access(asked).then(() => true, () => false)) return;
  await fs.writeFile(asked, '').catch(() => {});
  const { response } = await dialog.showMessageBox({
    type: 'question', message: '要用文房打開 Word、Excel 和 PowerPoint 檔案嗎？', detail: '設定之後，在 Finder 點兩下這些檔案就會用文房打開。之後也能在選單列的「文房」裡設定。',
    buttons: ['設為預設程式', '先不要'], defaultId: 0, cancelId: 1,
  });
  if (response !== 0) return;
  try {
    const result = await files.defaults('set', BUNDLE);
    if (result !== '0 failed') throw new Error(result);
    dialog.showMessageBox({ message: '設定好了。', detail: '在 Finder 點兩下 Word、Excel、PowerPoint 檔案，就會用文房打開。', buttons: ['好'] });
  } catch (error) {
    console.error(error);
    dialog.showMessageBox({ type: 'warning', message: '沒辦法自動設定。', detail: '請在 Finder 選一個 Word 檔，按 ⌘I，在「打開檔案的應用程式」選文房，再按「全部更改…」。', buttons: ['好'] });
  }
}

// ------------------------------------------------------------------ 開始

const waiting = process.argv.slice(app.isPackaged ? 1 : 2).filter((arg) => !arg.startsWith('-') && OPENABLE.includes(path.extname(arg).slice(1).toLowerCase())).map((arg) => path.resolve(arg));
app.on('open-file', (event, file) => {
  event.preventDefault();
  if (started) openPath(file);
  else waiting.push(file);
});
let started = false;

if (!app.requestSingleInstanceLock()) app.quit();
app.on('second-instance', () => (windows.size ? [...windows.values()].at(-1).win.show() : open()));

app.whenReady().then(async () => {
  await files.load();
  try {
    size = JSON.parse(await fs.readFile(stateFile(), 'utf8'));
  } catch { /* 用預設大小 */ }
  serve();
  menu();
  started = true;
  if (waiting.length) for (const file of waiting.splice(0)) await openPath(file);
  else open();
  if (!process.env.WENFANG_TEST) setTimeout(() => askDefault(false), 2500);
});

app.on('activate', () => { if (!windows.size) open(); });
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
app.on('before-quit', () => { quitting = true; });

module.exports = { open, openPath, windows, command };
