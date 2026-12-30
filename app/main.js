// 把一切接起來：開檔、存檔、備份、回首頁。

import { Converter, converterFor } from './convert.js';
import { ENGINE_URL, Editor, engineReady, fetchEngine, insist, isCurrent, prepare, tidy } from './editor.js';
import * as files from './files.js';
import { SAVE_AS, baseOf, canOpen, extOf, kindOf, nameOf, saveExt, withExt } from './formats.js';
import * as home from './home.js';
import { change, isDark, onSettings, settings } from './settings.js';
import { fit, follow } from './screen.js';
import { backups, hold, keep, recent } from './store.js';
import { ask, h, icon, megabytes, menu, toast, when } from './ui.js';

const $ = (selector) => document.querySelector(selector);
const { mac, canWrite, keeps, touch, ios, installed } = files;

/**
 * 開著的文件。一個視窗一份。
 * @type {{ id: string, name: string, source: object|null, editor: Editor, dirty: boolean, fresh: boolean, release: () => void }|null}
 */
let doc = null;
let opening = null; // 正在開檔時的 AbortController
const converter = new Converter(ENGINE_URL);

class Cancelled extends Error {}

/** 編輯畫面有兩種：手機用手指操作的，平板和電腦用完整的工具列。手機、平板可以在「更多」裡換。 */
const phone = touch && Math.min(screen.width, screen.height) < 600;
const usesTouch = () => touch && (settings.layout === 'auto' ? phone : settings.layout === 'touch');
/** 開這種檔案要先下載哪一份清單（engine/…/warm.json）。 */
const parts = (kind) => (usesTouch() && ['word', 'cell', 'slide', 'more'].includes(kind) ? `touch-${kind}` : kind);
/** 編輯器的樣子。 */
const look = () => ({ name: settings.name || mac?.userName || '我', dark: isDark(), compact: settings.toolbar === 'compact' || innerWidth < 700, small: innerWidth < 700, narrow: innerWidth < 1100, touch: usesTouch() });

// ------------------------------------------------------------------ 畫面

function show(view) {
  $('#home').hidden = view !== 'home';
  const desk = $('#desk');
  desk.hidden = view !== 'desk';
  desk.classList.remove('waiting');
  desk.inert = false;
  if (view === 'home') {
    document.title = '文房';
    $('#holder').replaceChildren();
    if (outdated) return location.reload();
    getReady();
  }
}

// 打開文房時先用存好的檔案，同時在背景看有沒有新版（sw.js）。有的話，剛打開、還沒做任何動作就直接換；否則等回到首頁。
let outdated = false;
let used = false;
for (const type of ['pointerdown', 'keydown', 'dragenter']) addEventListener(type, () => { used = true; }, { once: true, capture: true });
function renewed() {
  outdated = true;
  if (!doc && !opening && !used) location.reload();
}
navigator.serviceWorker?.addEventListener('message', ({ data }) => data === 'updated' && renewed());
navigator.serviceWorker?.addEventListener('controllerchange', async () => {
  if (!await isCurrent()) renewed(); // 新版已經接手，這一頁還是舊的
});

// ------------------------------------------------------------------ 先準備好
//
// 載入編輯器要一兩秒，第一次還要下載。首頁閒著的時候就先做，在看不見的地方等著，點下去只要讀檔案。

let turn = 0;

/** 上次開的是哪一種檔案，下次多半也是。 */
const lastKind = {
  get() { try { return localStorage.getItem('wenfang:kind'); } catch { return null; } },
  set(kind) { try { if (['word', 'cell', 'slide'].includes(kind)) localStorage.setItem('wenfang:kind', kind); } catch { /* 沒有就算了 */ } },
};

