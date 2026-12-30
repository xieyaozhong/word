// 在背景執行 x2t：ONLYOFFICE 的檔案轉換器，編譯成 WebAssembly。
//
// 傳統 worker（不是 module）：x2t.js 需要全域的 Module，要用 importScripts 載入。
// 一個 worker 只載入一個版本：精簡版（lite）或完整版，由第一個訊息決定。
'use strict';

let ready = null;
let jobs = 0;
let log = [];

function start(engine, lite) {
  ready ??= new Promise((resolve, reject) => {
    self.Module = {
      instantiateWasm(imports, done) {
        fetchWasm(`${engine}x2t/x2t${lite ? '-lite' : ''}.wasm`)
          .then((response) => WebAssembly.instantiateStreaming(response, imports))
          .then(({ instance, module }) => done(instance, module))
          .catch(reject);
        return {};
      },
      print: (line) => log.push(line),
      printErr: (line) => log.push(line),
      onRuntimeInitialized: () => resolve(self.Module),
      onAbort: (reason) => reject(new Error(`轉換器停止：${reason}`)),
    };
    try {
      importScripts(`${engine}x2t/x2t.js`);
    } catch (error) {
      reject(error);
    }
  });
  return ready;
}

// 只放了壓縮過的 wasm，邊下載邊解開。Safari 和 Firefox 用比較小的 Brotli。
const BROTLI = (() => { try { return Boolean(new DecompressionStream('brotli')); } catch { return false; } })();

async function fetchWasm(url) {
  const get = async (type, format) => {
    const response = await fetch(`${url}.${type}`).catch((error) => { throw Object.assign(error, { offline: true }); });
    if (!response.ok) throw new Error(`下載不到轉換器（${response.status}）`);
    return new Response(response.body.pipeThrough(new DecompressionStream(format)), { headers: { 'Content-Type': 'application/wasm' } });
  };
  return BROTLI ? get('br', 'brotli').catch(() => get('gz', 'gzip')) : get('gz', 'gzip'); // 瀏覽器升級之前存的可能是 .gz
}

// ------------------------------------------------------------------ 字型
//
// 產生 PDF 時要嵌入字型。全部的字型有一百多 MB，所以先把清單給轉換器（名稱和特徵，
// 和編輯器用同一張表），等它真的打開某個字型檔，才去下載那一個。

const FONT_DIR = '/fonts';
const FONT_KEY = [0xa0, 0x66, 0xd6, 0x20, 0x14, 0x96, 0x47, 0xfa, 0x95, 0x69, 0xb8, 0x50, 0xb0, 0x41, 0x49, 0x48];
let fontsReady = null;
let fontParts = []; // 這次要中文字型的哪幾份

function read(url) {
  const request = new XMLHttpRequest();
  request.open('GET', url, false); // worker 裡可以同步等待；轉換器讀檔時不能停下來等
  request.responseType = 'arraybuffer';
  request.send();
  if (request.status !== 200) throw new Error(`下載不到字型 ${url}`);
  return new Uint8Array(request.response);
}

/** 中文字型分成好幾份（tools/engine/parts.py）：把文件用到的填回去。 */
function fill(font, part) {
  const view = new DataView(part.buffer);
  const count = view.getUint32(0, true);
  let at = 4 + count * 8;
  for (let i = 0; i < count; i++) {
    const size = view.getUint32(8 + i * 8, true);
    font.set(part.subarray(at, at + size), view.getUint32(4 + i * 8, true));
    at += size;
  }
}

function prepareFonts(FS, engine) {
  fontsReady ??= (async () => {
    const source = await (await fetch(`${engine}sdkjs/common/AllFonts.js`)).text();
    const list = /window\["g_fonts_selection_bin"\]\s*=\s*"([^"]*)"/.exec(source)[1];
    const names = JSON.parse(/window\["__fonts_files"\]\s*=\s*(\[[\s\S]*?\]);/.exec(source)[1]);
    const { files } = JSON.parse(/window\["__fonts_parts"\]\s*=\s*(\{.*\});/.exec(source)[1]);
    FS.mkdir(FONT_DIR);
    FS.writeFile(`${FONT_DIR}/font_selection.bin`, Uint8Array.from(atob(list), (c) => c.charCodeAt(0)));
    for (const name of names) {
      const node = FS.create(`${FONT_DIR}/${name}`);
      const have = new Set();
      let data = null;
      const load = () => {
        if (!data) {
          data = read(`${engine}fonts/${name}`);
          for (let i = 0; i < 32 && i < data.length; i++) data[i] ^= FONT_KEY[i & 15]; // 引擎把字型檔開頭加了密
        }
        for (const part of files[name] ?? []) {
          if (have.has(part) || !fontParts.includes(part)) continue;
          fill(data, read(`${engine}fonts/${name}-${part}`));
          have.add(part);
        }
        return data;
      };
      Object.defineProperty(node, 'contents', { get: load, set() {} });
      Object.defineProperty(node, 'usedBytes', { get: () => load().length, set() {} });
    }
  })();
  return fontsReady;
}

