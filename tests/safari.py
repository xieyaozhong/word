#!/usr/bin/env python3
"""用真的 Safari 試用網頁版（要在 macOS 上跑，需要 selenium）。

  python3 tests/safari.py <放畫面的目錄>
"""
import atexit, base64, os, subprocess, sys, time
from selenium import webdriver

OUT = sys.argv[1]
os.makedirs(OUT, exist_ok=True)
HERE = os.path.dirname(os.path.abspath(__file__))
server = subprocess.Popen([sys.executable, f'{HERE}/serve.py', '8811'], stdout=subprocess.DEVNULL)
atexit.register(server.terminate)
time.sleep(1)
failed = 0

# 收集網頁和編輯器（iframe）裡的錯誤
WATCH = '''
  window.problems = [];
  const seen = new WeakSet();
  const watch = (page, where) => {
    if (seen.has(page)) return;
    seen.add(page);
    page.addEventListener('error', (e) => problems.push(`${where}: ${e.message || e.target?.src || e.target?.href} ${e.filename ?? ''}:${e.lineno ?? ''}`), true);
    page.addEventListener('unhandledrejection', (e) => problems.push(`${where}: ${e.reason?.stack ?? e.reason}`));
    const { error } = page.console;
    page.console.error = (...text) => { problems.push(`${where}: ${text.join(' ').slice(0, 300)}`); error.apply(page.console, text); };
  };
  watch(window, '首頁');
  setInterval(() => { for (const frame of document.querySelectorAll('iframe')) if (frame.contentWindow?.location.href !== 'about:blank') watch(frame.contentWindow, '編輯器'); }, 20);
'''
# 畫面上有幾成的點不是空白（編輯區是 canvas）
PAINTED = '''
  const page = document.querySelector('#holder iframe').contentDocument;
  const out = {};
  for (const id of ['id_viewer', 'ws-canvas', 'id_main', 'id_hor_ruler']) {
    const canvas = page.getElementById(id);
    if (!canvas?.getContext) continue;
    const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
    let ink = 0, any = 0;
    for (let i = 0; i < data.length; i += 4) { if (data[i + 3]) any += 1; if (data[i + 3] && data[i] + data[i + 1] + data[i + 2] < 380) ink += 1; }
    out[id] = [canvas.width, canvas.height, any, ink];
  }
  return out;'''


def check(name, ok, more=''):
    global failed
    failed += not ok
    print('[Safari]', '通過' if ok else '不對', name, more, flush=True)


def start():
    for chance in range(4):  # 剛開機的測試機很慢，Safari 有時來不及啟動
        try:
            return webdriver.Safari()
        except Exception as error:
            print('Safari 還沒準備好', str(error)[:120], flush=True)
            time.sleep(10)
    sys.exit('Safari 打不開')


driver = start()
run = lambda code, *args: driver.execute_async_script(f'const done = arguments[arguments.length - 1]; (async (...args) => {{ {code} }})(...arguments).then((v) => done({{ v }}), (e) => done({{ e: String(e?.stack ?? e) }}))', *args)


def shot(name):
    driver.save_screenshot(f'{OUT}/safari-{name}.png')
    subprocess.run(['screencapture', '-x', f'{OUT}/safari-{name}-螢幕.png'], check=False)


try:
    driver.set_window_size(1280, 860)
    driver.set_script_timeout(120)
    print(driver.capabilities.get('browserVersion'))
    driver.get('http://127.0.0.1:8811/word/')
    driver.execute_script(WATCH)
    time.sleep(3)
    shot('1-首頁')
    check('首頁', driver.execute_script("return document.querySelectorAll('#templates li').length") == 6)

    opening = '''
      const data = new Uint8Array(await (await fetch('templates/' + args[0])).arrayBuffer());
      await wenfangDebug.open({ name: args[1], data, fresh: true });
      return [Boolean(wenfangDebug.doc?.editor?.ready), document.querySelector('#toasts').textContent];'''
    for file, name in (('minutes.docx', '會議紀錄.docx'), ('memo.docx', '備忘錄.docx'), ('budget.xlsx', '每月收支.xlsx'), ('pitch.pptx', '提案簡報.pptx')):
        start = time.time()
        answer = run(opening, file, name)
        check(f'開啟 {name}', (answer.get('v') or [False])[0], f'{time.time() - start:.1f} 秒 {answer}')
        for _ in range(10):
            time.sleep(1)
            painted = run(PAINTED)
            if any(v[3] > 500 for v in (painted.get('v') or {}).values()):
                break
        check('畫出內容', any(v[3] > 500 for v in (painted.get('v') or {}).values()), painted)
        shot(f'2-{file}')
        if file != 'minutes.docx':
            continue
        driver.switch_to.frame(driver.find_element('css selector', '#holder iframe'))
        webdriver.ActionChains(driver).send_keys('Typed in Safari ').perform()
        driver.switch_to.default_content()
        time.sleep(1)
        check('打字', run("return document.querySelector('#doc-state').textContent").get('v') == '有修改還沒下載', run("return document.querySelector('#doc-state').textContent"))
        for ext in ('docx', 'pdf'):
            answer = run("const u = await wenfangDebug.doc.editor.export(args[0]); let t = ''; for (let i = 0; i < u.length; i += 32768) t += String.fromCharCode(...u.subarray(i, i + 32768)); return btoa(t);", ext)
            data = base64.b64decode(answer.get('v') or '')
            check(f'輸出 {ext}', len(data) > 5000, answer.get('e', len(data)))
            open(f'{OUT}/safari-輸出.{ext}', 'wb').write(data)
        shot('3-打字')
        run("wenfangDebug.doc.dirty = false")
    print(run("return (await caches.keys()).join() + ' ' + JSON.stringify(await navigator.storage?.estimate?.())"))
    for problem in driver.execute_script('return window.problems') or []:
        print('[頁面錯誤]', problem[:500])
finally:
    driver.quit()
print('[Safari]', f'{failed} 項有問題' if failed else '全部通過')
sys.exit(1 if failed else 0)