async function getReady() {
  const mine = ++turn;
  if (navigator.connection?.saveData || navigator.deviceMemory < 2) return; // 使用者要省流量，或記憶體很少
  const start = Date.now();
  const rest = async (until) => { // 傳回首頁是不是還閒著
    await new Promise((resolve) => setTimeout(resolve, start + until - Date.now()));
    return mine === turn && !doc && !opening && !document.hidden;
  };
  const last = lastKind.get();
  const kind = last ?? 'word';
  try {
    if (!await rest(300)) return;
    const engine = fetchEngine([parts(kind), 'zh', 'lite'], { background: true });
    let failed = false;
    engine.all.catch(() => { failed = true; });
    await engine.code;
    if (failed || !await rest(touch ? 1200 : 700)) return; // 剛打開時可能正在捲動，先不要佔用處理器
    const desk = $('#desk');
    desk.hidden = false; // 要真的排在畫面上，編輯器才量得到大小
    desk.classList.add('waiting');
    desk.inert = true;
    await prepare($('#holder'), kind, look());
    await engine.all;
    if (!await rest(0)) return;
    converter.warmUp();
    tidy();
    if (last) await engineReady(['word', 'cell', 'slide', 'pdf'].map(parts)); // 會用到文房的人，其他種類也先下載
  } catch (error) {
    console.warn('還沒辦法先載入編輯器', error);
  }
}

function status(text) {
  if (!doc) return;
  $('#doc-name').textContent = doc.name;
  $('#doc-state').textContent = text ?? (doc.editor?.view ? '唯讀'
    : doc.dirty ? (keeps ? (doc.kept === doc.editor?.stamp() ? '已存檔' : '有修改') : canWrite ? '有修改還沒存' : '有修改還沒下載')
      : doc.fresh ? (keeps ? '' : '還沒存檔') : canWrite || keeps ? '已存檔' : '');
  document.title = `${doc.dirty ? '● ' : ''}${doc.name}`;
  mac?.setDocument({ name: doc.name, path: doc.source?.path ?? null, edited: doc.dirty });
}

// 少見的字要用到才下載（tools/engine/editor.js）。下載不到的時候，那個字會是空白的
let told = 0;
window.wenfangGlyphs = () => {
  if (Date.now() - told < 60000) return;
  told = Date.now();
  toast('有些少見的字還沒下載，暫時是空白的。連上網路就會補上。', { stay: 8000 });
};

function setDirty(dirty) {
  if (!doc) return;
  doc.dirty = dirty;
  status();
}

/** 離開之前先收好正在輸入的儲存格。它要收好才算修改，編輯器的通知又會晚一步，所以直接問。 */
function settle() {
  const editor = doc?.editor;
  if (editor?.ready && !editor.view && editor.flush() && editor.modified && !doc.dirty) setDirty(true);
}

// ------------------------------------------------------------------ 開檔

/**
 * @param {object} file
 * @param {string} file.name
 * @param {Uint8Array} file.data
 * @param {object|null} [file.source]  檔案在哪裡（files.js）；沒有就是新文件
 * @param {string} [file.id]           「最近的檔案」或備份的編號
 * @param {object} [file.backup]       從備份還原
 * @param {boolean} [file.dirty]       有沒有還沒存的修改
 * @param {boolean} [file.ready]       內容已經是編輯器自己的格式，不用轉檔（空白檔案和範本）
 * @param {boolean} [file.blank]       空白檔案，還用不到中文字型
 */
