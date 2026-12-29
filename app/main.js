// 把一切接起來：開檔、存檔、備份、回首頁。

import { Converter } from './convert.js';
import { ENGINE_URL, Editor, engineReady } from './editor.js';
import * as files from './files.js';
import { SAVE_AS, canOpen, extOf, kindOf, nameOf, saveExt, withExt } from './formats.js';
import * as home from './home.js';
import { change, isDark, onSettings, settings } from './settings.js';
import { backups, hold, keep, recent } from './store.js';
import { ask, h, megabytes, menu, toast, when } from './ui.js';

const $ = (selector) => document.querySelector(selector);
const { mac, canWrite } = files;

/**
 * 開著的文件。一個視窗一份。
 * @type {{ id: string, name: string, source: object|null, editor: Editor, dirty: boolean, fresh: boolean, release: () => void }|null}
 */
let doc = null;
let opening = null; // 正在開檔時的 AbortController
const converter = new Converter(ENGINE_URL);

class Cancelled extends Error {}

// ------------------------------------------------------------------ 畫面

function show(view) {
  $('#home').hidden = view !== 'home';
  $('#desk').hidden = view !== 'desk';
  if (view === 'home') {
    document.title = '文房';
    $('#holder').replaceChildren();
  }
}

function status(text) {
  if (!doc) return;
  $('#doc-name').textContent = doc.name;
  $('#doc-state').textContent = text ?? (doc.editor?.view ? '唯讀' : doc.dirty ? (canWrite ? '有修改還沒存' : '有修改還沒下載') : doc.fresh ? '還沒存檔' : canWrite ? '已存檔' : '');
  document.title = `${doc.dirty ? '● ' : ''}${doc.name}`;
  mac?.setDocument({ name: doc.name, path: doc.source?.path ?? null, edited: doc.dirty });
}

function setDirty(dirty) {
  if (!doc) return;
  doc.dirty = dirty;
  status();
}

// ------------------------------------------------------------------ 開檔

/**
 * @param {object} file
 * @param {string} file.name
 * @param {Uint8Array} file.data
 * @param {object|null} [file.source]  檔案在哪裡（files.js）；沒有就是新文件
 * @param {string} [file.id]           「最近的檔案」或備份的編號
 * @param {object} [file.backup]       從備份還原
 */
async function open({ name, data, source = null, id, fresh = false, backup }) {
  if (opening) return;
  const ext = extOf(name);
  if (!canOpen(ext)) return toast(ext ? `打不開 .${ext} 檔案。可以開 Word、Excel、PowerPoint、OpenDocument 和 PDF。` : `「${name}」沒有副檔名，不知道是哪一種檔案。`, { bad: true });
  if (!data.length) return toast(`「${name}」是空的檔案。`, { bad: true });
  if (!await leave()) return;

  const { signal } = opening = new AbortController();
  show('desk');
  doc = { id: id ?? crypto.randomUUID(), name, source, fresh, dirty: Boolean(backup), editor: null, release: () => {} };
  const { id: current } = doc;
  $('#opening').hidden = false;
  $('#opening-name').textContent = name;
  $('#opening-note').textContent = '正在打開';
  $('#opening-bar').removeAttribute('value');
  bar(false);
  status('');
  try {
    await engineReady(kindOf(ext), (loaded, total) => {
      $('#opening-bar').value = loaded / total;
      $('#opening-note').textContent = `第一次要先下載編輯器，之後不用。\n${megabytes(loaded)} / ${megabytes(total)} MB`;
    });
    signal.throwIfAborted();
    $('#opening-bar').removeAttribute('value');
    $('#opening-note').textContent = '正在打開';
    doc.release = hold(current);
    doc.editor = await Editor.open({
      holder: $('#holder'), converter, download: files.fetchRemote, signal,
      file: { name, data, ext: backup ? 'bin' : undefined, media: backup?.media },
      settings: { name: settings.name || mac?.userName || '我', dark: isDark(), compact: settings.toolbar === 'compact' || innerWidth < 700, small: innerWidth < 700 },
      onSave: save,
      onPassword: async () => {
        setDirty(true);
        while (doc?.saving) await new Promise((resolve) => setTimeout(resolve, 100));
        if (doc?.id === current || doc?.source) await save().catch(() => {});
      },
      onChange: (changed) => changed && setDirty(true), // 只有真的寫進檔案才算存好，所以不理會「沒有修改」
      onPrompt: () => { $('#opening').hidden = true; },
      onSaveAs: () => $('#save-as').click(),
      onError: (error) => toast(`編輯器出了狀況：${error.message}`, { bad: true, stay: 9000 }),
    });
    $('#opening').hidden = true;
    bar(true);
    if (backup) await backups.remove(backup.id);
    if (!fresh && !backup) {
      const item = await recent.put({ id: doc.id, name, source, size: data.length, data: source ? undefined : data });
      if (item) doc.id = item.id;
      setTimeout(picture, 1200);
    }
    status();
    doc.editor.focus();
  } catch (error) {
    if (signal.aborted) converter.stop(); // 檔案太大或轉換器卡住時，不要讓它一直跑
    close();
    show('home');
    home.refresh(actions);
    if (signal.aborted) return;
    console.error(error, error.cause);
    const reason = error.cause?.exitCode === 90 || error.cause?.exitCode === 91 ? '密碼不對。' : error.offline ? '編輯器還沒下載完，請連上網路再試一次。' : '檔案可能損壞，或不是這種格式。';
    toast(`打不開「${name}」。${reason}`, { bad: true, stay: 9000 });
  } finally {
    opening = null;
  }
}

