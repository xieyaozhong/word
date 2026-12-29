// 在頁面裡打開編輯器。
//
// 編輯器是 ONLYOFFICE（engine/），放在同網域的 iframe 裡。開檔走它公開的 DocsAPI；
// 存檔、縮圖、備份直接向 iframe 裡的編輯器要資料，畫面才不會跳出等待視窗。

import { ENGINE_ID } from './engine-id.js';
import { CODES, extOf, isViewOnly, kindOf, saveExt } from './formats.js';
import { DocServer } from './server.js';

export const ENGINE_URL = new URL(`../engine/${ENGINE_ID}/`, import.meta.url).href;

const LOCAL = location.protocol === 'app:'; // Mac app：引擎就在 app 裡

let worker = null;

/** service worker 是編輯器的「網路」，沒有它就開不了檔。 */
function startWorker() {
  worker ??= (async () => {
    if (!navigator.serviceWorker) throw Object.assign(new Error('這個瀏覽器（或無痕視窗）不能執行編輯器'), { unsupported: true });
    const registering = navigator.serviceWorker.register(new URL('../sw.js', import.meta.url), { updateViaCache: 'none' });
    if (navigator.serviceWorker.controller) { // 已經接手這一頁就能用了。不等 register()：網路很慢的時候，它會卡在檢查新版本
      registering.catch(() => {});
      return;
    }
    const registration = await registering;
    await navigator.serviceWorker.ready;
    if (navigator.serviceWorker.controller) return;
    // 第一次來，或按了「強制重新整理」：請它接手這一頁
    const taken = new Promise((resolve) => navigator.serviceWorker.addEventListener('controllerchange', resolve, { once: true }));
    registration.active.postMessage('claim');
    await Promise.race([taken, new Promise((resolve) => setTimeout(resolve, 3000))]);
  })();
  worker.catch(() => { worker = null; });
  return worker;
}

/**
 * 準備好開某一種檔案要用的程式。第一次要下載，之後都在快取裡。
 * @param {string|string[]} kinds  清單的名字，見 tools/engine/warm.py
 * @param {(loaded: number, total: number) => void} [onProgress]
 * @param {number} [lanes]  同時下載幾個
 */
export async function engineReady(kinds, onProgress, lanes = 8) {
  await startWorker();
  if (LOCAL) return;
  const response = await fetch(`${ENGINE_URL}warm.json`).catch((error) => { throw Object.assign(error, { offline: true }); });
  if (!response.ok) return;
  const lists = await response.json(); // { word: [[路徑, 下載大小, 解開後大小], …], … }
  const cache = await caches.open(`engine-${ENGINE_ID}`);
  const have = new Set((await cache.keys()).map(({ url }) => url));
  const wanted = new Map([].concat(kinds).flatMap((kind) => lists[kind] ?? []).map((file) => [file[0], file]));
  const missing = [...wanted.values()].filter(([path]) => !have.has(ENGINE_URL + path));
  const total = missing.reduce((sum, [, size]) => sum + size, 0);
  if (!total) return;
  const report = () => onProgress?.(missing.reduce((sum, [path]) => sum + (downloads.get(path)?.loaded ?? 0), 0), total);
  const queue = missing.values();
  await Promise.all(Array.from({ length: lanes }, async () => {
    for (const [path, size, full] of queue) {
      await download(path, size, full, report).catch(() => download(path, size, full, report)).catch((error) => {
        if (error instanceof TypeError) throw Object.assign(error, { offline: true }); // 連不上網路
        console.warn('先跳過', path, error); // 編輯器需要時會再下載
      });
    }
  }));
}

const downloads = new Map(); // 正在下載或下載過的檔案：路徑 → { loaded, done, listeners }

/** 下載一個引擎檔（service worker 會存進快取）。同一個檔案同時只下載一次。 */
function download(path, size, full, report) {
  let item = downloads.get(path);
  if (!item) {
    item = { loaded: 0, listeners: new Set() };
    downloads.set(path, item);
    item.done = (async () => {
      const response = await fetch(ENGINE_URL + path);
      if (!response.ok) throw new Error(`HTTP ${response.status} ${path}`);
      const reader = response.body.getReader();
      for (let part; !(part = await reader.read()).done;) {
        item.loaded += part.value.length * size / full;
        for (const listener of item.listeners) listener();
      }
    })();
    item.done.catch(() => downloads.delete(path));
  }
  item.listeners.add(report);
  return item.done;
}