async function open({ name, data, source = null, id, fresh = false, backup, dirty = Boolean(backup), ready = false, blank = false }) {
  if (opening) return;
  const ext = extOf(name);
  if (!canOpen(ext)) return toast(ext ? `打不開 .${ext} 檔案。可以開 Word、Excel、PowerPoint、OpenDocument 和 PDF。` : `「${name}」沒有副檔名，不知道是哪一種檔案。`, { bad: true });
  if (!data.length) return toast(`「${name}」是空的檔案。`, { bad: true });
  if (!await leave()) return;

  const kind = kindOf(ext);
  const native = ready || Boolean(backup && !backup.whole);
  const { signal } = opening = new AbortController();
  show('desk');
  const current = doc = { id: id ?? crypto.randomUUID(), name, source, fresh, dirty, editor: null, release: () => {} };
  $('#opening').hidden = false;
  $('#opening-name').textContent = name;
  $('#opening-note').textContent = '正在打開';
  $('#opening-bar').removeAttribute('value');
  bar(false);
  status('');
  try {
    // 下載、載入編輯器、轉檔同時進行
    const engine = fetchEngine([parts(kind), !blank && kind !== 'pdf' && 'zh', !native && ext !== 'pdf' && converterFor(ext)].filter(Boolean), {
      onProgress(loaded, total) {
        if (loaded < total) $('#opening-bar').value = loaded / total;
        else $('#opening-bar').removeAttribute('value');
        $('#opening-note').textContent = loaded < total ? `第一次要先下載編輯器，之後不用。\n${megabytes(loaded)} / ${megabytes(total)} MB` : '正在打開';
      },
    });
    engine.all.catch((error) => opening?.signal === signal && opening.abort(error)); // 連不上網路
    await engine.code;
    signal.throwIfAborted();
    current.release = hold(current.id);
    const editor = await Editor.open({
      holder: $('#holder'), converter, download: files.fetchRemote, signal,
      file: { name, data, ext: native ? 'bin' : undefined, media: backup?.media, password: backup?.password },
      settings: look(),
      onSave: save,
      onPassword: async () => {
        setDirty(true);
        while (doc?.saving) await new Promise((resolve) => setTimeout(resolve, 100));
        if (doc === current || doc?.source) await save().catch(() => {});
      },
      onChange: (changed) => changed && setDirty(true), // 只有真的寫進檔案才算存好，所以不理會「沒有修改」
      onPrompt: () => { $('#opening').hidden = true; },
      onSaveAs: () => $('#save-as').click(),
      onError: (error) => toast(`編輯器出了狀況：${error.message}`, { bad: true, stay: 9000 }),
    });
    current.editor = editor;
    opening = null;
    $('#opening').hidden = true;
    bar(true);
    follow(editor);
    if (keeps) editor.frame.contentWindow.onbeforeunload = null; // 編輯器也會自己問
    if (backup) current.kept = editor.stamp(); // 內容就是備份，不用馬上再留一次
    status();
    if (touch) editor.rest();
    else editor.focus();
    lastKind.set(kind);
    if (!fresh && !backup) {
      const item = await recent.put({ id: current.id, name, source, size: data.length, data: source ? undefined : data });
      if (item) current.id = item.id;
      setTimeout(() => doc === current && picture(), 1200);
    }
    if (native) setTimeout(() => engineReady(['zh', converterFor(saveExt(ext))]).catch(() => {}), 1000); // 打字、存檔時才會用到的
  } catch (error) {
    if (opening?.signal !== signal) return void console.warn(error); // 已經開好了，是後面的紀錄沒寫成
    const given = signal.aborted && !signal.reason.offline; // 使用者不等了
    if (signal.aborted) converter.stop(); // 檔案太大或轉換器卡住時，不要讓它一直跑
    opening = null;
    close();
    show('home');
    home.refresh(actions);
    if (given) return;
    console.error(error, error.cause);
    const reason = error.cause?.exitCode === 90 || error.cause?.exitCode === 91 ? '密碼不對。' : error.offline || error.cause?.offline ? '編輯器還沒下載完，請連上網路再試一次。'
      : error.unsupported ? `這個瀏覽器或無痕視窗不能編輯，請用${ios ? ' Safari ' : '一般視窗'}打開文房。` : '檔案可能損壞，或不是這種格式。';
    toast(`打不開「${name}」。${reason}`, { bad: true, stay: 9000 });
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
    await recent.update(current.id, { thumb });
    current.thumb = thumb;
  }
}

