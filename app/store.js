// 存在這台裝置裡的東西（IndexedDB）：最近的檔案、還沒存檔的備份。

const RECENT_LIMIT = 30;
const COPY_LIMIT = 200 * 1024 * 1024; // 檔案複本總共最多佔多少

let opening = null;

function database() {
  opening ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('wenfang', 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      db.createObjectStore('recent', { keyPath: 'id' });
      db.createObjectStore('copies', { keyPath: 'id' });
      db.createObjectStore('backups', { keyPath: 'id' });
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => db.close();
      db.onclose = () => { opening = null; };
      resolve(db);
    };
    request.onerror = () => {
      opening = null;
      reject(request.error);
    };
  });
  return opening;
}

async function run(names, mode, work, now = false) {
  const db = await database();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(names, mode);
    const request = work(transaction);
    if (now) transaction.commit?.(); // 網頁就要被關掉了，不等回覆
    transaction.oncomplete = () => resolve(request?.result);
    transaction.onerror = transaction.onabort = () => reject(transaction.error);
  });
}
const all = (name) => run(name, 'readonly', (t) => t.objectStore(name).getAll());

// 無痕模式或空間不足時存不了；不影響編輯，只是沒有「最近的檔案」和備份。
const quietly = (work) => async (...args) => {
  try {
    return await work(...args);
  } catch (error) {
    console.warn('[儲存空間]', error);
    return null;
  }
};

/** source：檔案在哪裡。{ handle }（瀏覽器給的檔案權限）、{ path }（Mac app）或沒有。 */
async function sameFile(a, b) {
  if (a?.path || b?.path) return a?.path === b?.path;
  if (a?.handle && b?.handle) return a.handle.isSameEntry(b.handle);
  return false;
}

async function sameData(id, data) {
  const copy = (await run('copies', 'readonly', (t) => t.objectStore('copies').get(id)))?.data;
  return copy?.length === data.length && copy.every((value, i) => value === data[i]);
}

export const recent = {
  list: quietly(async () => (await all('recent')).sort((a, b) => b.when - a.when)),

  /**
   * 記下一個檔案。同一個檔案只會有一筆。data 只有在寫不回原檔時才留複本。
   * only：這份複本是唯一的一份（手機存的檔），不能因為清單太長就清掉。
   */
  put: quietly(async ({ id, name, source = null, size, data, only }) => {
    const list = await all('recent');
    let old = list.find((item) => item.id === id);
    if (!old && source) for (const item of list) if (await sameFile(item.source, source)) old = item;
    if (!old && data) for (const item of list) if (!item.source && item.name === name && item.size === size && (!item.only || await sameData(item.id, data))) old = item;
    const item = { ...old, id: old?.id ?? id ?? crypto.randomUUID(), name, source, size: size ?? old?.size, when: Date.now(), only: only ?? old?.only };
    await run('recent', 'readwrite', (t) => t.objectStore('recent').put(item));
    if (data && (only || data.length <= COPY_LIMIT)) await run('copies', 'readwrite', (t) => t.objectStore('copies').put({ id: item.id, data, when: item.when }));
    await prune();
    return item;
  }),

  /** 補上縮圖，或改名字。 */
  update: quietly(async (id, values) => run('recent', 'readwrite', (t) => {
    const store = t.objectStore('recent');
    store.get(id).onsuccess = ({ target }) => target.result && store.put({ ...target.result, ...values });
  })),

  /** 留在瀏覽器裡的檔案複本。 */
  copy: quietly(async (id) => (await run('copies', 'readonly', (t) => t.objectStore('copies').get(id)))?.data ?? null),

  remove: quietly((id) => run(['recent', 'copies'], 'readwrite', (t) => {
    t.objectStore('recent').delete(id);
    t.objectStore('copies').delete(id);
  })),

  clear: quietly(() => run(['recent', 'copies'], 'readwrite', (t) => {
    t.objectStore('recent').clear();
    t.objectStore('copies').clear();
  })),
};

async function prune() {
  const items = (await all('recent')).filter((item) => !item.only).sort((a, b) => b.when - a.when);
  const drop = items.slice(RECENT_LIMIT).map((item) => item.id);
  let total = 0;
  for (const item of items.slice(0, RECENT_LIMIT)) {
    if (item.source) continue;
    total += item.size ?? 0;
    if (total > COPY_LIMIT) drop.push(item.id);
  }
  for (const id of drop) await recent.remove(id);
}

export const backups = {
  /** 還沒存檔的內容。開著的文件會佔住同名的鎖，別的視窗就不會拿來還原。 */
  list: quietly(async () => {
    const held = new Set((await navigator.locks?.query())?.held?.map((lock) => lock.name));
    return (await all('backups')).filter((item) => !held.has(`文件 ${item.id}`)).sort((a, b) => b.when - a.when);
  }),
  get: quietly((id) => run('backups', 'readonly', (t) => t.objectStore('backups').get(id))),
  put: quietly((item) => run('backups', 'readwrite', (t) => t.objectStore('backups').put(item), true)),
  remove: quietly((id) => run('backups', 'readwrite', (t) => t.objectStore('backups').delete(id))),
};

/** 文件開著的期間佔住鎖；傳回放開的函式。 */
export function hold(id) {
  let release = () => {};
  navigator.locks?.request(`文件 ${id}`, () => new Promise((resolve) => { release = resolve; })).catch(() => {});
  return () => release();
}

/** 請瀏覽器不要自己清掉存下來的東西。 */
export const keep = quietly(async () => await navigator.storage?.persisted?.() || await navigator.storage?.persist?.());
