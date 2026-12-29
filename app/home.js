// 首頁：開檔、開新檔案、最近的檔案、沒存到的修改、範本。

import { ENGINE_ID } from './engine-id.js';
import { keeps, mac, touch } from './files.js';
import { KINDS, baseOf, extOf, kindOf } from './formats.js';
import * as install from './install.js';
import { backups, recent } from './store.js';
import { ask, h, icon, toast, when } from './ui.js';

const $ = (selector) => document.querySelector(selector);

export const TEMPLATES = [
  { file: '會議紀錄.docx', slug: 'minutes', name: '會議紀錄' },
  { file: '簽呈.docx', slug: 'memo', name: '簽呈' },
  { file: '履歷表.docx', slug: 'resume', name: '履歷表' },
  { file: '報價單.xlsx', slug: 'quote', name: '報價單' },
  { file: '每月收支.xlsx', slug: 'budget', name: '每月收支' },
  { file: '提案簡報.pptx', slug: 'pitch', name: '提案簡報' },
];

let pictures = []; // 縮圖的網址，重畫時釋放

function entry({ kind, title, note, thumb, src, open, remove, removeLabel }) {
  if (thumb) pictures.push(src = URL.createObjectURL(thumb));
  const image = h('img', { src: src ?? `icons/file-${kind}.svg`, alt: '', class: src ? undefined : 'icon-only', loading: 'lazy' });
  return h('li', { 'data-kind': kind },
    h('button', { class: 'file', type: 'button', onclick: open }, h('span', { class: 'shot' }, image), h('b', {}, title), note && h('small', {}, note)),
    remove && h('button', { class: 'remove', type: 'button', 'aria-label': `${removeLabel}：${title}`, title: removeLabel, onclick: remove }, icon('close')));
}

/** 新檔案的名字：已經有「未命名文件」就叫「未命名文件 2」。 */
export async function freeName(name) {
  const taken = new Set([...await recent.list() ?? [], ...await backups.list() ?? []].map((item) => item.name));
  if (!taken.has(name)) return name;
  for (let i = 2; ; i++) {
    const next = `${baseOf(name)} ${i}.${extOf(name)}`;
    if (!taken.has(next)) return next;
  }
}

/** 重新排出清單。 */
export async function refresh(actions) {
  let [items, lost] = await Promise.all([recent.list(), backups.list()]);
  if (keeps && lost?.length) { // 檔案留在文房裡的時候，還沒轉成檔案的修改就是那個檔案最新的樣子，不另外列
    const newer = new Map(lost.map((item) => [item.id, { ...item, only: true }]));
    items = [...newer.values(), ...(items ?? []).filter((item) => !newer.has(item.id))].sort((a, b) => b.when - a.when);
    lost = [];
  }
  for (const url of pictures) URL.revokeObjectURL(url);
  pictures = [];

  $('#recent .files').replaceChildren(...(items ?? []).map((item) => entry({
    kind: kindOf(extOf(item.name)) ?? 'word', title: item.name, note: when(item.when), thumb: item.thumb,
    open: () => actions.openRecent(item),
    removeLabel: keeps ? '刪掉' : '從清單移除',
    remove: async () => {
      if (!item.source) { // 這是唯一的一份
        const sure = await ask({
          title: '要刪掉這個檔案嗎？', body: !keeps ? `「${item.name}」的複本存在這個瀏覽器裡。刪掉之後，只剩你下載過的檔案。`
            : item.only ? `「${item.name}」存在文房裡。刪掉之後找不回來，除非你已經分享或存到別的地方。` : `會刪掉文房裡的「${item.name}」，原來的檔案不受影響。`,
          buttons: [{ label: '取消', value: false }, { label: '刪掉', value: true, danger: true }],
        });
        if (!sure) return;
      }
      await recent.remove(item.id);
      if (keeps) await backups.remove(item.id);
      refresh(actions);
    },
  })));

  $('#unsaved').hidden = !lost?.length;
  $('#unsaved .files').replaceChildren(...(lost ?? []).map((item) => entry({
    kind: item.kind, title: item.name, note: `${when(item.when)} 自動留下的`, thumb: item.thumb,
    open: () => actions.openBackup(item),
    removeLabel: '丟掉',
    remove: async () => {
      const sure = await ask({
        title: '要丟掉這份修改嗎？', body: `「${item.name}」上次沒有存檔就關掉了。丟掉之後找不回來；原本的檔案不受影響。`,
        buttons: [{ label: '取消', value: false }, { label: '丟掉', value: true, danger: true }],
      });
      if (!sure) return;
      await backups.remove(item.id);
      refresh(actions);
    },
  })));
}

// 有發佈 Mac 版，而且現在用的是 Mac，才顯示下載連結
async function offerMac() {
  if (mac || !/Macintosh/.test(navigator.userAgent) || navigator.maxTouchPoints > 1) return;
  try {
    const { assets } = await (await fetch('https://api.github.com/repos/xieyaozhong/word/releases/latest')).json();
    const file = assets?.find((asset) => asset.name.endsWith('.dmg'));
    if (file) Object.assign($('#mac-link'), { href: file.browser_download_url, hidden: false });
  } catch { /* 沒有網路 */ }
}

/** 裝好按鈕。只呼叫一次。 */
export function setUp(actions) {
  offerMac();
  install.setUp();
  if (keeps) {
    $('#recent h2').textContent = '我的檔案';
    $('#recent .empty').textContent = '打開或新增的檔案會留在這裡，下次可以接著做。';
  }
  if (touch) $('.drag').remove();
  $('#open').onclick = actions.openFile;
  for (const button of document.querySelectorAll('[data-new]')) {
    const kind = button.dataset.new;
    button.onclick = () => actions.openTemplate(`blank.${extOf(KINDS[kind].blank)}`, KINDS[kind].blank);
  }
  $('#templates .files').replaceChildren(...TEMPLATES.map(({ file, slug, name }) => entry({
    kind: kindOf(extOf(file)), title: name, src: `templates/${slug}.webp`,
    open: () => actions.openTemplate(`${slug}.${extOf(file)}`, file),
  })));
  refresh(actions);
}

/** 版本，給「關於」用。 */
export const engineVersion = ENGINE_ID.split('-')[0];

export function failed(error, title) {
  console.error(error);
  toast(title, { bad: true });
}