function close() {
  follow(null);
  doc?.editor?.close();
  doc?.release();
  doc = null;
  mac?.setDocument({ name: '文房', path: null, edited: false });
}

/** 離開目前的文件前，先問要不要存。傳回可不可以離開。 */
async function leave() {
  if (!doc) return true;
  settle();
  if (doc.dirty && keeps) {
    // 檔案留在文房裡，不用問；萬一轉檔失敗，備份也還在
    if (!await requestSave() && !await backup()) {
      const sure = await ask({
        title: '修改存不下來', body: `「${doc.name}」還沒存好就離開的話，這次的修改會不見。可以先按「分享」傳出去。`,
        buttons: [{ label: '離開', value: true, danger: true }, { label: '留在這裡', value: false, main: true }],
      });
      if (!sure) return false;
    }
  } else if (doc.dirty) {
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
  trace.clear();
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
  status(canWrite || keeps ? '存檔中…' : '準備下載…');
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
  const item = await recent.put({ id: current.id, name, source: place, size: data.length, data: place ? undefined : data, only: keeps || undefined });
  if (keeps && !item) throw Object.assign(new Error('存不進瀏覽器'), { name: 'QuotaExceededError' });
  if (!current.dirty) await backups.remove(current.id);
  if (item) current.id = item.id;
  if (!place) keep();
  if (doc === current) {
    status(current.dirty ? undefined : canWrite ? `已存檔 ${when(Date.now()).split(' ').pop()}` : keeps ? '已存檔' : '已下載');
    picture();
  }
  return data;
}

/** 手機、平板：打開系統的分享選單，存到「檔案」或傳給別人。print：做成 PDF 去列印。 */
async function send(ext, { print = false } = {}) {
  const current = doc;
  if (!current?.editor || current.saving) return;
  current.saving = true;
  try {
    const { editor } = current;
    editor.flush();
    const name = withExt(current.name, ext);
    let data;
    if (ext === saveExt(editor.ext) && !editor.view && !print) data = await put(current, { name, source: null }, ext); // 順便存好
    else {
      let everything;
      if (ext === 'pdf' && editor.touch && editor.sheets > 1) {
        everything = await ask({
          title: print ? '要列印哪些工作表？' : '要把哪些工作表做成 PDF？',
          buttons: [{ label: '只要這一張', value: false }, { label: `全部 ${editor.sheets} 張`, value: true, main: true }],
        });
        if (everything === undefined) return;
      }
      status(ext === 'pdf' ? '正在做成 PDF…' : '準備中…');
      data = await editor.export(ext, everything);
      status();
    }
    const again = () => ask(print ? {
      title: '準備好了', body: ios ? '按「列印」打開選單，再往下找「列印」。' : '按「列印」，再選一個能列印的 app。',
      buttons: [{ label: '取消', value: false }, { label: '列印', value: true, main: true }],
    } : {
      title: '檔案準備好了', body: `「${name}」可以存到「檔案」，或傳給別人。`,
      buttons: [{ label: '取消', value: false }, { label: '分享', value: true, main: true }],
    });
    if (print && !await again()) return;
    await files.share(name, data, again);
  } catch (error) {
    status();
    if (error?.name !== 'AbortError') trouble(error);
  } finally {
    current.saving = false;
  }
}

function print() {
  if (!doc?.editor) return;
  if (touch && !mac) send('pdf', { print: true }); // 手機的網頁不能直接印出文件
  else doc.editor.print();
}

/** 改檔名（檔案留在文房裡的時候；別的情形由「另存新檔」決定）。 */
async function rename() {
  const current = doc;
  if (!current?.editor) return;
  const field = h('input', { type: 'text', value: baseOf(current.name), maxlength: '120', autocomplete: 'off', autocapitalize: 'off', enterkeyhint: 'done', 'aria-label': '檔名' });
  const go = await ask({ title: '檔名', body: h('div', { class: 'field' }, field), buttons: [{ label: '取消', value: false }, { label: '完成', value: true, main: true }] });
  const name = field.value.replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').trim();
  if (!go || !name || doc !== current) return;
  current.name = `${name}.${extOf(current.name)}`;
  await recent.update(current.id, { name: current.name });
  if (current.dirty) {
    current.kept = null;
    await backup(current);
  }
  status();
}

/** 換成另一種編輯畫面。內容原封不動搬過去，但不能再復原先前的動作。 */
async function relayout(layout) {
  const current = doc;
  if (!current?.editor || opening || current.saving) return;
  change({ layout });
  settle();
  if (current.dirty) await backup(current); // 萬一開不起來，修改還在
  const { id, name, source, fresh, dirty, editor } = current;
  const { data, media } = editor.snapshot();
  const { password } = editor;
  close();
  await open({ name, data, source, id, fresh, dirty, backup: { data, media, password } });
}

async function saveAs(ext) {
  if (keeps) return send(ext);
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
  if (keeps) toast(`沒有成功。${reasons[error.name] ?? error.reason ?? ''}修改還在，請再試一次。`, { bad: true, stay: 9000 });
  else toast(`沒有存成功。${reasons[error.name] ?? error.reason ?? ''}修改還在，可以另存新檔。`, { bad: true, stay: 0, action: { label: '另存新檔', run: () => saveAs(saveExt(doc.editor.ext)) } });
}

// ------------------------------------------------------------------ 備份
//
// 有修改還沒存的時候，每隔幾秒看一次：停下來沒在打字就留一份備份，一直打字也最多隔一分鐘。
// 視窗當掉或不小心關掉，下次在首頁可以接回來。

let last = { stamp: null, time: 0 };

setInterval(async () => {
  if (!doc?.dirty || !doc.editor?.ready || doc.saving) return;
  if (keeps) status();
  const stamp = doc.editor.stamp();
  const resting = stamp === last.stamp;
  last.stamp = stamp;
  if (stamp === doc.kept || (!resting && Date.now() - last.time < 60000)) return;
  last.time = Date.now();
  await backup();
}, 4000);

/** 留一份備份。傳回現在的內容是不是已經留好了。 */
async function backup(current = doc) {
  if (!current?.dirty || !current.editor?.ready || current.editor.kind === 'pdf') return false;
  const { editor } = current;
  const stamp = editor.stamp();
  if (current.kept === stamp) return true;
  try {
    const ext = saveExt(editor.ext);
    // 有密碼的文件，備份也要加密，所以轉成一般的檔案再留
    const content = editor.password ? { data: await editor.export(ext), whole: true } : editor.snapshot();
    const saved = await backups.put({ id: current.id, name: withExt(current.name, ext), kind: editor.kind, source: current.source, when: Date.now(), thumb: current.thumb, ...content });
    if (!saved) return false;
    current.kept = stamp;
    if (!current.dirty) await backups.remove(current.id); // 留備份的時候剛好存檔了
    if (doc === current && keeps && !current.saving) {
      status();
      explain();
    }
    return true;
  } catch (error) {
    console.warn('備份失敗', error);
    return false;
  }
}

/** 第一次在手機上改檔案時說明一次：檔案留在哪裡、怎麼拿出來。 */
function explain() {
  try {
    if (localStorage.getItem('wenfang:told')) return;
    localStorage.setItem('wenfang:told', '1');
  } catch { return; }
  toast('修改會自動存在文房裡。要存到「檔案」或傳給別人，按「分享」。', { stay: 8000 });
}

// 手機切到別的 app 之後，網頁隨時可能被系統關掉。離開前先留備份，並記下開著哪一份，回來時直接打開。
const trace = {
  place: installed ? 'localStorage' : 'sessionStorage',
  save() { try { window[this.place].setItem('wenfang:open', JSON.stringify({ id: doc.id, when: Date.now() })); } catch { /* 沒有就算了 */ } },
  clear() { try { window[this.place].removeItem('wenfang:open'); } catch { /* 沒有就算了 */ } },
  /** 讀出來就清掉：如果就是那份檔案讓網頁當掉，下次才不會一直重來。 */
  take() {
    try {
      const { id, when: time } = JSON.parse(window[this.place].getItem('wenfang:open'));
      this.clear();
      return Date.now() - time < 12 * 3600 * 1000 ? id : null;
    } catch { return null; }
  },
};

function leaving() {
  if (!keeps || !doc?.editor?.ready) return;
  settle();
  if (!doc.fresh || doc.dirty) trace.save();
  backup();
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    leaving();
    if (touch) converter.rest();
  } else {
    trace.clear(); // 回來了。之後如果在眼前當掉，重新載入時就停在首頁，不要又開同一份
    if (!doc) getReady();
  }
});
addEventListener('pagehide', leaving);