let api = null;

function loadApi() {
  api ??= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = `${ENGINE_URL}web-apps/apps/api/documents/api.js`;
    script.onload = () => resolve(window.DocsAPI);
    script.onerror = () => {
      api = null;
      reject(new Error('載入不了編輯器。請檢查網路後再試一次。'));
    };
    document.head.append(script);
  });
  return api;
}

/** PDF 裡有沒有 ONLYOFFICE 的表單（有的話要用文件編輯器開）。 */
function isPdfForm(data) {
  const head = new TextDecoder('latin1').decode(data.subarray(0, 4096));
  return head.includes('%\xCD\xCA\xD2\xA9\r') && head.includes('ONLYOFFICEFORM');
}

/** 編輯器的配色存在 localStorage，要在它載入之前寫好。 */
export function setEditorTheme(dark) {
  try {
    localStorage.setItem('ui-theme-id', dark ? 'theme-night' : 'theme-white');
    localStorage.removeItem('ui-theme');
    localStorage.setItem('mobile-ui-theme-client', JSON.stringify(dark ? { id: 'theme-dark', type: 'dark' } : { id: 'theme-light', type: 'light' }));
  } catch { /* 沒有 localStorage 時用預設 */ }
}

export class Editor {
  /**
   * @param {object} o
   * @param {HTMLElement} o.holder
   * @param {{ name: string, data: Uint8Array, ext?: string, media?: object, password?: string }} o.file
   * @param {import('./convert.js').Converter} o.converter
   * @param {{ name: string, dark: boolean, compact: boolean, small: boolean, narrow: boolean, touch: boolean }} o.settings  small：手機的寬度；narrow：平板直拿的寬度
   * @param {() => Promise<void>} o.onSave     使用者按了存檔
   * @param {() => void} [o.onSaveAs]          使用者按了 ⇧⌘S
   * @param {() => void} [o.onPassword]        密碼變了
   * @param {(changed: boolean) => void} o.onChange
   * @param {(error: Error) => void} o.onError 開啟之後才出的錯
   * @param {() => void} [o.onPrompt]          編輯器需要使用者回答（密碼、編碼）
   * @param {(url: string) => Promise<object>} o.download
   * @param {AbortSignal} [o.signal]           不等了
   */
  static async open(o) {
    const editor = new Editor();
    await editor.#open(o);
    return editor;
  }

