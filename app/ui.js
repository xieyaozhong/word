// 小工具：做元素、提示、對話框、選單。

/** h('button', { class: 'x', onclick }, '文字', 子元素…) */
export function h(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key in node && typeof value !== 'string') node[key] = value;
    else node.setAttribute(key, value === true ? '' : value);
  }
  node.append(...children.flat().filter((child) => child !== null && child !== undefined && child !== false));
  return node;
}

export const icon = (name) => {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'icon');
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  use.setAttribute('href', `#i-${name}`);
  svg.append(use);
  return svg;
};

/** 畫面下方的一句話。action：{ label, run }。 */
export function toast(text, { action, stay = 4500, bad = false } = {}) {
  const box = document.querySelector('#toasts');
  const item = h('div', { class: bad ? 'toast bad' : 'toast' }, h('span', {}, text));
  const close = () => item.remove();
  if (action) item.append(h('button', { type: 'button', onclick: () => { close(); action.run(); } }, action.label));
  box.replaceChildren(item);
  if (stay) setTimeout(close, action ? Math.max(stay, 8000) : stay);
  return close;
}

/**
 * 問一個問題。
 * @param {object} o
 * @param {string} o.title
 * @param {string|Node|(string|Node)[]} [o.body]
 * @param {{ label: string, value: any, main?: boolean, danger?: boolean }[]} o.buttons  最後一個放最右邊
 * @returns {Promise<any>} 按下的按鈕的 value；按 Esc 或點外面是 undefined
 */
export function ask({ title, body, buttons, wide }) {
  return new Promise((resolve) => {
    let answer;
    const dialog = h('dialog', { class: wide ? 'wide' : undefined, 'aria-labelledby': 'dialog-title' },
      h('h2', { id: 'dialog-title' }, title),
      [].concat(body ?? []).map((part) => (typeof part === 'string' ? h('p', {}, part) : part)),
      h('div', { class: 'buttons' }, buttons.map(({ label, value, main, danger }) => h('button', {
        type: 'button', class: main ? 'main' : danger ? 'danger' : undefined, autofocus: main,
        onclick: () => {
          answer = value;
          dialog.close();
        },
      }, label))));
    dialog.addEventListener('click', (event) => event.target === dialog && dialog.close());
    dialog.addEventListener('keydown', (event) => { // 打完字按 Enter 就是「完成」；選字的 Enter 不算
      if (event.key === 'Enter' && !event.isComposing && event.keyCode !== 229 && event.target.matches('input[type=text]')) dialog.querySelector('.main')?.click();
    });
    dialog.addEventListener('close', () => {
      dialog.remove();
      resolve(typeof answer === 'function' ? answer() : answer);
    });
    document.body.append(dialog);
    dialog.showModal();
  });
}

/** 從按鈕下方拉出的選單。items：{ label, hint, run, checked }、'-'（分隔線）或 { title }（說明） */
export function menu(button, items) {
  document.querySelector('.menu')?.remove();
  const list = h('div', { class: 'menu', role: 'menu' }, items.map((item) => (item === '-' ? h('hr') : item.title ? h('p', {}, item.title) : h('button', {
    type: 'button', role: item.checked === undefined ? 'menuitem' : 'menuitemradio', 'aria-checked': item.checked === undefined ? undefined : String(item.checked),
    onclick: () => {
      close();
      item.run();
    },
  }, h('span', {}, item.label), item.hint && h('small', {}, item.hint)))));
  const close = () => {
    list.remove();
    button.setAttribute('aria-expanded', 'false');
    for (const [type, listener] of events) removeEventListener(type, listener, true);
  };
  const outside = (event) => !list.contains(event.target) && !button.contains(event.target) && close();
  const keys = (event) => {
    const entries = [...list.querySelectorAll('button')];
    const at = entries.indexOf(document.activeElement);
    if (event.key === 'Escape') {
      close();
      button.focus();
    } else if (event.key === 'ArrowDown') entries[(at + 1) % entries.length].focus();
    else if (event.key === 'ArrowUp') entries[(at - 1 + entries.length) % entries.length].focus();
    else return;
    event.preventDefault();
    event.stopPropagation();
  };
  const events = [['pointerdown', outside], ['keydown', keys], ['blur', (event) => event.target === window && close()]];
  for (const [type, listener] of events) addEventListener(type, listener, true);

  document.body.append(list);
  button.setAttribute('aria-expanded', 'true');
  const at = button.getBoundingClientRect();
  list.style.top = `${at.bottom + 6}px`;
  list.style.left = `${Math.max(8, Math.min(at.left, innerWidth - list.offsetWidth - 8))}px`;
  list.querySelector('button')?.focus({ preventScroll: true });
}

const clock = new Intl.DateTimeFormat('zh-TW', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const day = new Intl.DateTimeFormat('zh-TW', { month: 'numeric', day: 'numeric' });
const year = new Intl.DateTimeFormat('zh-TW', { year: 'numeric', month: 'numeric', day: 'numeric' });

export function when(time) {
  const date = new Date(time), today = new Date();
  const days = Math.round((new Date(today).setHours(0, 0, 0, 0) - new Date(date).setHours(0, 0, 0, 0)) / 86400000);
  if (days === 0) return `今天 ${clock.format(date)}`;
  if (days === 1) return `昨天 ${clock.format(date)}`;
  if (days < 7 && days > 0) return `${days} 天前`;
  return (date.getFullYear() === today.getFullYear() ? day : year).format(date);
}

export const megabytes = (bytes) => (bytes / 1048576).toFixed(bytes < 10485760 ? 1 : 0);