addEventListener('beforeunload', (event) => {
  if (keeps) return leaving(); // 會留備份，不用問
  if (mac) return; // 由 onCommand('close') 處理
  settle();
  if (doc?.dirty) event.preventDefault();
});

// ------------------------------------------------------------------ 動作

const actions = {
  async openFile() {
    try {
      fetchEngine([parts(lastKind.get() ?? 'word'), 'zh', 'lite']).all.then(() => converter.warmUp()).catch(() => {}); // 使用者選檔案的時候先準備
      const file = await files.pickOpen();
      if (file) await open(file);
    } catch (error) {
      home.failed(error, '讀不到這個檔案。');
    }
  },

  async openTemplate(path, name) {
    try {
      const response = await insist(() => fetch(`templates/${path}.bin.gz`)); // 已經轉成編輯器的格式（tools/templates/ready.mjs）
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const content = new Response(response.body.pipeThrough(new DecompressionStream('gzip')));
      await open({ name: keeps ? await home.freeName(name) : name, data: new Uint8Array(await content.arrayBuffer()), fresh: true, ready: true, blank: path.startsWith('blank') });
    } catch (error) {
      home.failed(error, '下載不到範本。請檢查網路後再試一次。');
    }
  },

  async openRecent(item) {
    try {
      const kept = keeps && await backups.get(item.id); // 上次離開時還沒轉成檔案的修改
      if (kept) return await actions.openBackup(kept);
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
      !usesTouch() && choice('toolbar', '工具列（下次開檔生效）', [['full', '完整'], ['compact', '收起來']]),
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
      h('p', {}, `編輯器是 ONLYOFFICE ${home.engineVersion} 的修改版（2026 年 12 月 29 日至 30 日修改）。原作是 Ascensio System SIA，以 AGPL-3.0 授權；文房和 ONLYOFFICE、Microsoft 沒有合作關係。`),
      h('p', {}, '文房也以 AGPL-3.0 公開。', link('https://github.com/xieyaozhong/word', '看原始碼'), '、', link('LICENSE', '授權全文'), '、', link('NOTICE.md', '用到的作品'), '。'),
      h('p', {}, '不負任何擔保責任。重要的檔案請留一份原檔。'),
    ],
    buttons: [{ label: '關閉', value: true, main: true }],
  });
}