/** 還沒開好時，按鈕不能用。 */
function bar(ready) {
  const view = doc?.editor?.view;
  $('#save').disabled = !ready || view;
  for (const id of ['#save-as', '#print']) $(id).disabled = !ready;
  $('#save').textContent = canWrite ? '存檔' : '下載';
}

async function picture() {
  const current = doc;
  const thumb = await current?.editor?.thumbnail().catch(() => null);
  if (thumb && doc === current) {
    await recent.picture(current.id, thumb);
    current.thumb = thumb;
  }
}

function close() {
  doc?.editor?.close();
  doc?.release();
  doc = null;
  mac?.setDocument({ name: '文房', path: null, edited: false });
}

/** 離開目前的文件前，先問要不要存。傳回可不可以離開。 */
async function leave() {
  if (!doc) return true;
  if (doc.dirty) {
    const answer = await ask({
      title: canWrite ? '要存檔嗎？' : '要下載嗎？', body: `「${doc.name}」有修改還沒${canWrite ? '存' : '下載'}。`,
      buttons: [{ label: '取消', value: 'stay' }, { label: canWrite ? '不要存' : '不要下載', value: 'drop', danger: true }, { label: canWrite ? '存檔' : '下載', value: 'save', main: true }],
    });
    if (answer !== 'save' && answer !== 'drop') return false;
    if (answer === 'save' && !await requestSave()) return false;
    await backups.remove(doc.id);
  }
  close();
  return true;
}

async function goHome() {
  if (opening) return opening.abort(); // 不等了，或忘了密碼
  if (!await leave()) return;
  show('home');
  home.refresh(actions);
  scrollTo(0, 0);
}

// ------------------------------------------------------------------ 存檔

/** 請編輯器存檔：它會先收好正在輸入的內容，再呼叫 save()。 */
function requestSave() {
  if (!doc?.editor || doc.editor.view) return Promise.resolve(false);
  return new Promise((resolve) => {
    doc.waiting = resolve;
    doc.editor.requestSave();
    setTimeout(() => doc?.waiting === resolve && !doc.saving && save().catch(() => {}), 1200); // 編輯器覺得沒東西要存時不會呼叫
  });
}

