// 網頁和 Mac 之間的橋。只給 app 自己的頁面用（app/files.js、app/main.js），編輯器的 iframe 拿不到。
//
// 頁面不能要求讀寫任意檔案：主程式只接受使用者自己選過、拖進來或從 Finder 打開的路徑（files.js 的 allowed）。

const { contextBridge, ipcRenderer, webUtils } = require('electron');

const call = async (name, ...args) => {
  const { ok, value, error } = await ipcRenderer.invoke(name, ...args);
  if (ok) return value;
  throw Object.assign(new Error(error.message), error);
};

contextBridge.exposeInMainWorld('wenfang', {
  userName: process.argv.find((arg) => arg.startsWith('--user-name='))?.slice(12) ?? '',

  pickOpen: (exts) => call('pick-open', exts),
  pickSave: (name, filters) => call('pick-save', name, filters),
  read: (path) => call('read', path),
  write: (path, data, stamp) => call('write', path, data, stamp),
  changed: (path, stamp) => call('changed', path, stamp),
  /** 拖進來的檔案在哪裡。File 物件一定來自使用者的動作，所以可以放心讓主程式放行。 */
  pathOf: (file) => {
    const path = webUtils.getPathForFile(file);
    if (path) ipcRenderer.send('allow', path);
    return path;
  },
  reveal: (path) => ipcRenderer.send('reveal', path),
  print: (data, name) => call('print', data, name),
  fetchRemote: (url) => call('fetch-remote', url),

  /** 視窗標題、紅綠燈旁的「已修改」圓點、最近使用過的檔案 */
  setDocument: (state) => ipcRenderer.send('document', state),
  close: () => ipcRenderer.send('close'),
  stay: () => ipcRenderer.send('stay'),
  ready: () => ipcRenderer.send('ready'),

  onCommand: (listener) => ipcRenderer.on('command', (_, name, value) => listener(name, value)),
  onFullScreen: (listener) => ipcRenderer.on('full-screen', (_, full) => listener(full)),
});
