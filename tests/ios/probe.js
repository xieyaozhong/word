// 只在測試時放進網頁：把錯誤和螢幕尺寸的變化送回測試機
(() => {
  const send = (what) => navigator.sendBeacon ? navigator.sendBeacon('__log', what) : fetch('__log', { method: 'POST', body: what });
  const log = (text) => send(`${new Date().toISOString().slice(11, 23)} ${navigator.standalone ? 'app' : 'safari'} ${text}`);
  const size = (why) => {
    const v = visualViewport, d = document.documentElement, desk = document.querySelector('#desk'), f = document.querySelector('#holder iframe');
    const page = f?.contentDocument, box = desk.getBoundingClientRect(), a = page?.activeElement;
    log(`${why} inner=${innerWidth}x${innerHeight} client=${d.clientHeight} vv=${v.width.toFixed()}x${v.height.toFixed()}@${v.offsetTop.toFixed()} scale=${v.scale.toFixed(2)} scrollY=${scrollY.toFixed()} desk=${box.top.toFixed()},${box.height.toFixed()} frame=${f?.clientHeight} active=${document.activeElement?.tagName}/${a?.tagName}#${a?.id} typing=${d.className}`);
  };
  visualViewport.addEventListener('resize', () => size('vv-resize'));
  visualViewport.addEventListener('scroll', () => size('vv-scroll'));
  addEventListener('resize', () => size('resize'));
  addEventListener('scroll', () => size('scroll'));
  const seen = new WeakSet();
  const watch = (page, where) => {
    if (seen.has(page)) return;
    seen.add(page);
    page.addEventListener('error', (e) => log(`${where} 錯誤：${e.message || e.target?.src || e.target?.href} ${e.filename ?? ''}:${e.lineno ?? ''}`), true);
    page.addEventListener('unhandledrejection', (e) => log(`${where} 沒處理：${e.reason?.stack ?? e.reason}`));
    for (const kind of ['error', 'warn']) {
      const old = page.console[kind];
      page.console[kind] = (...text) => { log(`${where} ${kind}：${text.map((t) => t?.stack ?? t).join(' ').slice(0, 400)}`); old.apply(page.console, text); };
    }
    for (const type of ['focusin', 'focusout', 'touchstart', 'touchend', 'mousedown', 'click', 'dblclick']) page.addEventListener(type, (e) => log(`${where} ${type} ${e.target?.tagName}#${e.target?.id} ${e.defaultPrevented ? '擋下' : ''}`), true);
    if (where === '首頁') return;
    for (const type of ['compositionstart', 'compositionupdate', 'compositionend', 'beforeinput', 'input', 'keydown']) page.addEventListener(type, (e) => log(`${where} ${type} #${e.target?.id} ${e.inputType ?? ''} ${JSON.stringify(e.data ?? e.key ?? null)} code=${e.keyCode ?? ''} composing=${e.isComposing} value=${JSON.stringify(e.target?.value?.slice(-12) ?? null)}`), true);
    page.document.addEventListener('selectionchange', () => { const s = page.getSelection(); log(`${where} selectionchange ${s.type} ${s.anchorNode?.nodeName}#${s.anchorNode?.id ?? ''} active=${page.document.activeElement?.id}`); });
  };
  watch(window, '首頁');
  setInterval(() => { for (const f of document.querySelectorAll('iframe')) if (f.contentWindow && f.contentWindow.location.href !== 'about:blank') watch(f.contentWindow, '編輯器'); }, 50);
  addEventListener('load', () => { size('load'); log(`UA ${navigator.userAgent}`); const p = document.createElement('div'); p.style.cssText = 'position:fixed;visibility:hidden;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)'; document.body.append(p); log(`safe-area ${getComputedStyle(p).padding} canShare=${navigator.canShare?.({ files: [new File(['x'], 'a.docx', { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' })] })}`); });
})();
addEventListener('load', () => {
  const send = (text) => navigator.sendBeacon('__log', `${new Date().toISOString().slice(11, 23)} ${navigator.standalone ? 'app' : 'safari'} ${text}`);
  const { converter } = window.wenfangDebug ?? {};
  if (!converter) return send('沒有 wenfangDebug');
  const old = converter.convert.bind(converter);
  converter.convert = async (job) => {
    const start = Date.now();
    send(`轉檔開始 ${job.from} → ${job.to}`);
    try {
      const files = await old(job);
      send(`轉檔好了 ${job.to} ${((Date.now() - start) / 1000).toFixed(1)} 秒 ${Object.entries(files).slice(0, 3).map(([name, data]) => `${name}:${data.length}`)}`);
      return files;
    } catch (error) {
      send(`轉檔失敗 ${error}`);
      throw error;
    }
  };
  const { share } = navigator;
  if (share) Navigator.prototype.share = function (data) { send(`分享 ${data.files?.[0]?.name} ${data.files?.[0]?.size}`); return share.call(this, data).then((v) => { send('分享完成'); return v; }, (e) => { send(`分享 ${e.name} ${e.message}`); throw e; }); };
});

// 每 0.3 秒把畫面上可以按的東西和位置送回測試機，測試就不用透過輔助使用去找（在模擬器裡很慢）
(() => {
  let touch = [0, 0, 0], last = '', order = Date.now();
  addEventListener('touchstart', (e) => { touch = [e.touches[0].clientX, e.touches[0].clientY, touch[2] + 1]; }, { capture: true, passive: true });
  setInterval(() => {
    const v = visualViewport, doc = window.wenfangDebug?.doc, items = [];
    for (const el of document.querySelectorAll('button, a, summary')) {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height || el.closest('[hidden]')) continue;
      items.push([(el.innerText || el.ariaLabel || '').trim().replace(/\s+/g, ' ').slice(0, 40), el.title || '', Math.round(r.x + r.width / 2 - v.offsetLeft), Math.round(r.y + r.height / 2 - v.offsetTop), !el.disabled]);
    }
    const note = document.querySelector('#ready');
    const text = JSON.stringify({ app: !!navigator.standalone, touch, keyboard: Math.round(innerHeight - v.height), height: Math.round(v.height), width: Math.round(v.width), ready: !!doc?.editor?.ready && !!document.querySelector('#opening')?.hidden, name: doc?.name ?? '', prepared: note && !note.hidden ? note.innerText : '', dialog: document.querySelector('dialog[open]')?.innerText.slice(0, 200) ?? '', items });
    if (text === last) return;
    last = text;
    navigator.sendBeacon('__state', text.replace('{', `{"order":${++order},`));
  }, 300);
})();