async function save() {
  const current = doc;
  if (!current?.editor || current.saving) return;
  current.saving = true;
  try {
    const ext = saveExt(current.editor.ext);
    let target = current;
    if (!current.source || ext !== current.editor.ext) {
      if (ext !== current.editor.ext && canWrite && !current.converted) {
        current.converted = await ask({
          title: `存成 .${ext}`, body: `${nameOf(current.editor.ext)}存不下所有的格式，所以會另外存成 ${nameOf(ext)}（.${ext}）。原來的檔案不會動。`,
          buttons: [{ label: '取消', value: false }, { label: '繼續', value: true, main: true }],
        });
        if (!current.converted) throw new Cancelled();
      }
      target = await files.pickSave(withExt(current.name, ext));
      if (!target) throw new Cancelled();
    }
    await put(current, target, ext);
    current.waiting?.(true);
  } catch (error) {
    current.waiting?.(false);
    status();
    if (!(error instanceof Cancelled) && error?.name !== 'AbortError') trouble(error);
    throw error; // 編輯器會知道沒有存成
  } finally {
    current.waiting = null;
    current.saving = false;
  }
}

/** 轉檔、寫入、更新紀錄。 */
async function put(current, { name, source }, ext) {
  status(canWrite ? '存檔中…' : '準備下載…');
  const stamp = current.editor.stamp();
  const data = await current.editor.export(ext);
  if (source?.path && await mac.changed(source.path, source.stamp)) {
    const go = await ask({
      title: '這個檔案被別的程式改過', body: `你開著「${name}」的時候，它在別的地方被存過一次。現在存下去會蓋掉那些修改。`,
      buttons: [{ label: '取消', value: false }, { label: '蓋過去', value: true, danger: true }],
    });
    if (!go) throw new Cancelled();
    source = { path: source.path };
  }
  const place = await files.write({ name, source }, data);
  Object.assign(current, { name, source: place, fresh: false });
  current.editor.ext = ext;
  current.dirty = current.editor.stamp() !== stamp && current.editor.modified; // 存檔途中又改了，就還是「有修改」
  const item = await recent.put({ id: current.id, name, source: place, size: data.length, data: place ? undefined : data });
  if (item) current.id = item.id;
  await backups.remove(current.id);
  if (!place) keep();
  if (doc === current) {
    status(canWrite ? `已存檔 ${when(Date.now()).split(' ').pop()}` : '已下載');
    picture();
  }
}

async function saveAs(ext) {
  const current = doc;
  if (!current?.editor || current.saving) return;
  current.saving = true;
  try {
    const target = await files.pickSave(withExt(current.name, ext));
    if (!target) return;
    current.editor.flush();
    const copy = ext === 'pdf' && current.editor.kind !== 'pdf'; // 匯出 PDF，繼續編輯原來的檔案
    if (!copy) return await put(current, target, ext);
    status('正在做成 PDF…');
    const place = await files.write(target, await current.editor.export('pdf'));
    status();
    toast(place ? `已存成「${target.name}」。` : `已下載「${target.name}」。`, place?.path ? { action: { label: '在 Finder 顯示', run: () => mac.reveal(place.path) } } : {});
  } catch (error) {
    status();
    if (!(error instanceof Cancelled) && error?.name !== 'AbortError') trouble(error);
  } finally {
    current.saving = false;
  }
}

function trouble(error) {
  console.error('存檔失敗', error, error.log);
  const reasons = {
    NotAllowedError: '沒有寫入這個檔案的權限。',
    NotFoundError: '原來的檔案不見了，可能被移走或刪掉。',
    NoModificationAllowedError: '檔案正被別的程式使用。',
    QuotaExceededError: '磁碟空間不夠。',
  };
  toast(`沒有存成功。${reasons[error.name] ?? error.reason ?? ''}修改還在，可以另存新檔。`, { bad: true, stay: 0, action: { label: '另存新檔', run: () => saveAs(saveExt(doc.editor.ext)) } });
}

// ------------------------------------------------------------------ 備份
//
// 有修改還沒存的時候，每隔幾秒看一次：停下來沒在打字就留一份備份，一直打字也最多隔一分鐘。
// 視窗當掉或不小心關掉，下次在首頁可以接回來。

let last = { stamp: null, saved: null, time: 0 };