  #open({ holder, file, converter, settings, onSave, onSaveAs, onPassword, onChange, onError, onPrompt, download, signal }) {
    return loadApi().then((DocsAPI) => new Promise((resolve, reject) => {
      signal?.throwIfAborted();
      signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
      const ext = extOf(file.name);
      this.name = file.name;
      this.ext = ext;
      this.kind = kindOf(ext);
      this.converter = converter;
      this.view = isViewOnly(ext);
      this.touch = Boolean(settings.touch) && ['word', 'cell', 'slide'].includes(this.kind); // 手指用的畫面
      this.ready = false;
      this.typing = false; // 正在儲存格裡輸入
      this.activity = 0;
      const key = crypto.randomUUID().replaceAll('-', '');
      this.server = new DocServer({
        key, ext: file.ext ?? ext, data: file.data, media: file.media, converter, download,
        version: `${DocsAPI.DocEditor.version()}-${this.#build(DocsAPI)}`,
        onSave, onPassword,
        snapshot: () => this.snapshot(),
        toHtml: () => this.sdk.asc_nativeGetHtml(),
        render: (bin, media) => render({ name: file.name, data: bin, media, ext: 'bin' }, { converter, settings, download }),
      });
      this.server.password = file.password;
      setEditorTheme(settings.dark);

      const slot = document.createElement('div');
      slot.id = `editor-${key}`;
      holder.replaceChildren(slot);
      const { view } = this;
      this.pending = null;
      this.api = new DocsAPI.DocEditor(slot.id, {
        width: '100%', height: '100%', type: this.touch ? 'mobile' : 'desktop', documentType: this.kind,
        document: {
          key, title: file.name, fileType: ext === 'md' || file.ext === 'bin' ? saveExt(ext) : ext,
          url: `${ENGINE_URL}cache/files/${key}/origin.${ext}`, // 編輯器規定要有；實際的內容由 DocServer 給
          isForm: this.kind === 'pdf' ? isPdfForm(file.data) : undefined,
          permissions: { edit: !view, review: !view, comment: !view, fillForms: !view, download: true, print: true, copy: true, protect: true, chat: false },
        },
        editorConfig: {
          mode: view ? 'view' : 'edit', lang: 'zh-TW', region: 'zh-TW',
          user: { id: 'me', name: settings.name },
          coEditing: { mode: 'strict', change: false }, // 單人使用：按下存檔才算存檔
          customization: {
            forcesave: true, autosave: false, about: true, feedback: false, help: false, suggestFeature: false, goback: false, plugins: false,
            macros: true, macrosMode: 'warn', mentionShare: false, compatibleFeatures: false, unit: 'cm', compactHeader: true, toolbarHideFileName: true,
            zoom: this.kind === 'slide' ? -1 : settings.small || (settings.narrow && this.kind !== 'cell') ? -2 : 100, // -1：整頁，-2：頁寬
            compactToolbar: settings.compact, hideRightMenu: settings.compact || settings.narrow, hideRulers: settings.small, hideNotes: settings.small, anonymous: { request: false }, uiTheme: settings.dark ? 'theme-night' : 'theme-white',
            mobile: { forceView: false, disableForceDesktop: true },
            features: { featuresTips: false, tabStyle: { mode: 'line', change: true }, tabBackground: { mode: 'header', change: true } },
          },
        },
        events: {
          onDocumentReady: () => {
            this.ready = true;
            if (settings.small && !this.touch) this.sdk.ShowThumbnails?.(false);
            this.#watch(onSaveAs);
            resolve();
          },
          onUserActionRequired: () => onPrompt?.(),
          onDocumentStateChange: ({ data }) => {
            if (this.ready) onChange(data);
          },
          onDownloadAs: async ({ data }) => {
            const job = this.pending;
            this.pending = null;
            try {
              const response = await fetch(data.url);
              if (!response.ok) throw new Error(`HTTP ${response.status}`);
              job?.resolve(new Uint8Array(await response.arrayBuffer()));
            } catch (error) {
              job?.reject(error);
            }
          },
          onError: ({ data }) => {
            const error = Object.assign(new Error(data.errorDescription || `編輯器錯誤 ${data.errorCode}`), { code: data.errorCode, cause: this.server?.failure });
            this.pending?.reject(error);
            this.pending = null;
            if (this.ready) onError(error);
            else reject(error);
          },
        },
      });
      this.frame = holder.querySelector('iframe');
    })).catch((error) => {
      this.close();
      throw error;
    });
  }

  #build() {
    // api.js 會把版本寫進編輯器網址（_dc=10.0.0-169）；這裡只是告訴編輯器伺服器和它同版
    return 169;
  }

  /** iframe 裡的編輯器物件（sdkjs）。 */
  get sdk() {
    const page = this.frame?.contentWindow;
    return page?.Asc?.editor ?? page?.editor;
  }

  // 記下使用者有沒有動作：沒有動作，內容就不會變
  #watch(onSaveAs) {
    const page = this.frame.contentWindow;
    page.addEventListener('keydown', (event) => { // 編輯器的「另存」只會下載，換成我們的
      if (!onSaveAs || !(event.metaKey || event.ctrlKey) || !event.shiftKey || event.altKey || event.code !== 'KeyS') return;
      event.preventDefault();
      event.stopImmediatePropagation();
      onSaveAs();
    }, true);
    const count = () => { this.activity += 1; };
    for (const type of ['keydown', 'pointerdown', 'pointerup', 'input', 'compositionend', 'paste', 'drop']) page.addEventListener(type, count, { capture: true, passive: true });
    if (this.kind === 'slide') this.#watchPresenter(page);
    if (this.kind === 'cell') this.sdk.asc_registerCallback('asc_onEditCell', (state) => { this.typing = state !== page.Asc.c_oAscCellEditorState.editEnd; });
  }

  // 關掉簡報者檢視的視窗，主畫面的放映也要跟著結束。瀏覽器關窗時不一定會通知編輯器，所以自己看著。
  #watchPresenter(page) {
    const { sdk } = this;
    const { open } = page;
    page.open = (...args) => {
      const presenter = open.apply(page, args);
      if (!presenter || !String(args[0]).startsWith('index.reporter.html')) return presenter;
      let ended = false;
      const end = () => { ended = true; };
      sdk.asc_registerCallback('asc_onEndDemonstration', end);
      const timer = page.setInterval(() => {
        if (!ended && !presenter.closed) return;
        page.clearInterval(timer);
        sdk.asc_unregisterCallback('asc_onEndDemonstration', end);
        if (!ended) sdk.EndDemonstration();
      }, 300);
      return presenter;
    };
  }

  /** 內容的「版本」。兩次相同就表示中間沒有改過。 */
  stamp() {
    return this.activity;
  }

  /** 有沒有還沒交給 onSave 的修改。 */
  get modified() {
    return Boolean(this.sdk?.isDocumentModified?.());
  }

  /** 收好正在輸入的儲存格。傳回本來是不是正在輸入。 */
  flush() {
    const { typing } = this;
    if (typing) this.sdk.asc_closeCellEditor();
    return typing;
  }

  /** 目前的密碼；沒有就是 undefined。 */
  get password() {
    return this.server?.password;
  }

  /** 手指操作的文件編輯器有兩種檢視：配合螢幕寬度重排，或照紙張排。 */
  get pageView() {
    const view = this.frame?.contentWindow.wenfangView;
    return view?.available ? { whole: !view.mobile, toggle: () => this.frame.contentWindow.wenfangView.toggle() } : null;
  }

  /** 有幾張工作表。 */
  get sheets() {
    return this.kind === 'cell' ? this.sdk.asc_getWorksheetsCount() : 1;
  }

  /** 手機轉成橫的再轉回來，文件會停在橫的時候的大小，兩邊就看不到了：重新配合螢幕寬度。 */
  refit() {
    if (this.touch && this.kind === 'word') this.sdk?.zoomFitToWidth?.();
  }

  /** 把正在打字的地方捲進畫面（鍵盤跳出來之後）。 */
  reveal() {
    this.sdk?.scrollToTarget?.();
  }

  /** 剛開檔時不要跳出螢幕鍵盤，使用者碰到編輯畫面才要。編輯器開好以後會自己抓焦點，時間早晚不一定，所以先不讓它抓。 */
  rest() {
    const page = this.frame.contentWindow;
    const field = page.document.getElementById('area_id');
    if (!field) return;
    const types = ['pointerdown', 'touchstart', 'mousedown', 'keydown'];
    const wake = ({ type }) => {
      for (const name of types) page.removeEventListener(name, wake, true);
      delete field.focus;
      if (type === 'keydown') field.focus(); // 外接鍵盤
      else if (page.document.activeElement?.id === 'editor_sdk') page.document.activeElement.blur(); // 焦點停在這裡的話，編輯器點了也不會再抓
    };
    for (const name of types) page.addEventListener(name, wake, true);
    this.unfocus();
    field.focus = () => {};
  }

  /** 放開輸入焦點，收起鍵盤。編輯器一失去焦點就會自己搶回來，所以這時先不讓它搶。 */
  unfocus() {
    const { sdk, frame } = this;
    const field = frame?.contentDocument?.activeElement;
    if (!field?.matches('input, textarea, [contenteditable]')) return;
    if (sdk) sdk.asc_enableKeyEvents = () => {};
    frame.contentWindow.focus(); // 剛按過編輯器外面的按鈕時，WebKit 要先把焦點移回來，blur 才有用
    field.blur();
    if (sdk) delete sdk.asc_enableKeyEvents;
  }

  focus() {
    this.frame.focus();
    this.frame.contentWindow.focus();
    this.sdk.asc_enableKeyEvents?.(true);
  }

  undo() {
    this.#history('undo', 'Undo');
  }

  redo() {
    this.#history('redo', 'Redo');
  }

  #history(command, name) {
    const page = this.frame.contentDocument;
    const field = page.activeElement;
    // 游標在對話框的輸入欄裡，就復原輸入欄；否則復原文件
    if (field?.matches('input:not([type=button]), textarea:not(#area_id)') && field.offsetParent) return page.execCommand(command);
    this.activity += 1;
    (this.sdk[`asc_${name}`] ?? this.sdk[name]).call(this.sdk);
  }

  /** 和按下編輯器的「儲存」一樣：會先收好正在輸入的內容，再呼叫 onSave。 */
  requestSave() {
    this.sdk.asc_Save();
  }

  /** 目前的內容，編輯器自己的格式。用在備份：不影響畫面。 */
  snapshot() {
    return { data: new TextEncoder().encode(this.sdk.asc_nativeGetFile()), media: this.server.media };
  }

  /**
   * 目前的內容，轉成指定格式。
   * @param {string} ext
   * @param {boolean} [everything]  試算表做成 PDF 時，要不要包含全部的工作表（手指操作的畫面才用；完整的畫面會自己問）
   * @returns {Promise<Uint8Array>}
   */
  async export(ext = saveExt(this.ext), everything) {
    if (this.kind === 'pdf' || ext === 'pdf' || this.kind === 'diagram') return this.#ask(ext, everything);
    const { data, media } = this.snapshot();
    const files = await this.converter.convert({
      from: 'Editor.bin', files: { ...media, 'Editor.bin': data }, to: `output.${ext}`,
      params: { formatTo: CODES[ext], noBase64: false, savePassword: this.server.password },
    });
    return files[`output.${ext}`];
  }

  /** 請手指操作的編輯器匯出。它沒有匯出的視窗，所以直接向引擎要。 */
  #askTouch(ext, everything) {
    const { sdk } = this;
    const { Asc } = this.frame.contentWindow;
    const options = new Asc.asc_CDownloadOptions(CODES[ext], true);
    options.asc_setIsSaveAs(true);
    if (this.kind === 'cell') {
      const range = new Asc.asc_CAdjustPrint();
      range.asc_setPrintType(everything ? Asc.c_oAscPrintType.EntireWorkbook : Asc.c_oAscPrintType.ActiveSheets);
      options.asc_setAdvancedOptions(range);
    }
    return new Promise((resolve, reject) => {
      const stop = () => {
        sdk.asc_unregisterCallback('asc_onDownloadUrl', done);
        sdk.asc_unregisterCallback('asc_onError', failed);
      };
      const done = (url) => {
        stop();
        fetch(url).then(async (response) => {
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          resolve(new Uint8Array(await response.arrayBuffer()));
        }).catch(reject);
      };
      const failed = (code) => {
        stop();
        reject(new Error(`編輯器錯誤 ${code}`));
      };
      sdk.asc_registerCallback('asc_onDownloadUrl', done);
      sdk.asc_registerCallback('asc_onError', failed);
      sdk.asc_DownloadAs(options);
    });
  }

  /** 請編輯器自己匯出（PDF 要由它排版）。試算表會先問範圍和縮放；按取消時丟出 AbortError。 */
  async #ask(ext, everything) {
    if (this.touch) return this.#askTouch(ext, everything);
    // 試算表的列印設定比主畫面晚載入
    for (let i = 0; this.kind === 'cell' && typeof this.frame.contentWindow.SSE?.Views?.PrintSettings !== 'function' && i < 100; i++) await new Promise((next) => setTimeout(next, 100));
    this.pending?.reject(new DOMException('改做另一次匯出', 'AbortError'));
    return new Promise((resolve, reject) => {
      const job = { resolve, reject };
      this.pending = job;
      const before = this.server.requests;
      this.api.downloadAs(ext);
      if (this.kind !== 'cell') return;
      let seen = false;
      const timer = setInterval(() => {
        const open = this.frame?.contentDocument?.querySelector('.asc-window.modal');
        if (open && !open.querySelector('.loadmask')) seen = true;
        if (this.pending !== job || this.server.requests > before) return clearInterval(timer);
        if (!seen || open) return;
        clearInterval(timer);
        setTimeout(() => {
          if (this.pending !== job || this.server.requests > before) return;
          this.pending = null;
          reject(new DOMException('取消了', 'AbortError'));
        }, 600);
      }, 150);
    });
  }

  /** 打開列印畫面（預覽、頁數、紙張）。 */
  print() {
    this.frame.contentWindow.Common.NotificationCenter.trigger('file:print');
  }

  /** 換亮色或暗色，不用重開。 */
  setDark(dark) {
    setEditorTheme(dark);
    const page = this.frame?.contentWindow;
    if (this.touch) page?.wenfangTheme?.(dark);
    else page?.Common?.UI?.Themes?.setTheme(dark ? 'theme-night' : 'theme-white');
  }

  /** 目前畫面上的那一頁，縮小後放在「最近的檔案」。 */
  async thumbnail(size = 448) {
    const page = this.frame?.contentDocument;
    const canvas = page?.querySelector(this.kind === 'cell' ? '#ws-canvas' : '#id_viewer');
    if (!canvas?.width || !canvas.height) return null;
    const box = this.kind === 'cell' ? { x: 0, y: 0, width: canvas.width, height: Math.min(canvas.height, canvas.width * 0.66) } : findPage(canvas);
    if (!box) return null;
    const scale = Math.min(size / box.width, size * 0.66 / box.height, 1);
    const small = document.createElement('canvas');
    small.width = Math.round(box.width * scale);
    small.height = Math.round(box.height * scale);
    const pen = small.getContext('2d');
    pen.imageSmoothingQuality = 'high';
    pen.fillStyle = '#fff';
    pen.fillRect(0, 0, small.width, small.height);
    pen.drawImage(canvas, box.x, box.y, box.width, box.height, 0, 0, small.width, small.height);
    return new Promise((resolve) => small.toBlob(resolve, 'image/webp', 0.82));
  }

  close() {
    try { // 正在打字的輸入欄直接拿掉的話，iPad 的鍵盤會一直留在畫面上
      this.unfocus();
    } catch { /* 已經不在了 */ }
    this.api?.destroyEditor();
    this.api = null;
    this.frame = null;
    this.server?.close();
  }
}