// ------------------------------------------------------------------ 接上按鈕

// 按標題列的按鈕就先收起鍵盤。等焦點跑到外面，編輯器又搶回去，iPad 的鍵盤就會收不掉
if (touch) $('.bar').addEventListener('pointerdown', () => doc?.editor?.unfocus());
$('#to-home').onclick = goHome;
$('#save').onclick = () => requestSave();
$('#print').onclick = print;
$('#save-as').onclick = ({ currentTarget }) => {
  const { kind, ext } = doc.editor;
  const list = SAVE_AS[kind].map((type) => ({ label: nameOf(type), hint: `.${type}`, run: () => saveAs(type) }));
  if (!keeps) return menu(currentTarget, list);
  // 分享：原本的格式排第一個
  const own = saveExt(ext);
  menu(currentTarget, [{ title: '存到「檔案」，或傳給別人' }, { label: nameOf(own), hint: `.${own}`, run: () => saveAs(own) }, ...list.filter(({ hint }) => hint !== `.${own}`)]);
};
$('#more').onclick = ({ currentTarget }) => {
  const { editor } = doc ?? {};
  const view = editor?.touch && editor.pageView;
  menu(currentTarget, [
    keeps && editor && { label: '改檔名', run: rename },
    innerWidth <= 640 && editor && { label: '列印', run: print },
    view && { label: '看整頁排版', checked: view.whole, run: view.toggle },
    touch && ['word', 'cell', 'slide'].includes(editor?.kind) && { label: editor.touch ? '改用完整的工具列' : '改用手指操作的畫面', run: () => relayout(editor.touch ? 'full' : 'touch') },
    touch && editor && '-',
    { label: '深色', checked: isDark(), run: () => change({ theme: isDark() ? 'light' : 'dark' }) },
    { label: '設定', run: showSettings },
    '-',
    { label: '關於與授權', run: showAbout },
  ].filter(Boolean));
};
if (keeps) {
  document.documentElement.classList.add('keeps');
  $('#save').hidden = true;
  $('#save-as').classList.add('paper');
  $('#save-as').replaceChildren(icon('share'), '分享');
  $('.doc').replaceWith(h('button', { class: 'doc', type: 'button', title: '改檔名', onclick: rename }, ...$('.doc').childNodes));
}
$('#open-settings').onclick = showSettings;
$('#open-about').onclick = showAbout;
onSettings(() => {
  doc?.editor?.setDark(isDark());
  if (!doc) getReady(); // 備用的編輯器要照新的設定重新載入
  setTimeout(fit, 400); // 底下那一條要跟著換顏色
});