// ------------------------------------------------------------------ 轉換

const FIELDS = {
  formatFrom: 'm_nFormatFrom', formatTo: 'm_nFormatTo', pdfa: 'm_bIsPDFA', codepage: 'm_nCsvTxtEncoding', delimiter: 'm_nCsvDelimiter', delimiterChar: 'm_nCsvDelimiterChar',
  fromChanges: 'm_bFromChanges', noBase64: 'm_bIsNoBase64', password: 'm_sPassword', savePassword: 'm_sSavePassword', lcid: 'm_nLcid', title: 'm_sTitle',
  jsonParams: 'm_sJsonParams', thumbnail: 'm_oThumbnail', fontDir: 'm_sFontDir', tempDir: 'm_sTempDir',
};
const escape = (value) => String(value).replace(/[<>&'"]/g, (c) => `&#${c.charCodeAt(0)};`);

function makeDirs(FS, path) {
  let at = '';
  for (const part of path.split('/').slice(1, -1)) {
    at += `/${part}`;
    if (!FS.analyzePath(at).exists) FS.mkdir(at);
  }
}

function list(FS, dir) {
  return FS.analyzePath(dir).exists ? FS.readdir(dir).filter((name) => name !== '.' && name !== '..') : [];
}

function remove(FS, path) {
  if (FS.isDir(FS.stat(path).mode)) {
    for (const name of list(FS, path)) remove(FS, `${path}/${name}`);
    FS.rmdir(path);
  } else FS.unlink(path);
}

async function convert({ engine, lite, from, files, to, params = {}, fonts }) {
  const x2t = await start(engine, lite);
  const { FS } = x2t;
  if (fonts) {
    fontParts = fonts;
    await prepareFonts(FS, engine);
    params = { ...params, fontDir: FONT_DIR };
  }
  const dir = `/job${++jobs}`;
  try {
    for (const [path, data] of Object.entries(files)) {
      makeDirs(FS, `${dir}/in/${path}`);
      FS.writeFile(`${dir}/in/${path}`, data);
    }
    for (const name of ['in/media', 'out/media', 'temp']) {
      makeDirs(FS, `${dir}/${name}/x`);
    }
    const settings = Object.entries({ ...params, tempDir: `${dir}/temp` })
      .filter(([key, value]) => FIELDS[key] && value !== undefined && value !== null && value !== '')
      .map(([key, value]) => `<${FIELDS[key]}>${typeof value === 'object' && !Array.isArray(value) ? Object.entries(value).map(([k, v]) => `<${k}>${escape(v)}</${k}>`).join('') : escape(value)}</${FIELDS[key]}>`).join('');
    FS.writeFile(`${dir}/task.xml`, `<?xml version="1.0" encoding="utf-8"?>
<TaskQueueDataConvert xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:xsd="http://www.w3.org/2001/XMLSchema">
<m_sFileFrom>${dir}/in/${escape(from)}</m_sFileFrom><m_sFileTo>${dir}/out/${escape(to)}</m_sFileTo>${settings}
</TaskQueueDataConvert>`);

    log = [];
    // 精簡版沒有的功能是一個「停下來」的指令，會丟出 WebAssembly.RuntimeError，由 convert.js 換完整版重做
    const exitCode = x2t.ccall('main1', 'number', ['string'], [`${dir}/task.xml`]);
    if (exitCode !== 0 || !FS.analyzePath(`${dir}/out/${to}`).exists) {
      throw Object.assign(new Error(`${from} 轉不成 ${to}（代碼 ${exitCode}）`), { exitCode });
    }
    const result = { [to]: FS.readFile(`${dir}/out/${to}`) };
    for (const name of list(FS, `${dir}/out/media`)) result[`media/${name}`] = FS.readFile(`${dir}/out/media/${name}`);
    return result;
  } finally {
    if (FS.analyzePath(dir).exists) remove(FS, dir);
  }
}

self.onmessage = async ({ data: job }) => {
  if (job.id === undefined) return void start(job.engine, job.lite).catch(() => {});
  try {
    const files = await convert(job);
    self.postMessage({ id: job.id, files }, Object.values(files).map((data) => data.buffer));
  } catch (error) {
    self.postMessage({ id: job.id, error: String(error?.message ?? error), exitCode: error?.exitCode, offline: error?.offline, log: log.slice(-40) });
  }
};
