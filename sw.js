// 文房的 service worker。做三件事：
//
// 1. 扮演文件伺服器的「網路」：編輯器對伺服器發出的請求（轉檔、上傳圖片、讀取文件），
//    轉給開著那份文件的頁面回答（app/server.js）。沒有任何東西離開這台電腦。
// 2. 把壓縮過的引擎檔（字型、wasm）解開後交給編輯器。
// 3. 快取：app 自己的檔案先用存好的，馬上就有畫面，沒有網路也能開；同時在背景看有沒有新版。
//    引擎的檔案版本寫在網址裡，不會變，所以存過就直接用。
//
// 第 1 點的作法參考 JmiCast/officelocal（AGPL-3.0）。

importScripts('sw-engine.js'); // self.ENGINE = { id, packed: Set, brotli: Set }

const SCOPE = self.registration.scope;
const LOCAL = self.location.protocol === 'app:'; // 包在 Mac app 裡：檔案都在本機，不用快取
const ENGINE_CACHE = 'engine-' + ENGINE.id;
const REPLY_TIMEOUT = 10 * 60 * 1000;

const SHELL_FILES = [
  './', 'manifest.webmanifest', 'sw-engine.js',
  'app/main.js', 'app/app.css', 'app/home.js', 'app/editor.js', 'app/server.js', 'app/convert.js', 'app/convert.worker.js',
  'app/formats.js', 'app/files.js', 'app/store.js', 'app/ui.js', 'app/settings.js', 'app/engine-id.js', 'app/screen.js', 'app/install.js',
  'icons/icon.svg', 'icons/icon-192.png', 'icons/file-word.svg', 'icons/file-cell.svg', 'icons/file-slide.svg', 'icons/file-pdf.svg',
  ...['blank.docx', 'blank.xlsx', 'blank.pptx', 'minutes.docx', 'memo.docx', 'resume.docx', 'quote.xlsx', 'budget.xlsx', 'pitch.pptx'].map((file) => `templates/${file}.bin.gz`),
  ...['minutes', 'memo', 'resume', 'quote', 'budget', 'pitch'].map((name) => `templates/${name}.webp`),
];

const TYPES = {
  js: 'text/javascript', css: 'text/css', json: 'application/json', html: 'text/html; charset=utf-8', svg: 'image/svg+xml',
  png: 'image/png', wasm: 'application/wasm',
};
const typeOf = (path) => TYPES[path.split('.').pop().toLowerCase()] ?? 'application/octet-stream';

self.addEventListener('install', (event) => {
  self.skipWaiting();
  // 換新版：先把新的引擎和 app 都存好，再一起換，這段時間照樣用舊版。沒存完就中斷的話不換，下次打開時接著下載。
  // 第一次來則不要讓編輯器等，app 的檔案晚一點再存（'keep'）
  if (!LOCAL) event.waitUntil((async () => {
    if (!await newestShell()) return;
    await fetchNewEngine();
    await renew();
  })());
});

self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('message', (event) => {
  if (event.data === 'claim') event.waitUntil(self.clients.claim());
  if (event.data === 'keep' && !LOCAL) event.waitUntil(checkShell());
  if (event.data === 'tidy' && !LOCAL) event.waitUntil(tidy());
});

