// 2026-12-29 文房：編輯器的程式執行之前，先補正瀏覽器的名稱。
//
// 編輯器看名稱（userAgent）決定怎麼處理輸入、複製貼上和觸控。蘋果的裝置有兩種情形會讓它認錯：
// 從主畫面打開的網頁，名稱裡沒有「Safari」；iPad 則自稱是 Mac，手指操作的畫面會以為在電腦上。
(function () {
  var name = navigator.userAgent;
  if (!/Mac OS X.*AppleWebKit/.test(name) || /Chrome\//.test(name)) return;
  if (!/Safari\//.test(name)) name += ' Version/18.0 Safari/604.1';
  if (/\/mobile\//.test(location.pathname)) name = name.replace(/\(Macintosh;[^)]*\)/, '(iPad; CPU OS 18_0 like Mac OS X)');
  Object.defineProperty(navigator, 'userAgent', { get: function () { return name; }, configurable: true });
})();
