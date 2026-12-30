// 一份開著的文件，在編輯器眼中的「文件伺服器」。
//
// ONLYOFFICE 的編輯器原本要連到伺服器：伺服器負責轉檔、保管圖片、確認存檔。這裡在頁面裡
// 扮演那個伺服器，使用者只有一位，轉檔交給 convert.js（WebAssembly）。訊息的格式照官方伺服器
// （ONLYOFFICE/server 的 DocsCoServer.js、canvasservice.js，10.0 版）。
//
// 整體作法參考 JmiCast/officelocal 的 doc-session.js（AGPL-3.0）；這裡另外支援密碼、PDF 編輯、
// 比較與合併文件、貼上網路圖片。

import { CODES, extOfCode, imageExt, mimeOf } from './formats.js';

const FORMAT_CANVAS = 0x2000; // 「編輯器自己的格式」
const FORMAT_IMAGES = 0x400;
const LICENSE_OK = 3;
const SaveType = { PartStart: 0, Part: 1, Complete: 2, CompleteAll: 3 };
const NeedParams = 89, NeedPassword = 90, WrongPassword = 91;
const ERROR_CONVERT = -80, ERROR_UPLOAD_URL = -104;

const json = (body) => ({ headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const errorCode = (error) => (error.exitCode >= 80 && error.exitCode <= 95 ? -error.exitCode : ERROR_CONVERT);

// 純文字與 csv 的編碼：編輯器傳來的是編號（sdkjs 的 c_oAscEncodings 裡的位置）
const ENCODINGS = ['iso-8859-6', '', 'windows-1256', 'iso-8859-4', 'iso-8859-13', '', 'windows-1257', 'iso-8859-14', 'iso-8859-5', 'koi8-r', 'koi8-u',
  'x-mac-cyrillic', '', 'ibm866', 'windows-1251', '', 'windows-1250', 'big5', 'gb18030', 'iso-8859-2', 'iso-8859-7', '', '', 'windows-1253', 'iso-8859-8', '',
  'windows-1255', 'shift_jis', 'euc-kr', 'euc-kr', '', '', 'windows-874', 'iso-8859-3', 'windows-1254', '', 'windows-1254', 'windows-1252', 'iso-8859-15', '', '',
  '', '', '', 'windows-1252', 'windows-1258', 'utf-8', '', 'utf-16le', 'utf-16be', '', '', 'euc-jp'];
const UTF8 = 46;

function toUtf8(data, encoding) {
  if (encoding === UTF8 || !ENCODINGS[encoding]) return null;
  return new TextEncoder().encode(new TextDecoder(ENCODINGS[encoding]).decode(data));
}

const TEXT = ['txt', 'csv', 'tsv', 'md'];
const AS_IS = ['pdf', 'xps', 'oxps', 'djvu']; // 編輯器自己會讀，不用轉檔
const LCID = 1028; // zh-TW，和 editor.js 給編輯器的語言一樣

// 純文字和 csv 沒寫自己的編碼。能確定的就直接開，不確定才讓使用者選。
function guessText(ext, data) {
  if (!TEXT.includes(ext)) return {};
  const fits = (name, bytes = data) => {
    try {
      return new TextDecoder(name, { fatal: true }).decode(bytes);
    } catch {
      return null;
    }
  };
  let text = null, codepage;
  if (data[0] === 0xff && data[1] === 0xfe) [text, codepage] = [fits('utf-16le'), 48];
  else if (data[0] === 0xfe && data[1] === 0xff) [text, codepage] = [fits('utf-16be'), 49];
  else if ((text = fits('utf-8')) !== null) codepage = UTF8;
  else if ((text = fits('big5')) !== null) codepage = 17;
  if (text === null) return {};
  if (ext === 'txt' || ext === 'md') return { codepage };
  const lines = text.split(/\r?\n/, 20).filter(Boolean);
  const count = (mark) => Math.min(...lines.map((line) => line.split(mark).length - 1));
  const [delimiter, times] = [[4, count(',')], [1, count('\t')], [2, count(';')]].sort((a, b) => b[1] - a[1])[0];
  return times > 0 ? { codepage, delimiter } : {};
}

export class DocServer {
  /**
   * @param {object} o
   * @param {string} o.key       文件代號（給編輯器的 document.key）
   * @param {string} o.ext       檔案格式；'bin' 表示已經是編輯器自己的格式（從備份還原）
   * @param {Uint8Array} o.data
   * @param {Record<string, Uint8Array>} [o.media]  隨 'bin' 一起的圖片
   * @param {object} o.converter
   * @param {string} o.version   編輯器版本
   * @param {() => Promise<void>} o.onSave       使用者在編輯器裡按了存檔
   * @param {() => void} [o.onPassword]          設定、更改或移除了密碼（編輯器會先存檔才告訴我們密碼，所以要再存一次）
   * @param {() => { data: Uint8Array, media: object }} o.snapshot  目前的內容，編輯器自己的格式
   * @param {() => number[]} o.glyphs            文件用到中文字型的哪幾份（tools/engine/parts.py）
   * @param {(data: Uint8Array, media: object) => Promise<Uint8Array>} o.render  把編輯器格式的內容排版成 PDF
   * @param {() => string} o.toHtml              目前的內容，網頁格式
   * @param {(url: string) => Promise<{ data: Uint8Array, type: string }>} o.download  抓網路上的圖片
   */
  constructor({ key, ext, data, media = {}, converter, version, onSave, onPassword, snapshot, glyphs, render, toHtml, download }) {
    Object.assign(this, { key, ext, data, converter, version, onSave, onPassword, snapshot, glyphs, render, toHtml, download });
    this.password = undefined;     // 目前的密碼：開檔時輸入的，或在「保護」裡設定的
    this.files = new Map();        // cache/files/<key>/ 底下的檔案
    this.downloadNames = new Map();
    this.parts = new Map();
    this.locks = {};
    this.changes = 0;
    this.count = 0;
    this.requests = 0;             // 編輯器要求過幾次轉檔
    this.socket = null;            // 編輯器的連線
    this.viewers = new Set();      // 簡報者檢視是另一個視窗，會用自己的連線來看同一份文件
    this.user = null;
    for (const [name, bytes] of Object.entries(media)) this.files.set(name, bytes);
    this.channel = new BroadcastChannel('wenfang:' + key);
    this.channel.onmessage = ({ data: message }) => this.#receive(message);
  }

  close() {
    this.#post({ to: 'socket', socket: this.socket, type: 'disconnect' });
    this.closed = true;
    this.channel.close();
    this.files.clear();
    this.parts.clear();
  }

  #post(message) {
    if (!this.closed) this.channel.postMessage(message); // 關掉之後，還在進行的轉檔不用再回報
  }

  /** 目前文件用到的圖片，轉檔時要一起給。 */
  get media() {
    return Object.fromEntries([...this.files].filter(([path]) => path.startsWith('media/')));
  }

  async #receive(message) {
    if (message?.to !== 'server') return;
    if (message.kind === 'socket') return this.#onSocket(message);
    let reply;
    try {
      reply = await this.#onRequest(message);
    } catch (error) {
      console.error('[文件伺服器]', error);
      reply = { status: 500, body: String(error?.message ?? error) };
    }
    this.#post({ to: 'http', id: message.id, status: 200, headers: {}, body: null, ...reply });
  }

  // -------------------------------------------------------------- 即時訊息

  #send(message, socket = this.socket) {
    this.#post({ to: 'socket', socket, type: 'message', data: message });
  }

  #result(type, status, data, more = {}, socket = this.socket) {
    this.#send({ type: 'documentOpen', data: { type, status, data, ...more } }, socket);
  }

  #onSocket({ socket, type, data, base }) {
    if (type === 'connect') {
      this.base = base;
      this.#post({ to: 'socket', socket, type: 'connect' });
      const [version, number] = this.version.split('-');
      return this.#send({
        type: 'license',
        license: {
          type: LICENSE_OK, light: false, mode: 0, rights: 1, buildVersion: version, buildNumber: Number(number),
          protectionSupport: true, isAnonymousSupport: true, liveViewerSupport: false, branding: false, customization: false, advancedApi: false,
        },
      }, socket);
    }
    if (type === 'disconnect') return void this.viewers.delete(socket);
    if (type !== 'message') return;
    if (data.type === 'auth' && this.user && data.openCmd) return this.#showViewer(data, socket); // 已經有人開著了
    if (data.type === 'auth') this.socket = socket;
    if (this.viewers.has(socket)) return this.#answerViewer(data, socket);
    if (socket !== this.socket) return;
    switch (data.type) {
      case 'auth': return this.#login(data);
      case 'isSaveLock': return this.#send({ type: 'saveLock', saveLock: false });
      case 'saveChanges': return this.#saveChanges(data);
      case 'getLock': return this.#lock(data);
      case 'unLockDocument': if (data.releaseLocks) this.locks = {}; return;
      case 'openDocument': return this.#command(data.message);
      case 'forceSaveStart': return this.#forceSave();
      case 'clientLog': if (data.level === 'error') console.warn('[編輯器]', data.msg); return;
      default: // 只有一位使用者，其餘的（游標、聊天、延長連線……）不用回應
    }
  }

  #login({ user, openCmd }) {
    const first = !this.user;
    this.user = `${user.id}1`;
    this.#welcome(user, this.socket, 1);
    if (first && openCmd) this.#open(openCmd); // 重新連線時不用再開一次
  }

  /** 簡報者檢視：給它現在的內容，包含還沒存檔的修改。 */
  #showViewer({ user, openCmd }, socket) {
    this.viewers.add(socket);
    this.#welcome(user, socket, 2, true);
    const { data, media } = this.snapshot();
    const path = `view${++this.count}/Editor.bin`;
    this.files.set(path, data);
    const urls = { 'Editor.bin': this.#url(path), ...Object.fromEntries(Object.keys(media).map((name) => [name, this.#url(name)])) };
    this.#result(openCmd.c, 'ok', urls, { openedAt: Date.now() }, socket);
  }

  #answerViewer(data, socket) {
    const cmd = data.type === 'openDocument' && data.message;
    if (cmd?.c === 'pathurls') this.#result('pathurls', 'ok', cmd.data.map((path) => this.#url(path)), {}, socket);
    if (cmd?.c === 'pathurl') this.#result('pathurl', 'ok', this.#url(cmd.data), {}, socket);
  }

  #welcome(user, socket, index, view = false) {
    const [version, number] = this.version.split('-');
    const now = Date.now();
    this.#send({
      type: 'auth', result: 1, sessionId: socket, sessionTimeConnect: now,
      participants: [{ id: `${user.id}${index}`, idOriginal: user.id, username: user.username, indexUser: index, view, isLiveViewer: false }],
      messages: [], locks: this.locks, indexUser: index, hasForgotten: false, buildVersion: version, buildNumber: Number(number), licenseType: LICENSE_OK, openedAt: now,
      settings: {
        spellcheckerUrl: '', reconnection: { attempts: 50, delay: 2000 }, binaryChanges: false, websocketMaxPayloadSize: 1572864, maxChangesSize: 0,
        limits_image_size: 26214400, limits_image_types_upload: 'jpg;jpeg;jpe;png;gif;bmp;svg;tiff;tif;webp;heic;heif',
      },
    }, socket);
  }

  // 修改內容不用保存：每次存檔都由編輯器交出整份文件。
  #saveChanges({ changes, startSaveChanges, endSaveChanges, releaseLocks }) {
    const from = this.changes;
    this.changes += JSON.parse(changes).length;
    if (!endSaveChanges) return this.#send({ type: 'savePartChanges', changesIndex: from, syncChangesIndex: this.changes });
    if (releaseLocks) this.locks = {};
    this.#send({ type: 'unSaveLock', index: startSaveChanges ? from : -1, time: Date.now(), syncChangesIndex: this.changes });
  }

  #lock({ block: blocks }) {
    for (const block of blocks) this.locks[block.guid || block] = { time: Date.now(), user: this.user, block };
    this.#send({ type: 'getLock', locks: this.locks });
  }

  async #forceSave() {
    const time = Date.now();
    this.#send({ type: 'forceSaveStart', messages: { code: 0, time } });
    await Promise.resolve(this.onSave?.()).catch(() => {}); // 沒存成時由 app 說明原因，不讓編輯器再跳一個警告
    this.#send({ type: 'forceSave', messages: { type: 1, time, success: true } });
  }

  #command(cmd) {
    switch (cmd?.c) {
      case 'reopen': return this.#open(cmd);
      case 'imgurls': return this.#fetchImages(cmd);
      case 'pathurls': return this.#result('pathurls', 'ok', cmd.data.map((path) => this.#url(path)));
      case 'pathurl': return this.#result('pathurl', 'ok', this.#url(cmd.data));
      case 'setpassword':
        this.password = cmd.password || undefined;
        this.#result('setpassword', 'ok');
        return this.onPassword?.();
      case 'changedocinfo': return this.#result('changedocinfo', 'ok');
      default: return this.#result(cmd?.c, 'err', ERROR_CONVERT);
    }
  }

  // ------------------------------------------------------------------ 開檔

  /** 編輯器還在載入的時候就先轉檔，等它連上來就能直接給它。純文字和 csv 可能要問編碼，不先轉。 */
  start() {
    if (this.ext === 'bin' || TEXT.includes(this.ext) || AS_IS.includes(this.ext)) return;
    this.early = this.#import({}).catch(() => null); // 出錯的話，編輯器來要的時候再轉一次，由那次回報
  }

  /** 轉成編輯器自己的格式。 */
  #import(cmd) {
    const { ext, data } = this;
    const text = cmd.codepage == null ? null : toUtf8(data, cmd.codepage);
    return this.converter.convert({
      from: `origin.${ext}`, files: { [`origin.${ext}`]: text ?? data }, to: 'Editor.bin',
      params: {
        formatTo: FORMAT_CANVAS, noBase64: true, password: cmd.password, lcid: cmd.lcid ?? LCID, // 剛載入的編輯器有時還沒設定好語言就來要了
        codepage: text ? UTF8 : cmd.codepage, delimiter: cmd.delimiter, delimiterChar: cmd.delimiterChar,
      },
    });
  }

  async #open(cmd) {
    const { ext, data } = this;
    if (cmd.c === 'open' && cmd.codepage == null) Object.assign(cmd, guessText(ext, data));
    try {
      if (ext === 'bin') {
        this.files.set('Editor.bin', data);
      } else if (AS_IS.includes(ext)) {
        this.files.set(`origin.${ext}`, data); // 編輯器自己會讀
        this.password = cmd.password ?? this.password;
      } else {
        const early = cmd.c === 'open' && !cmd.password && (cmd.lcid ?? LCID) === LCID && await this.early;
        const result = early || await this.#import(cmd);
        if (cmd.password) this.password = cmd.password;
        for (const [path, bytes] of Object.entries(result)) this.files.set(path, bytes);
      }
      const urls = Object.fromEntries([...this.files.keys()].map((path) => [path, this.#url(path)]));
      this.#result(cmd.c, 'ok', urls, { openedAt: Date.now() });
    } catch (error) {
      if (error.exitCode === NeedParams && TEXT.includes(ext)) {
        this.files.set(`origin.${ext}`, data); // 純文字和 csv：先讓使用者選編碼和分隔符號
        return this.#result(cmd.c, 'needparams', this.#url(`origin.${ext}`));
      }
      if (error.exitCode === NeedPassword || error.exitCode === WrongPassword) return this.#result(cmd.c, 'needpassword', -error.exitCode);
      console.error('[文件伺服器] 開不了', error, error.log);
      this.failure = error;
      this.#result(cmd.c, 'err', errorCode(error));
    }
  }

  // ------------------------------------------------------------------ 請求

  #url(path) {
    return `${this.base}cache/files/${encodeURIComponent(this.key)}/${path.split('/').map(encodeURIComponent).join('/')}`;
  }

  #onRequest(request) {
    switch (request.endpoint) {
      case 'cache/files': return this.#serve(request.path);
      case 'downloadas': return this.#save(JSON.parse(request.query.cmd), new Uint8Array(request.body));
      case 'upload': return this.#upload(request.type, new Uint8Array(request.body));
      default: return { status: 404 };
    }
  }

  #serve(path) {
    const body = this.files.get(path);
    if (!body) return { status: 404 };
    const headers = { 'Content-Type': mimeOf(path.split('.').pop()) };
    const name = this.downloadNames.get(path);
    if (name) headers['Content-Disposition'] = `attachment; filename*=UTF-8''${encodeURIComponent(name)}`;
    return { headers, body };
  }

  #upload(type, body) {
    const ext = imageExt(type) ?? { 'audio/mpeg': 'mp3', 'audio/wav': 'wav', 'audio/mp4': 'm4a', 'video/mp4': 'mp4', 'video/quicktime': 'mov', 'video/webm': 'webm' }[type];
    if (!ext) return { status: 415 };
    const path = `media/upload${++this.count}_${Date.now().toString(36)}.${ext}`;
    this.files.set(path, body);
    return json({ [path]: this.#url(path) });
  }

  // 貼上的內容或「從網址插入圖片」：把圖片抓下來放進文件。
  async #fetchImages({ data }) {
    let failed = 0;
    const urls = await Promise.all([].concat(data).map(async (address) => {
      try {
        const { data: bytes, type } = address.startsWith('data:') ? await readDataUrl(address) : await this.download(address);
        const ext = imageExt(type) ?? imageExt(sniff(bytes));
        if (!ext) throw new Error(`不是圖片（${type}）`);
        const path = `media/web${++this.count}_${Date.now().toString(36)}.${ext}`;
        this.files.set(path, bytes);
        return { url: this.#url(path), path };
      } catch (error) {
        console.warn('抓不到圖片', address.slice(0, 200), error);
        failed = ERROR_UPLOAD_URL;
        return { url: 'error', path: 'error' };
      }
    }));
    this.#result('imgurls', 'ok', { error: failed, urls });
  }

  // 編輯器要轉檔時（存檔、匯出、列印、比較文件……）會把內容分段送來，
  // 收齊後轉換，再經由即時訊息告訴它結果放在哪裡。
  #save(cmd, body) {
    this.requests += 1;
    const first = cmd.savetype === SaveType.PartStart || cmd.savetype === SaveType.CompleteAll;
    const key = first ? `save${++this.count}` : cmd.savekey;
    const parts = this.parts.get(key) ?? [];
    parts.push(body);
    this.parts.set(key, parts);
    if (cmd.savetype === SaveType.Complete || cmd.savetype === SaveType.CompleteAll) {
      this.parts.delete(key);
      this.#convert(cmd, join(parts), key);
    }
    return json({ type: cmd.c, status: 'ok', data: key });
  }

  async #convert(cmd, data, key) {
    try {
      const code = cmd.outputformat;
      if (code === FORMAT_IMAGES) return this.#finish(cmd, key, 'zip', await this.#toImages(cmd, data));
      if (code === CODES.md) return this.#finish(cmd, key, 'md', await this.#toMarkdown());
      const ext = extOfCode(code) ?? { 0x1001: 'doct', 0x1002: 'xlst', 0x1003: 'pptt' }[code] ?? (code >= FORMAT_CANVAS ? 'bin' : null);
      if (!ext) throw new Error(`不支援的輸出格式 ${code}`);
      const params = {
        formatTo: code === CODES.pdfa ? CODES.pdf : code, pdfa: code === CODES.pdfa || undefined, noBase64: Boolean(cmd.nobase64), lcid: cmd.lcid, title: cmd.title,
        codepage: cmd.codepage, delimiter: cmd.delimiter, delimiterChar: cmd.delimiterChar,
        jsonParams: cmd.jsonparams && JSON.stringify(cmd.jsonparams), savePassword: cmd.withoutPassword ? undefined : this.password,
      };
      const files = { ...this.media };
      let from;
      if (cmd.c === 'savefromorigin') { // PDF：在原檔上加修改
        from = `origin.${this.ext}`;
        files[from] = this.files.get(from);
        if (data.length) files['changes/changes0.json'] = data;
        params.fromChanges = data.length > 0;
        params.password = this.password;
      } else {
        from = `Editor.${cmd.format || 'bin'}`;
        files[from] = data.length ? data : (await this.download(cmd.url)).data;
      }
      // 一般匯出 PDF，編輯器會交出排好版的頁面；合併列印交出的是還沒排版的文件，轉換器不會排版
      const raw = ext === 'pdf' && /^(DOCY|XLSY|PPTY);/.test(String.fromCharCode(...files[from].subarray(0, 5)));
      const result = raw ? { 'output.pdf': await this.render(files[from], this.media) }
        : await this.converter.convert({ from, files, to: `output.${ext}`, params, fonts: ext === 'pdf' ? this.glyphs() : undefined });

      this.#finish(cmd, key, ext, result);
    } catch (error) {
      console.error('[文件伺服器] 轉檔失敗', error, error.log);
      this.#result(cmd.c, 'err', errorCode(error));
    }
  }

  /** 把結果放好，告訴編輯器在哪裡。 */
  #finish(cmd, key, ext, result) {
    const urls = {};
    for (const [path, bytes] of Object.entries(result)) {
      this.files.set(`${key}/${path}`, bytes);
      urls[path] = this.#url(`${key}/${path}`);
      // 比較或插入另一份文件時，圖片要併進這份文件
      if (path.startsWith('media/') && cmd.outputurls) this.files.set(path, this.files.get(path) ?? bytes);
    }
    if (cmd.outputurls) return this.#result(cmd.c, 'ok', urls, { filetype: ext });
    const main = `${key}/output.${ext}`;
    if (cmd.title && !cmd.inline) this.downloadNames.set(main, cmd.title);
    this.#result(cmd.c, 'ok', this.#url(main), { filetype: ext });
  }

  /** 每一頁存成一張圖：先排版成 PDF，再一頁一頁畫出來，包成 zip。 */
  async #toImages(cmd, data) {
    const pages = await this.render(data, this.media);
    return this.converter.convert({
      from: 'pages.pdf', files: { 'pages.pdf': pages }, to: 'output.zip', fonts: this.glyphs(),
      params: { formatTo: FORMAT_IMAGES, thumbnail: { ...cmd.thumbnail, first: false, zip: true } },
    });
  }

  /** Markdown：轉換器只會從網頁格式轉。 */
  async #toMarkdown() {
    return this.converter.convert({ from: 'page.html', files: { 'page.html': new TextEncoder().encode(this.toHtml()) }, to: 'output.md', params: { formatTo: CODES.md } });
  }
}

function join(parts) {
  if (parts.length === 1) return parts[0];
  const all = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    all.set(part, at);
    at += part.length;
  }
  return all;
}

async function readDataUrl(address) {
  const response = await fetch(address);
  return { data: new Uint8Array(await response.arrayBuffer()), type: response.headers.get('Content-Type') };
}

/** 有些網站不說圖片是什麼格式，看開頭幾個位元組。 */
function sniff(bytes) {
  const head = String.fromCharCode(...bytes.slice(0, 12));
  if (head.startsWith('\x89PNG')) return 'image/png';
  if (head.startsWith('\xff\xd8')) return 'image/jpeg';
  if (head.startsWith('GIF8')) return 'image/gif';
  if (head.startsWith('BM')) return 'image/bmp';
  if (head.startsWith('RIFF') && head.endsWith('WEBP')) return 'image/webp';
  if (/^\s*<(\?xml|svg)/.test(head)) return 'image/svg+xml';
  return '';
}
