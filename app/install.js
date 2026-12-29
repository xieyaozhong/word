// 裝到 iPhone、iPad 的主畫面。Safari 沒有提供安裝的按鈕，只能教使用者怎麼按。

import { installed, ios } from './files.js';
import { ask, h, icon } from './ui.js';

const $ = (selector) => document.querySelector(selector);
const name = navigator.userAgent;
const pad = !/iPhone|iPod/.test(name);

// Safari 的版本要看 Version/，系統的版本號從 iOS 26 起就不再更新。其他瀏覽器沒有這個數字
const version = Number(/Version\/(\d+)/.exec(name)?.[1]);

/** 分享按鈕在哪裡，每一版 Safari 都不一樣。 */
function shareButton() {
  const share = h('span', { class: 'key' }, icon('share'), '分享');
  if (pad) return ['按右上角的', share, '。'];
  if (!version) return ['按網址旁邊的', share, '。']; // Chrome 等其他瀏覽器
  if (version < 26) return ['按畫面最下面的', share, '。'];
  return [`按網址${version > 26 ? '左' : '右'}邊的`, h('span', { class: 'key' }, icon(version > 26 ? 'page' : 'more')), '，再按', share, '。', h('small', {}, '畫面上已經有分享按鈕的話，直接按它。')];
}

/** 分享選單裡的「加入主畫面」：iOS 26 起收了起來，iPhone 可以把選單往上拉，iPad 只能按最後一個按鈕。 */
function addButton() {
  if (version < 26) return ['往下捲，按「加入主畫面」。'];
  const last = '按下面那排最後的「檢視較多」或「更多」';
  return pad ? [`${last}，再按「加入主畫面」。`] : ['把選單往上拉，按「加入主畫面」。', h('small', {}, `沒看到的話，先${last}。`)];
}

/** LINE、Facebook 這些 app 裡面的瀏覽器：不能加到主畫面，也開不了編輯器。 */
export const inside = ios && !installed && (/\bLine\/|FBA[NV]|Instagram|MicroMessenger/.test(name) || !/Safari\//.test(name));

function steps() {
  ask({
    title: '裝到主畫面',
    body: [
      h('ol', { class: 'steps' },
        h('li', {}, ...shareButton()),
        h('li', {}, ...addButton()),
        h('li', {}, '按右上角的「加入」。')),
      h('p', {}, '之後從主畫面的「文房」打開。第一次打開會下載編輯器（約 80 MB，用 Wi-Fi 比較好），下載完沒有網路也能用。'),
      h('p', {}, '在 Safari 裡存的檔案不會跟著搬過去；需要的話，先用「分享」存到「檔案」。'),
    ],
    buttons: [{ label: '知道了', value: true, main: true }],
  });
}

export function setUp() {
  if (!ios || installed) return;
  const box = $('#install');
  if (inside) {
    const line = /\bLine\//.test(name);
    box.replaceChildren(h('p', {}, h('b', {}, '請改用 Safari 打開'), '這個 app 裡面的瀏覽器不能編輯檔案。'),
      line ? h('a', { class: 'go', href: `${location.pathname}?openExternalBrowser=1` }, '用 Safari 打開') : h('button', { class: 'go', type: 'button', onclick: copy }, '複製網址'));
  } else {
    box.replaceChildren(h('p', {}, h('b', {}, `裝到這台 ${pad ? 'iPad' : 'iPhone'}`), '從主畫面打開，沒有網路也能用，檔案也不會被 Safari 清掉。'),
      h('button', { class: 'go', type: 'button', onclick: steps }, '怎麼裝'));
  }
  box.hidden = false;
}

async function copy({ currentTarget }) {
  await navigator.clipboard?.writeText(location.origin + location.pathname).then(() => { currentTarget.textContent = '已複製'; }, () => prompt('網址', location.origin + location.pathname));
}