/** 刪掉舊版的引擎。還有別的視窗開著就先不刪，它可能正在用。 */
async function tidy() {
  const windows = (await self.clients.matchAll({ type: 'window' })).filter(({ frameType }) => frameType !== 'nested'); // 編輯器是視窗裡的 iframe，不算
  if (windows.length > 1) return;
  const older = (name) => name.startsWith('engine-') && name.localeCompare(ENGINE_CACHE, 'en', { numeric: true }) < 0; // 比較新的正在下載
  for (const name of await caches.keys()) if (name === 'app' || older(name)) await caches.delete(name);
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (!request.url.startsWith(SCOPE)) return;
  const path = decodeURIComponent((url.origin + url.pathname).slice(SCOPE.length));

  const engine = /^engine\/([^/]+)\/(.*)$/.exec(path);
  if (engine) {
    const endpoint = /^(downloadas|upload|savefile|downloadfile|cache\/files)\/([^/]+)(?:\/(.*))?$/.exec(engine[2]);
    if (endpoint) return event.respondWith(askPage(request, url, endpoint));
    if (request.method !== 'GET') return;
    // 編輯器想裝自己的 service worker；它會蓋掉這一個，所以說沒有
    if (engine[2] === 'document_editor_service_worker.js') return event.respondWith(new Response('', { status: 404 }));
    if (engine[2] === 'version') return event.respondWith(new Response(ENGINE.id, { headers: { 'Cache-Control': 'no-store' } })); // 頁面在問是不是同一版
    return event.respondWith(engineFile(event, url, engine[1], engine[2]));
  }

  if (LOCAL || request.method !== 'GET') return;
  event.respondWith(shellFile(event));
});

// ------------------------------------------------------------------ app 自己的檔案
//
// 一整組檔案存在一個快取裡（app-<時間>），最後放進「完成」的記號。有新版就整組換，新舊不會混在一起；
// 換好以後告訴頁面，由它決定什麼時候重新載入（app/main.js）。

const DONE = new URL('app/complete', SCOPE).href;
const PATIENCE = 3000; // 沒存過的檔案，等這麼久還沒有回應，就當作沒有網路
let shell = null; // 現在用的那一組：Promise<Cache | null>
let checking = null;

async function newestShell() {
  const names = (await caches.keys()).filter((name) => name.startsWith('app-')).sort().reverse();
  for (const name of names) {
    const cache = await caches.open(name);
    if (await cache.match(DONE)) return cache;
  }
  return null;
}

async function shellFile(event) {
  const { request } = event;
  const visit = request.mode === 'navigate';
  if (visit) {
    shell = newestShell();
    event.waitUntil(checkShell());
  }
  const cache = await (shell ??= newestShell());
  const saved = await cache?.match(request, { ignoreSearch: true });
  if (saved) return saved;
  if (!visit) return always(await insist(request, false, { cache: 'no-cache' }));
  const response = await Promise.race([fetch(request), new Promise((resolve) => setTimeout(resolve, PATIENCE))]).catch(() => undefined);
  return response ?? await cache?.match(SCOPE) ?? fetch(request);
}

/** GitHub Pages 讓瀏覽器自己再暫存十分鐘。拿掉，每次都來問這裡，換版時才不會新舊混在一起。 */
const always = (response) => (response.ok ? new Response(response.body, { headers: { 'Content-Type': response.headers.get('Content-Type'), 'Cache-Control': 'no-cache' } }) : response);

/** 看有沒有新版。同時只看一次。 */
function checkShell() {
  checking ??= renew().catch(() => false).then(async (changed) => {
    checking = null;
    if (changed) for (const client of await self.clients.matchAll({ type: 'window' })) client.postMessage('updated');
  });
  return checking;
}

/** 重新抓一整組檔案；和現在用的不一樣就換掉。傳回有沒有換。換版的時候新舊兩個 service worker 會同時來，所以要排隊。 */
const renew = () => (navigator.locks ? navigator.locks.request('wenfang:shell', renewNow) : renewNow());

async function renewNow() {
  const old = await newestShell();
  const files = await Promise.all(SHELL_FILES.map(async (path) => {
    const url = new URL(path, SCOPE).href;
    const response = await insist(url, true, { cache: 'no-cache' });
    if (!response.ok) throw new Error(`HTTP ${response.status} ${path}`);
    const same = old && equal(await response.clone().arrayBuffer(), await (await old.match(url))?.arrayBuffer());
    return { url, response, same };
  }));
  if (old && files.every(({ same }) => same)) return false;
  // 引擎也換了：等新的 service worker 把引擎下載好，由它來換（install）
  const { response: engine } = files.find(({ url }) => url.endsWith('/sw-engine.js'));
  if (!(await engine.clone().text()).includes(`engine/${ENGINE.id}/`)) return false;
  const name = `app-${Date.now()}`;
  const cache = await caches.open(name);
  await Promise.all(files.map(({ url, response }) => cache.put(url, always(response))));
  await cache.put(DONE, new Response(''));
  shell = Promise.resolve(cache);
  for (const other of await caches.keys()) if (other.startsWith('app-') && other !== name) await caches.delete(other);
  return Boolean(old);
}