setInterval(async () => {
  const current = doc;
  if (!current?.dirty || !current.editor?.ready || current.saving || current.editor.kind === 'pdf') return;
  const stamp = current.editor.stamp();
  const resting = stamp === last.stamp;
  last.stamp = stamp;
  if (stamp === last.saved || (!resting && Date.now() - last.time < 60000)) return;
  last.saved = stamp;
  last.time = Date.now();
  try {
    const { data, media } = current.editor.snapshot();
    await backups.put({ id: current.id, name: withExt(current.name, saveExt(extOf(current.name))), kind: current.editor.kind, source: current.source, when: Date.now(), data, media, thumb: current.thumb });
    if (doc === current && !current.dirty) await backups.remove(current.id);
  } catch (error) {
    console.warn('備份失敗', error);
  }
}, 4000);

addEventListener('beforeunload', (event) => {
  if (doc?.dirty && !mac) event.preventDefault(); // Mac app 由 onCommand('close') 處理
});

// ------------------------------------------------------------------ 動作

const actions = {
  async openFile() {
    try {
      engineReady('word', undefined, 4).catch(() => {}); // 使用者選檔案的時候就先下載
      const file = await files.pickOpen();
      if (file) await open(file);
    } catch (error) {
      home.failed(error, '讀不到這個檔案。');
    }
  },

  async openTemplate(path, name) {
    try {
      const response = await fetch(`templates/${path}`);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      await open({ name, data: new Uint8Array(await response.arrayBuffer()), fresh: true });
    } catch (error) {
      home.failed(error, '下載不到範本。請檢查網路後再試一次。');
    }
  },

  async openRecent(item) {
    try {
      const file = item.source ? await files.reopen(item.source) : { name: item.name, data: await recent.copy(item.id), source: null };
      if (file?.data) return await open({ ...file, id: item.id });
      if (file) throw Object.assign(new Error('沒有複本'), { name: 'NotFoundError' });
    } catch (error) {
      console.warn(error);
      const gone = error.name === 'NotFoundError' || error.code === 'ENOENT';
      toast(gone ? `找不到「${item.name}」，可能被移走、改名或刪掉了。` : `讀不到「${item.name}」。`, {
        bad: true, action: { label: '從清單移除', run: async () => { await recent.remove(item.id); home.refresh(actions); } },
      });
    }
  },

  openBackup: (item) => open({ name: item.name, data: item.data, source: item.source, id: item.id, backup: item }),
};

function showSettings() {
  const name = h('input', { type: 'text', value: settings.name, placeholder: mac?.userName ?? '我', maxlength: '40', autocomplete: 'name' });
  const choice = (key, legend, options) => h('fieldset', {}, h('legend', {}, legend), h('div', { class: 'choices' }, options.map(([value, label]) => h('label', {},
    h('input', { type: 'radio', name: key, value, checked: settings[key] === value, onchange: () => change({ [key]: value }) }), h('span', {}, label)))));
  ask({
    title: '設定',
    body: [
      h('label', { class: 'field' }, h('span', {}, '你的名字'), h('small', {}, '寫註解、追蹤修訂時顯示。下次開檔生效。'), name),
      choice('theme', '外觀', [['auto', '跟著系統'], ['light', '淺色'], ['dark', '深色']]),
      choice('toolbar', '工具列（下次開檔生效）', [['full', '完整'], ['compact', '收起來']]),
    ],
    buttons: [{ label: '完成', value: true, main: true }],
  }).then(() => change({ name: name.value.trim() }));
}

function showAbout() {
  const link = (href, text) => h('a', { href, target: '_blank', rel: 'noopener' }, text);
  ask({
    title: '關於文房', wide: true,
    body: [
      '文房可以開啟、編輯 Word、Excel、PowerPoint 和 PDF 檔案。檔案只在這台裝置裡處理，不會上傳。',
      h('p', {}, `編輯器是 ONLYOFFICE ${home.engineVersion} 的修改版（2026 年 12 月 29 日修改）。原作是 Ascensio System SIA，以 AGPL-3.0 授權；文房和 ONLYOFFICE、Microsoft 沒有合作關係。`),
      h('p', {}, '文房也以 AGPL-3.0 公開。', link('https://github.com/xieyaozhong/word', '看原始碼'), '、', link('LICENSE', '授權全文'), '、', link('NOTICE.md', '用到的作品'), '。'),
      h('p', {}, '不負任何擔保責任。重要的檔案請留一份原檔。'),
    ],
    buttons: [{ label: '關閉', value: true, main: true }],
  });
}

