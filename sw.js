// 文房的 service worker。做三件事：
//
// 1. 扮演文件伺服器的「網路」：編輯器對伺服器發出的請求（轉檔、上傳圖片、讀取文件），
//    轉給開著那份文件的頁面回答（app/server.js）。沒有任何東西離開這台電腦。
// 2. 把壓縮過的引擎檔（字型、wasm）解開後交給編輯器。
// 3. 離線：app 自己的檔案以網路為主，沒有網路或網路太慢時用上次存的；引擎的檔案版本寫在網址裡，
//    不會變，所以存過就直接用。
//
// 第 1 點的作法參考 JmiCast/officelocal（AGPL-3.0）。

importScripts('sw-engine.js'); // self.ENGINE = { id, packed: Set }

const SCOPE = self.registration.scope;
const LOCAL = self.location.protocol === 'app:'; // 包在 Mac app 裡：檔案都在本機，不用快取
const SHELL = 'app';
const ENGINE_CACHE = 'engine-' + ENGINE.id;
const REPLY_TIMEOUT = 10 * 60 * 1000;

const SHELL_FILES = [
  './', 'manifest.webmanifest', 'sw-engine.js',
  'app/main.js', 'app/app.css', 'app/home.js', 'app/editor.js', 'app/server.js', 'app/convert.js', 'app/convert.worker.js',
  'app/formats.js', 'app/files.js', 'app/store.js', 'app/ui.js', 'app/settings.js', 'app/engine-id.js', 'app/screen.js', 'app/install.js',
  'icons/icon.svg', 'icons/icon-192.png', 'icons/file-word.svg', 'icons/file-cell.svg', 'icons/file-slide.svg', 'icons/file-pdf.svg',
  ...['blank.docx', 'blank.xlsx', 'blank.pptx', 'minutes.docx', 'memo.docx', 'resume.docx', 'quote.xlsx', 'budget.xlsx', 'pitch.pptx'].map((file) => `templates/${file}`),
  ...['minutes', 'memo', 'resume', 'quote', 'budget', 'pitch'].map((name) => `templates/${name}.webp`),
];

const TYPES = {
  js: 'text/javascript', css: 'text/css', json: 'application/json', html: 'text/html; charset=utf-8', svg: 'image/svg+xml',
  png: 'image/png', wasm: 'application/wasm',
};
const typeOf = (path) => TYPES[path.split('.').pop().toLowerCase()] ?? 'application/octet-stream';

self.addEventListener('install', (event) => {
  self.skipWaiting();
  if (LOCAL) return;
  event.waitUntil((async () => {
    const cache = await caches.open(SHELL);
    await Promise.allSettled(SHELL_FILES.map((path) => cache.add(new Request(new URL(path, SCOPE), { cache: 'reload' }))));
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    await self.clients.claim();
    if (LOCAL) return;
    // 舊版引擎留到沒有其他視窗在用才刪
    if ((await self.clients.matchAll({ type: 'window' })).length > 1) return;
    for (const name of await caches.keys()) if (name.startsWith('engine-') && name !== ENGINE_CACHE) await caches.delete(name);
  })());
});

self.addEventListener('message', ({ data }) => data === 'claim' && self.clients.claim());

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
    return event.respondWith(engineFile(event, url, engine[1], engine[2]));
  }

  if (LOCAL || request.method !== 'GET') return;
  event.respondWith(shellFile(event));
});

// ------------------------------------------------------------------ 離線

const PATIENCE = 3000; // 等這麼久還沒有回應，就當作沒有網路
let failed = 0; // 上次連不上的時間。接下來半分鐘直接用存好的，不用每個檔案都等一次

async function shellFile(event) {
  const { request } = event;
  const cache = await caches.open(SHELL);
  const saved = await cache.match(request, { ignoreSearch: true }) ?? (request.mode === 'navigate' ? await cache.match(SCOPE) : undefined);
  if (saved && Date.now() - failed < 30000) return saved;
  const fresh = fetch(request, { cache: 'no-cache' }).then((response) => {
    if (response.ok && response.type === 'basic') event.waitUntil(cache.put(request, response.clone()).catch(() => {}));
    return response;
  });
  if (!saved) return fresh;
  event.waitUntil(fresh.catch(() => {})); // 太慢的話這次用舊的，但還是等它抓完，下次就是新的
  const response = await Promise.race([fresh, new Promise((resolve) => setTimeout(resolve, PATIENCE))]).catch(() => undefined);
  if (response?.ok) return response;
  if (!response) failed = Date.now();
  return saved;
}

async function engineFile(event, url, id, file) {
  const packed = id === ENGINE.id && ENGINE.packed.has(file);
  const address = url.origin + url.pathname + (packed ? '.gz' : '');
  let response = !LOCAL && await (await caches.open('engine-' + id)).match(address);
  if (!response) {
    response = await fetch(address);
    if (!LOCAL && response.status === 200) {
      const copy = response.clone();
      event.waitUntil(caches.open('engine-' + id).then((cache) => cache.put(address, copy)).catch(() => {}));
    }
  }
  if (!packed || !response.ok) return response;
  return new Response(response.body.pipeThrough(new DecompressionStream('gzip')), { headers: { 'Content-Type': typeOf(file) } });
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
