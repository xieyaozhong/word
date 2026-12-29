// 檔案從哪裡來、存到哪裡去。四種情形：
//
//   Mac app            直接讀寫檔案（window.wenfang，由 mac/preload.js 提供）
//   Chrome、Edge       使用者選過的檔案，瀏覽器會給讀寫權限，存檔直接寫回原檔
//   Safari、Firefox    瀏覽器不能寫回原檔：存檔改成下載，另外留一份複本在瀏覽器裡
//   iPhone、iPad       也不能寫回原檔，又沒有「下載」的習慣：檔案就留在文房裡，
//                      要傳給別人、放到「檔案」或列印時，打開系統的分享選單
//
// source 表示檔案的位置：{ path, stamp }、{ handle } 或 null。

import { OPENABLE, extOf, mimeOf, nameOf, withExt } from './formats.js';

export const mac = window.wenfang ?? null;
export const canWrite = Boolean(mac || window.showSaveFilePicker);

const { userAgent, maxTouchPoints } = navigator;
export const ios = /iPhone|iPad|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1); // iPad 自稱是 Mac
export const touch = ios || matchMedia('(pointer: coarse)').matches; // 用手指操作
export const keeps = touch && !canWrite; // 檔案留在文房裡
export const installed = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches; // 從主畫面打開的

const bytes = async (file) => new Uint8Array(await file.arrayBuffer());
const cancelled = (error) => error?.name === 'AbortError';

/** @returns {Promise<{ name: string, data: Uint8Array, source: object|null }|null>} */
export async function pickOpen() {
  if (mac) {
    const file = await mac.pickOpen(OPENABLE);
    return file && fromMac(file);
  }
  if (window.showOpenFilePicker) {
    try {
      const [handle] = await showOpenFilePicker({
        id: 'wenfang', types: [{ description: '文件、試算表、簡報、PDF', accept: { 'application/octet-stream': OPENABLE.map((ext) => `.${ext}`) } }],
      });
      return await fromHandle(handle);
    } catch (error) {
      if (cancelled(error)) return null;
      throw error;
    }
  }
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    // 手機認不得的副檔名會變成不能選，所以不限制；iPhone 寫成「任何檔案」才會直接打開「檔案」，不先問要不要拍照
    input.accept = ios ? 'application/octet-stream' : touch ? '' : OPENABLE.map((ext) => `.${ext}`).join(',');
    input.hidden = true;
    document.body.append(input); // 沒放進頁面的話，iPhone 有時會在選檔案的時候就把它收掉
    const done = (value) => { input.remove(); resolve(value); };
    input.onchange = async () => done(input.files[0] ? { name: input.files[0].name, data: await bytes(input.files[0]), source: null } : null);
    input.oncancel = () => done(null);
    input.click();
  });
}

export const fromMac = ({ name, path, data, stamp }) => ({ name, data: new Uint8Array(data), source: { path, stamp } });

async function fromHandle(handle) {
  const file = await handle.getFile();
  return { name: file.name, data: await bytes(file), source: { handle } };
}

/** 再開一次「最近的檔案」。檔案不見或沒有權限時會丟出錯誤。 */
export async function reopen(source) {
  if (source.path) return fromMac(await mac.read(source.path));
  if (await source.handle.queryPermission({ mode: 'read' }) !== 'granted' && await source.handle.requestPermission({ mode: 'read' }) !== 'granted') return null;
  return fromHandle(source.handle);
}

/** 拖進視窗的檔案。要在事件裡同步呼叫。 */
export function dropped(transfer) {
  const items = [...transfer.items].filter((item) => item.kind === 'file');
  if (!items.length) return null;
  const file = items[0].getAsFile();
  const path = mac?.pathOf(file);
  if (path) return mac.read(path).then(fromMac);
  if (items[0].getAsFileSystemHandle) return items[0].getAsFileSystemHandle().then((handle) => (handle.kind === 'file' ? fromHandle(handle) : null));
  return bytes(file).then((data) => ({ name: file.name, data, source: null }));
}

/**
 * 選存檔的位置。
 * @returns {Promise<{ name: string, source: object|null }|null>}  取消是 null
 */
export async function pickSave(name, exts = [extOf(name)]) {
  if (mac) {
    const path = await mac.pickSave(name, exts.map((ext) => ({ name: nameOf(ext), extensions: [ext] })));
    return path && { name: path.split('/').pop(), source: { path } };
  }
  if (window.showSaveFilePicker) {
    try {
      const handle = await showSaveFilePicker({
        id: 'wenfang', suggestedName: name, types: exts.map((ext) => ({ description: nameOf(ext), accept: { [mimeOf(ext)]: [`.${ext}`] } })),
      });
      return { name: exts.includes(extOf(handle.name)) ? handle.name : withExt(handle.name, exts[0]), source: { handle } };
    } catch (error) {
      if (cancelled(error)) return null;
      throw error;
    }
  }
  return { name, source: null };
}

/**
 * 寫入檔案。沒有 source（瀏覽器不給寫）就下載。
 * @returns {Promise<object|null>} 更新過的 source
 */
export async function write({ name, source }, data) {
  if (source?.path) return { path: source.path, stamp: await mac.write(source.path, data, source.stamp) };
  if (source?.handle) {
    if (await source.handle.queryPermission({ mode: 'readwrite' }) !== 'granted' && await source.handle.requestPermission({ mode: 'readwrite' }) !== 'granted') {
      throw Object.assign(new Error('沒有寫入這個檔案的權限'), { name: 'NotAllowedError' });
    }
    const stream = await source.handle.createWritable();
    try {
      await stream.write(data);
      await stream.close();
    } catch (error) {
      await stream.abort?.().catch(() => {});
      throw error;
    }
    return source;
  }
  if (!keeps) download(new File([data], name, { type: mimeOf(extOf(name)) }));
  return null;
}

/**
 * 打開系統的分享選單：存到「檔案」、傳給別人、列印都在裡面。
 * 瀏覽器只准許在使用者剛點過的時候分享。準備檔案花太久，就要請他再點一次。
 * @param {string} name
 * @param {Uint8Array} data
 * @param {() => Promise<boolean>} again  請使用者再點一次；傳回他要不要
 */
export async function share(name, data, again) {
  const file = new File([data], name, { type: mimeOf(extOf(name)) });
  if (!navigator.canShare?.({ files: [file] })) {
    if (ios && installed) throw new Error('不能分享'); // 主畫面上的 app 一下載，就會跳到回不來的預覽畫面
    return download(file);
  }
  try {
    await navigator.share({ files: [file] });
  } catch (error) {
    if (error?.name !== 'NotAllowedError') throw error;
    if (!await again()) throw new DOMException('取消了', 'AbortError');
    await navigator.share({ files: [file] });
  }
}

function download(file) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(file);
  link.download = file.name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60000);
}

/** 抓網路上的圖片，放進文件。瀏覽器只能抓允許跨站的圖片；Mac app 沒有這個限制。 */
export async function fetchRemote(url) {
  if (mac) return mac.fetchRemote(url);
  const response = await fetch(url, { credentials: 'omit' });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return { data: await bytes(response), type: response.headers.get('Content-Type') ?? '' };
}
