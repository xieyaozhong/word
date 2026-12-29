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
    if (!navigator.serviceWorker) throw new Error('這個瀏覽器（或無痕視窗）不能執行編輯器');
    const registration = await navigator.serviceWorker.register(new URL('../sw.js', import.meta.url), { updateViaCache: 'none' });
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
 * @param {'word'|'cell'|'slide'|'pdf'|'diagram'} kind
 * @param {(loaded: number, total: number) => void} [onProgress]
 * @param {number} [lanes]  同時下載幾個
 */
export async function engineReady(kind, onProgress, lanes = 8) {
  await startWorker();
  if (LOCAL) return;
  const response = await fetch(`${ENGINE_URL}warm.json`).catch((error) => { throw Object.assign(error, { offline: true }); });
  if (!response.ok) return;
  const lists = await response.json(); // { common: [[路徑, 下載大小, 解開後大小], …], word: … }
  const cache = await caches.open(`engine-${ENGINE_ID}`);
  const have = new Set((await cache.keys()).map(({ url }) => url));
  const missing = [...lists.common, ...lists[kind] ?? []].filter(([path]) => !have.has(ENGINE_URL + path));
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
  } catch { /* 沒有 localStorage 時用預設 */ }
}

export class Editor {
  /**
   * @param {object} o
   * @param {HTMLElement} o.holder
   * @param {{ name: string, data: Uint8Array, ext?: string, media?: object }} o.file
   * @param {import('./convert.js').Converter} o.converter
   * @param {{ name: string, dark: boolean, compact: boolean }} o.settings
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
      this.ready = false;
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
      setEditorTheme(settings.dark);

      const slot = document.createElement('div');
      slot.id = `editor-${key}`;
      holder.replaceChildren(slot);
      const { view } = this;
      this.pending = null;
      this.api = new DocsAPI.DocEditor(slot.id, {
        width: '100%', height: '100%', type: 'desktop', documentType: this.kind,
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
            zoom: this.kind === 'slide' ? -1 : settings.small ? -2 : 100, // -1：整頁，-2：頁寬
            compactToolbar: settings.compact, hideRightMenu: settings.compact, hideRulers: settings.small, hideNotes: settings.small, anonymous: { request: false }, uiTheme: settings.dark ? 'theme-night' : 'theme-white',
            features: { featuresTips: false, tabStyle: { mode: 'line', change: true }, tabBackground: { mode: 'header', change: true } },
          },
        },
        events: {
          onDocumentReady: () => {
            this.ready = true;
            if (settings.small) this.sdk.ShowThumbnails?.(false);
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

  /** 收好正在輸入的儲存格。 */
  flush() {
    this.sdk.asc_closeCellEditor?.();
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
   * @returns {Promise<Uint8Array>}
   */
  async export(ext = saveExt(this.ext)) {
    if (this.kind === 'pdf' || ext === 'pdf' || this.kind === 'diagram') return this.#ask(ext);
    const { data, media } = this.snapshot();
    const files = await this.converter.convert({
      from: 'Editor.bin', files: { ...media, 'Editor.bin': data }, to: `output.${ext}`,
      params: { formatTo: CODES[ext], noBase64: false, savePassword: this.server.password },
    });
    return files[`output.${ext}`];
  }

  /** 請編輯器自己匯出（PDF 要由它排版）。試算表會先問範圍和縮放；按取消時丟出 AbortError。 */
  async #ask(ext) {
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
    this.frame?.contentWindow?.Common?.UI?.Themes?.setTheme(dark ? 'theme-night' : 'theme-white');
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
    editor = await Editor.open({ holder, file, converter, settings: { ...settings, compact: true }, download, onSave: async () => {}, onChange() {}, onError: console.warn });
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
