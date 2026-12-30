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

// 2026-12-30 文房：首頁會先載好一個編輯器備用（app/editor.js）。還沒有檔案可開的時候，叫它開檔的訊息先擋下來。
addEventListener('message', function (event) {
  if (typeof event.data === 'string' && event.data.indexOf('"wenfang-waiting"') > 0) event.stopImmediatePropagation();
}, true);

// 2026-12-30 文房：編輯器由上百個程式檔組成，少一個就會一直停在那裡。載不到的時候告訴外面，由它重新載入。
addEventListener('error', function (event) {
  if (event.target && event.target.tagName === 'SCRIPT' && parent !== window) parent.postMessage('wenfang-broken', location.origin);
}, true);

// 2026-12-30 文房：中文字型分成好幾份（tools/engine/parts.py），文件用到哪些字才載哪幾份。
//
// 編輯器本來就會在顯示文字之前，先看過每一個字，確定字型載好了才畫。這裡接在同一個地方：
// 看到漢字，就去抓它所在的那一份，填進已經載入的字型裡。字的編號、字寬一開始就是完整的，
// 所以不用重新排版。接上去的地方在 tools/engine/patch.py。
//
// 開檔的時候等字型到齊才顯示。開好以後就不等了：打字時停下來等，後面按的鍵會不見。先照字寬空著，到了再補畫。
window.wenfangFonts = (function () {
  var FONTS = new URL('fonts/', document.currentScript.src).href;
  var PATIENCE = 30000;
  var table = null; // 每個字在哪一份
  var files = null; // 字型檔 → 有哪幾份
  var first = 0;
  var wanted = 0; // 文件用到哪幾份（一份一個位元）
  var loaders = {}; // 用到的字型檔
  var parts = {}; // '087-1' → 'loading' | 'done' | 'failed'
  var painted = false; // 有沒有已經畫成空白的字
  var opened = false; // 文件開好了沒有
  var used = {}; // 已經拿去畫過字的字型檔
  var panel = null; // 投影片左邊的縮圖

  function setUp() {
    var source = window.__fonts_parts;
    if (!source) return false;
    first = source.first;
    files = source.files;
    table = new Uint8Array(0x10000 - first);
    var at = 0;
    source.chars.replace(/(\d*)([a-z])/g, function (match, count, part) {
      var end = at + (Number(count) || 1);
      table.fill(part.charCodeAt(0) - 97, at, end);
      at = end;
      return '';
    });
    return true;
  }

  /** 文件裡有這個字。傳回是不是多了要抓、要等的部分。 */
  function see(code) {
    if (code < 0x2000 || code > 0xffff || (!table && !setUp()) || code < first) return false;
    var bit = 1 << table[code - first];
    if (bit === 1 || wanted & bit) return false;
    wanted |= bit;
    if (opened) repaint();
    return !opened;
  }

  function fill(loader, data) {
    var stream = window.AscFonts.getFontStream(loader.GetStreamIndex()).data;
    var font = new Uint8Array(stream.buffer, stream.byteOffset, stream.byteLength);
    var view = new DataView(data);
    var count = view.getUint32(0, true);
    var at = 4 + count * 8;
    for (var i = 0; i < count; i++) {
      var size = view.getUint32(8 + i * 8, true);
      font.set(new Uint8Array(data, at, size), view.getUint32(4 + i * 8, true));
      at += size;
    }
  }

  function load(loader, name, tries, early) {
    parts[name] = 'loading';
    var stop = new AbortController();
    var timer = setTimeout(function () { stop.abort(); }, PATIENCE);
    fetch(FONTS + name, { signal: stop.signal }).then(function (response) {
      if (!response.ok) throw new Error('HTTP ' + response.status);
      return response.arrayBuffer();
    }).then(function (data) {
      clearTimeout(timer);
      fill(loader, data);
      parts[name] = 'done';
      if (painted) refresh();
    }).catch(function (error) {
      clearTimeout(timer);
      if (tries > 0) return void load(loader, name, tries - 1);
      if (early) { // 用到的時候會再試
        delete parts[name];
        return void (painted && refresh());
      }
      console.warn('[文房] 字型載不到', name, error);
      parts[name] = 'failed';
      if (parent.wenfangGlyphs) parent.wenfangGlyphs(); // 告訴使用者有些字沒有顯示
    });
  }

  /** 已經載入的字型，把文件要的部分補齊。傳回（這個字型檔）還有沒有在等的。 */
  function complete(only) {
    var busy = false;
    for (var id in loaders) {
      for (var i = 0; i < files[id].length; i++) {
        var part = files[id][i];
        if (!(wanted & (1 << part))) continue;
        var name = id + '-' + part;
        if (!parts[name]) load(loaders[id], name, 2);
        if (parts[name] === 'loading' && (!only || only === id)) busy = true;
      }
    }
    return busy;
  }

  // 有的字還空著就畫了：補好之後重畫一次
  function repaint() {
    painted = true;
    setTimeout(refresh, 0);
  }

  function refresh() {
    if (complete()) return;
    painted = false;
    var api = (window.Asc && window.Asc.editor) || window.editor;
    window.AscFonts.wenfangClear(); // 空白的字也存在快取裡
    if (api.asc_setFontRenderingMode) { // 試算表：和原本一樣就不會重畫
      api.asc_setFontRenderingMode(smoothing() === 2 ? 1 : 2);
      api.asc_setFontRenderingMode(smoothing());
    } else if (api.SetFontRenderingMode) api.SetFontRenderingMode(smoothing());
    if (!panel && /presentationeditor/.test(location.pathname)) panel = thumbnails(api);
    if (panel) panel.wenfangRedraw();
  }

  /** 投影片左邊的縮圖。 */
  function thumbnails(api) {
    for (var one in api) {
      if (!api[one] || typeof api[one] !== 'object') continue;
      for (var name in api[one]) {
        var found = api[one][name];
        if (found && typeof found === 'object' && found.wenfangRedraw) return found;
      }
    }
    return null;
  }

  /** 編輯器現在怎麼畫字的邊緣（設定裡的「字型提示」），重畫時要一樣。規則和各編輯器的 Main.js 相同。 */
  function smoothing() {
    var app = /(document|spreadsheet|presentation)editor\/(main|mobile)\//.exec(location.pathname) || [];
    var saved = null;
    try { saved = localStorage.getItem({ document: 'de', spreadsheet: 'sse', presentation: 'pe' }[app[1]] + '-settings-fontrender'); } catch (error) { /* 用預設的 */ }
    if (saved === null) saved = app[2] === 'mobile' && window.devicePixelRatio > 1 ? '1' : '3';
    return Number(saved) || 3;
  }

  /** 編輯器的字型檔清單。引擎壓縮過，名字每一版都不同，所以看長相找。 */
  function fonts() {
    for (var name in window.AscFonts) {
      var list = window.AscFonts[name];
      if (Array.isArray(list) && list[0] && list[0].LoadFontAsync && list[0].GetStatus) return list;
    }
    return [];
  }

  // 網路回來了：上次抓不到的再試一次
  addEventListener('online', function () {
    for (var name in parts) {
      if (parts[name] !== 'failed') continue;
      delete parts[name];
      painted = true;
    }
    if (painted) refresh();
  });

  return {
    see: see,
    /** 還沒開檔，先載好這些：'087' 是字型檔，'087-1' 是它的一份（app/editor.js）。引擎的主程式比畫面晚載入，要等它。 */
    preload: function (names, tries) {
      var list = fonts();
      if (!list.length && tries !== 0) return void setTimeout(this.preload.bind(this, names, (tries || 100) - 1), 200);
      if (!table) setUp();
      list.forEach(function (file) {
        var id = file.GetID();
        if (names.indexOf(id) < 0) return;
        file.LoadFontAsync(FONTS, function () {
          (files && files[id] || []).forEach(function (part) {
            var name = id + '-' + part;
            if (names.indexOf(name) >= 0 && !parts[name]) load(file, name, 0, true);
          });
        });
      });
    },
    /** 已經載入的字型檔和它們的哪幾份。 */
    loaded: function () {
      return fonts().filter(function (file) { return file.GetStatus() === 0; }).map(function (file) { return file.GetID(); })
        .concat(Object.keys(parts).filter(function (name) { return parts[name] === 'done'; }));
    },
    /** 這個字型檔的內容載好了，但文件要的部分到齊了沒有？ */
    waiting: function (loader) {
      var id = loader.GetID();
      if (!files || !files[id]) return false;
      loaders[id] = loader;
      var busy = complete(id);
      if (busy && opened && used[id]) {
        painted = true;
        return false;
      }
      if (!busy) used[id] = true;
      return busy;
    },
    /** 文件開好了。常用字還沒載入的話，現在先載，待會打字就有。 */
    opened: function () {
      opened = true;
      setTimeout(function () {
        if (!files) return;
        wanted |= 2;
        complete();
      }, 1000);
    },
    /** 文件用到哪幾份。產生 PDF 的時候，轉換器也要補齊（app/convert.worker.js）。 */
    parts: function () {
      var list = [];
      for (var i = 1; i < 32; i++) if (wanted & (1 << i)) list.push(i);
      return list;
    },
    /** 要畫這個字了。通常早就看過，沒有的話現在去抓。 */
    draw: function (code) {
      if (see(code)) repaint();
    },
  };
})();