// ------------------------------------------------------------------ 接上按鈕

$('#to-home').onclick = goHome;
$('#save').onclick = () => requestSave();
$('#print').onclick = () => doc?.editor.print();
$('#save-as').onclick = ({ currentTarget }) => menu(currentTarget, SAVE_AS[doc.editor.kind].map((ext) => ({ label: nameOf(ext), hint: `.${ext}`, run: () => saveAs(ext) })));
$('#more').onclick = ({ currentTarget }) => menu(currentTarget, [
  ...(innerWidth <= 640 && doc?.editor ? [{ label: '列印', run: () => doc.editor.print() }] : []),
  { label: '深色', checked: isDark(), run: () => change({ theme: isDark() ? 'light' : 'dark' }) },
  { label: '設定', run: showSettings },
  '-',
  { label: '關於與授權', run: showAbout },
]);
$('#open-settings').onclick = showSettings;
$('#open-about').onclick = showAbout;
onSettings(() => doc?.editor?.setDark(isDark()));

const commands = {
  open: actions.openFile,
  'new-word': () => $('[data-new=word]').click(),
  'new-cell': () => $('[data-new=cell]').click(),
  'new-slide': () => $('[data-new=slide]').click(),
  save: requestSave,
  'save-as': () => doc?.editor && $('#save-as').click(),
  pdf: () => doc?.editor && saveAs('pdf'),
  print: () => doc?.editor?.print(),
  undo: () => doc?.editor?.undo(),
  redo: () => doc?.editor?.redo(),
  home: goHome,
  theme: () => change({ theme: isDark() ? 'light' : 'dark' }),
  settings: showSettings,
  about: showAbout,
  'open-file': (file) => open(files.fromMac(file)),
  close: async () => (await leave() ? mac.close() : mac.stay()),
};

addEventListener('keydown', (event) => {
  if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return;
  const command = { s: doc && 'save', o: 'open', p: doc && 'print' }[event.key];
  if (!command) return;
  event.preventDefault();
  commands[command]();
});

// 把檔案拖進來。編輯器自己也收拖曳（插入圖片），所以只在首頁處理。
let over = 0;
const hasFile = (event) => !doc && [...event.dataTransfer?.types ?? []].includes('Files');
addEventListener('dragenter', (event) => { if (hasFile(event)) $('#drop').hidden = ++over < 1; });
addEventListener('dragleave', (event) => { if (hasFile(event)) $('#drop').hidden = --over < 1; });
addEventListener('dragover', (event) => hasFile(event) && event.preventDefault());
addEventListener('drop', async (event) => {
  if (!hasFile(event)) return;
  event.preventDefault();
  over = 0;
  $('#drop').hidden = true;
  try {
    const file = await files.dropped(event.dataTransfer);
    if (file) await open(file);
  } catch (error) {
    home.failed(error, '讀不到這個檔案。');
  }
});

home.setUp(actions);

if (mac) {
  document.documentElement.classList.add('mac');
  mac.onCommand((name, value) => commands[name]?.(value));
  mac.onFullScreen((full) => document.documentElement.classList.toggle('full', full));
  // 編輯器要列印時會呼叫這裡（tools/engine/patch.py），改用 macOS 的列印視窗
  window.wenfangPrint = async (url) => {
    try {
      await mac.print(new Uint8Array(await (await fetch(url)).arrayBuffer()), doc?.name ?? '文房');
    } catch (error) {
      console.error(error);
      toast('沒辦法列印。可以先「輸出成 PDF」，再用「預覽程式」印。', { bad: true });
    }
  };
  mac.ready();
} else {
  // 裝成 app 之後，從檔案總管點兩下開啟
  window.launchQueue?.setConsumer(async ({ files: [handle] }) => {
    if (handle) await open({ name: handle.name, data: new Uint8Array(await (await handle.getFile()).arrayBuffer()), source: { handle } });
  });
}
window.wenfangDebug = { get doc() { return doc; }, open, requestSave, saveAs, converter };