const commands = {
  open: actions.openFile,
  'new-word': () => $('[data-new=word]').click(),
  'new-cell': () => $('[data-new=cell]').click(),
  'new-slide': () => $('[data-new=slide]').click(),
  save: requestSave,
  'save-as': () => doc?.editor && $('#save-as').click(),
  pdf: () => doc?.editor && saveAs('pdf'),
  print,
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

/** 上次切到別的 app 時開著的文件，回來時接著開。 */
async function resume() {
  const id = trace.take();
  if (!id) return;
  used = true; // 有新版也等回到首頁再換
  const item = (await recent.list())?.find((entry) => entry.id === id) ?? await backups.get(id);
  if (item && !doc) await actions.openRecent(item);
}

/** 裝到主畫面以後第一次打開：先把編輯器都下載好，之後沒有網路也能用。 */
async function downloadAll() {
  const note = $('#ready');
  try {
    await engineReady(['word', 'cell', 'slide', 'pdf', 'zh', 'lite', 'full', 'more'].map(parts), (loaded, total) => {
      note.hidden = false;
      note.textContent = `正在下載編輯器（${megabytes(loaded)}／${megabytes(total)} MB），下載完沒有網路也能用。`;
    });
    if (!note.hidden) note.textContent = '編輯器下載好了，沒有網路也能用。';
  } catch (error) {
    console.warn(error);
    note.hidden = true; // 開檔時會再試一次
  }
}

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
} else if (keeps) {
  keep();
  resume();
  if (installed) downloadAll();
} else {
  // 裝成 app 之後，從檔案總管點兩下開啟
  window.launchQueue?.setConsumer(async ({ files: [handle] }) => {
    if (handle) await open({ name: handle.name, data: new Uint8Array(await (await handle.getFile()).arrayBuffer()), source: { handle } });
  });
}
getReady();
window.wenfangDebug = { get doc() { return doc; }, open, requestSave, saveAs, converter };
