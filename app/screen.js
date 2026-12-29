// 手機、平板的螢幕：瀏海和底部橫條、螢幕鍵盤、放映時的全螢幕。
//
// 編輯器在 iframe 裡，不知道外面的情形。要讓開多少，由這裡寫進它的 CSS 變數（tools/engine/editor.css）。

import { installed, ios } from './files.js';

const root = document.documentElement;
const desk = document.querySelector('#desk');
const view = window.visualViewport;

// iPhone 點進字太小的輸入欄會自動放大，編輯器收字的輸入欄又看不見、字級是 0，整個畫面就會跑掉
if (ios) document.querySelector('meta[name=viewport]').content += ', maximum-scale=1';

// 用看不見的元素讀出瀏海和底部橫條的高度
const probe = document.createElement('div');
probe.style.cssText = 'position: fixed; top: 0; visibility: hidden; pointer-events: none; padding: env(safe-area-inset-top) 0 env(safe-area-inset-bottom)';
document.body.append(probe);

let editor = null;
let keyboard = false;
let showing = false;
let width = root.clientWidth;

/** 換成另一個編輯器；沒有就傳 null。 */
export function follow(current) {
  editor = current;
  showing = false;
  fit();
  if (!current && ios) setTimeout(dismiss, 400);
}

/** 編輯器關掉了，iPad 的鍵盤有時候還留著：借一個輸入欄把它收起來。 */
function dismiss() {
  if (editor || !view || root.clientHeight - view.height < 120 || document.activeElement?.matches('input')) return;
  const field = document.createElement('input');
  field.style.cssText = 'position: fixed; top: 0; opacity: 0; font-size: 16px';
  document.body.append(field);
  field.focus({ preventScroll: true });
  setTimeout(() => {
    field.blur();
    field.remove();
  }, 60);
}

/** 簡報開始或結束放映（編輯器會呼叫）。iPhone 的網頁不能全螢幕，所以收起自己的標題列。 */
window.wenfangShow = (on) => {
  showing = on;
  fit();
};

/**
 * 從主畫面打開時，iOS 26 說的網頁高度會少掉狀態列那一段，畫面底下就空出一條。傳回那一條有多高。
 * iPad 的視窗可以縮小，所以只有剛好差一個狀態列的時候才算。
 */
function gap(top) {
  if (!ios || !installed) return 0;
  const upright = matchMedia('(orientation: portrait)').matches;
  const missing = Math[upright ? 'max' : 'min'](screen.width, screen.height) - root.clientHeight;
  return missing > 0 && missing <= top + 1 ? missing : 0;
}

/** 空出來的那一條看得到的是網頁的底色，塗成和編輯畫面最下面一樣的顏色。 */
function paint(needed) {
  const page = needed && editor?.frame?.contentDocument;
  const last = page && (page.querySelector('#statusbar, #idx-statusbar, #id_panel_thumbnails') ?? page.querySelector('#id_main'));
  document.body.style.background = !last ? '' : showing ? '#000' : page.defaultView.getComputedStyle(last).backgroundColor;
}

export function fit() {
  // iPhone 的鍵盤會蓋住網頁的下半部，網頁卻不會變矮。把編輯畫面縮到鍵盤上面，正在打的字才看得到。
  const covered = editor && view && view.scale < 1.05 ? root.clientHeight - view.height : 0;
  const up = covered > 120;
  desk.style.cssText = up ? `top: ${view.offsetTop}px; bottom: auto; height: ${view.height}px` : '';
  root.style.setProperty('--keyboard', up ? `${covered}px` : '0px');
  root.classList.toggle('typing', up);
  root.classList.toggle('showing', showing);

  const page = editor?.frame?.contentDocument?.documentElement;
  if (page) {
    const { paddingTop, paddingBottom } = getComputedStyle(probe);
    const below = gap(parseFloat(paddingTop));
    page.style.setProperty('--safe-top', showing ? paddingTop : '0px');
    page.style.setProperty('--safe-bottom', up ? '0px' : `${Math.max(0, parseFloat(paddingBottom) - below)}px`); // 空著的那一條已經讓開了
    setTimeout(paint, 100, below); // 等編輯器排好
  } else paint(0);
  if (width !== root.clientWidth) {
    width = root.clientWidth;
    setTimeout(() => editor?.refit(), 300); // 等編輯器排好新的寬度
  }
  if (up !== keyboard) {
    keyboard = up;
    if (up) setTimeout(() => editor?.reveal(), 120); // 等編輯器排好新的高度
  }
}

view?.addEventListener('resize', fit);
view?.addEventListener('scroll', () => keyboard && fit());
addEventListener('resize', fit);