function equal(a, b) {
  if (!b || a.byteLength !== b.byteLength) return false;
  const [x, y] = [new Uint8Array(a), new Uint8Array(b)];
  return x.every((byte, i) => byte === y[i]);
}

// ------------------------------------------------------------------ 引擎的檔案

// 大的檔案有兩種壓縮好的：.gz，和小兩成多的 .br（Brotli；Safari 和 Firefox 解得開，Chrome 還不行）。
// 字型和 wasm 只有壓縮版，照壓縮的樣子存，要用時再解開；程式解開了才存，之後載入比較快。

const BROTLI = (() => { try { return Boolean(new DecompressionStream('brotli')); } catch { return false; } })();
const arriving = new Map(); // 正在下載的引擎檔：網址 → 存進快取的 Promise

/** 引擎的網址裡有版本，內容不會變：讓瀏覽器放心留在記憶體裡，同一頁再開檔時就不用重新載入程式。 */
const forever = (body, file) => new Response(body, { headers: { 'Content-Type': typeOf(file), 'Cache-Control': 'max-age=31536000, immutable' } });
const unpack = (response, format, file) => forever(response.body.pipeThrough(new DecompressionStream(format)), file);
/** 要存起來的樣子。大的程式檔存原本的回應：重新包裝過的，瀏覽器讀起來慢。 */
const LARGE = /\/(sdk-all(-min)?|app|code)\.js$|\.(gz|br)$/;
const keepable = (response, address) => (LARGE.test(address) ? response : forever(response.body, address));

async function engineFile(event, url, id, file) {
  const plain = url.origin + url.pathname;
  const packed = ENGINE.packed.has(file);
  if (LOCAL) return packed ? unpack(await fetch(`${plain}.gz`), 'gzip', file) : fetch(plain);

  const cache = await caches.open('engine-' + id);
  if (id !== ENGINE.id) { // 還開著的舊版頁面：網站上已經沒有舊版了，只能用存好的
    for (const [end, format] of [['', null], ['.br', 'brotli'], ['.gz', 'gzip']]) {
      const saved = await cache.match(plain + end);
      if (saved) return format ? unpack(saved, format, file) : saved;
    }
    return fetch(plain);
  }

  const small = BROTLI && ENGINE.brotli.has(file);
  // 頁面自己先下載的（app/editor.js）：?watch 要看進度，?keep 只要存起來。其他是編輯器要用的，整個到齊再給它
  const whole = url.search !== '?watch';
  const keep = url.search === '?keep';
  /** 先找存好的，沒有才下載。編輯器和頁面會同時要同一個檔案：等前一個下載完，不要下載兩次。 */
  const get = async (address, load = () => insist(address, whole)) => {
    await arriving.get(address);
    const saved = await cache.match(address);
    if (keep) return saved ? new Response('') : store(cache, address, load());
    return saved ?? fetchOnce(event, cache, address, load());
  };
  if (!packed) {
    return get(plain, async () => {
      if (small) {
        const response = await insist(`${plain}.br`, whole);
        if (response.ok) return unpack(response, 'brotli', file);
      }
      return insist(plain, whole);
    });
  }
  const old = small && await cache.match(`${plain}.gz`); // 瀏覽器升級之前存的
  if (small && !old) {
    const response = await get(`${plain}.br`);
    if (response.ok) return unpack(response, 'brotli', file);
  }
  const response = old || await get(`${plain}.gz`);
  return response.ok ? unpack(response, 'gzip', file) : response;
}

