// 使用者的設定，存在這台裝置。

const KEY = 'wenfang:settings';
const DEFAULTS = {
  name: '',            // 顯示在註解和追蹤修訂上
  theme: 'auto',       // auto | light | dark
  toolbar: 'full',     // full | compact
  layout: 'auto',      // 手機、平板的編輯畫面：auto | touch（手指操作）| full（完整的工具列）
};

let saved = {};
try {
  saved = JSON.parse(localStorage.getItem(KEY)) ?? {};
} catch { /* 沒有就用預設 */ }

export const settings = { ...DEFAULTS, ...saved };

const system = matchMedia('(prefers-color-scheme: dark)');
export const isDark = () => (settings.theme === 'auto' ? system.matches : settings.theme === 'dark');

const listeners = new Set();
export const onSettings = (listener) => listeners.add(listener);

function apply() {
  document.documentElement.dataset.theme = isDark() ? 'dark' : 'light';
  document.querySelector('meta[name=theme-color]').content = isDark() ? '#141b18' : '#24564a';
  for (const listener of listeners) listener(settings);
}

export function change(values) {
  Object.assign(settings, values);
  try {
    localStorage.setItem(KEY, JSON.stringify(settings));
  } catch { /* 存不了就只用在這一次 */ }
  apply();
}

system.addEventListener('change', apply);
apply();