/** 在看不見的地方另開一個編輯器來排版，做成 PDF。 */
async function render(file, { converter, settings, download }) {
  const holder = document.createElement('div');
  holder.style.cssText = 'position: fixed; left: -4000px; top: 0; width: 1200px; height: 900px;';
  document.body.append(holder);
  let editor;
  try {
    editor = await Editor.open({ holder, file, converter, settings: { ...settings, compact: true, touch: false }, download, onSave: async () => {}, onChange() {}, onError: console.warn });
    const pages = editor.export('pdf');
    if (editor.kind === 'cell') { // 會問範圍和縮放：用預設的
      for (let i = 0, button; !button && i < 100; i++) {
        await new Promise((next) => setTimeout(next, 100));
        button = editor.frame.contentDocument.querySelector('.asc-window.modal .btn.primary');
        button?.click();
      }
    }
    return await pages;
  } finally {
    editor?.close();
    holder.remove();
  }
}

/** 畫布上紙張的範圍：從左右兩邊往中間找，碰到不是背景色的地方就是紙邊。 */
function findPage(canvas) {
  const { width, height } = canvas;
  // 畫在小畫布上再讀，不影響編輯器自己的畫布
  const copy = document.createElement('canvas');
  copy.width = width;
  copy.height = height;
  const pen = copy.getContext('2d', { willReadFrequently: true });
  pen.drawImage(canvas, 0, 0);
  const middle = Math.round(height * 0.45);
  const row = pen.getImageData(0, middle, width, 1).data;
  const back = row.slice(8, 12);
  const outside = (data, i) => Math.abs(data[i] - back[0]) + Math.abs(data[i + 1] - back[1]) + Math.abs(data[i + 2] - back[2]) + Math.abs(data[i + 3] - back[3]) < 12;
  let left = 2, right = width - 3;
  while (left < width && outside(row, left * 4)) left += 1;
  while (right > left && outside(row, right * 4)) right -= 1;
  if (right - left < 60) return null;
  const column = pen.getImageData(Math.min(left + 6, width - 1), 0, 1, height).data;
  let top = middle, bottom = middle;
  while (top > 0 && !outside(column, (top - 1) * 4)) top -= 1;
  while (bottom < height && !outside(column, bottom * 4)) bottom += 1;
  return { x: left + 1, y: top + 1, width: right - left - 1, height: Math.min(bottom - top - 2, (right - left) * 1.414) };
}