/** 網路偶爾會斷一下，同時要很多檔案時網站也偶爾會說忙不過來（503）：隔一會兒再試，不然編輯器少一個檔就開不起來。whole：整個下載好才算數。 */
async function insist(address, whole, options) {
  for (let tries = 1; ; tries += 1) {
    let wait = 250 * tries;
    try {
      const response = await fetch(address, options);
      const busy = response.status === 429 || response.status >= 500;
      if (!busy || tries === 4) {
        if (whole) await response.clone().arrayBuffer();
        return response;
      }
      wait *= 2;
    } catch (error) {
      if (tries === 4 || !navigator.onLine) throw error;
    }
    await new Promise((resolve) => setTimeout(resolve, wait));
  }
}

/** 記下正在下載，存好（或失敗）就拿掉。 */
function expect(address, storing) {
  const done = storing.catch(() => {}).then(() => { if (arriving.get(address) === done) arriving.delete(address); });
  arriving.set(address, done);
  return done;
}

/** 下載，給對方，同時存起來。 */
function fetchOnce(event, cache, address, loading) {
  event.waitUntil(expect(address, loading.then((response) => response.status === 200 && cache.put(address, keepable(response.clone(), address)))));
  return loading;
}

/** 下載，只存起來。 */
function store(cache, address, loading) {
  const storing = loading.then(async (response) => {
    if (response.status === 200) await cache.put(address, keepable(response, address));
    return new Response('', { status: response.status });
  });
  expect(address, storing);
  return storing;
}

/** 換新版的引擎：舊的有哪幾種檔案能開（warm.json 的清單），新的也先下載好。 */
async function fetchNewEngine() {
  const name = (await caches.keys()).filter((key) => key.startsWith('engine-') && key !== ENGINE_CACHE).pop();
  if (!name) return;
  const old = await caches.open(name);
  const home = new URL(`engine/${name.slice(7)}/`, SCOPE).href;
  const bare = (path) => path.replace(/\.(gz|br)$/, '');
  const have = new Set((await old.keys()).map(({ url }) => bare(url)));
  const before = await (await old.match(`${home}warm.json`))?.json() ?? {};
  const base = new URL(`engine/${ENGINE.id}/`, SCOPE).href;
  const now = await (await insist(`${base}warm.json`, true)).json();
  const kinds = Object.keys(now).filter((kind) => before[kind]?.length && before[kind].filter(([path]) => have.has(bare(home + path))).length > before[kind].length * 0.95);
  const files = new Map(kinds.flatMap((kind) => now[kind]).map(([path, , , small]) => [path, BROTLI && small ? path.replace(/\.gz$/, '.br') : path]));
  const queue = files.values();
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (const path of queue) await engineFile(null, new URL(`${base}${path}?keep`), ENGINE.id, path); // 連不上網路就會停在這裡
  }));
}

// ---------------------------------------------------------------- 轉給頁面

async function askPage(request, url, [, endpoint, key, path = '']) {
  const body = request.method === 'GET' || request.method === 'HEAD' ? null : await request.arrayBuffer();
  const id = crypto.randomUUID();
  const channel = new BroadcastChannel('wenfang:' + key);
  try {
    const reply = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('timeout')), REPLY_TIMEOUT);
      channel.onmessage = ({ data }) => {
        if (data?.to !== 'http' || data.id !== id) return;
        clearTimeout(timer);
        resolve(data);
      };
      channel.postMessage({
        to: 'server', kind: 'http', id, endpoint, path, body,
        method: request.method, query: Object.fromEntries(url.searchParams), type: request.headers.get('Content-Type'),
      });
    });
    return new Response(reply.body, { status: reply.status, headers: reply.headers });
  } catch {
    return new Response('這份文件沒有開著', { status: 504 });
  } finally {
    channel.close();
  }
}
