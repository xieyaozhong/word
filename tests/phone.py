#!/usr/bin/env python3
"""用 WebKit（Safari 的核心）假裝成 iPhone 和 iPad，把網頁版從頭用一遍。

  pip install playwright && playwright install --with-deps webkit
  python3 tests/phone.py <放畫面的目錄> [只跑哪幾項：phone tablet fonts ahead busy update offline]
"""
import asyncio, base64, functools, http.server, io, os, re, sys, threading, time, zipfile
from playwright.async_api import async_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import serve

OUT = sys.argv[1]
os.makedirs(OUT, exist_ok=True)
SITE = 'http://127.0.0.1:8811/word/'
ENGINE = re.search(r'"(.+)"', open(f'{serve.ROOT}/app/engine-id.js', encoding='utf-8').read())[1]
failed = 0
# 測試機沒有分享選單，換成假的，把分享出去的檔案留下來檢查。deny：先拒絕幾次（準備太久，瀏覽器會要求再點一次）
SHARE = '''
  window.shared = []; window.deny = 0;
  Object.defineProperty(navigator, 'canShare', { value: () => true });
  Object.defineProperty(navigator, 'share', { value: async ({ files: [file] }) => {
    if (window.deny-- > 0) throw new DOMException('', 'NotAllowedError');
    const data = new Uint8Array(await file.arrayBuffer());
    let text = '';
    for (let i = 0; i < data.length; i += 32768) text += String.fromCharCode(...data.subarray(i, i + 32768));
    window.shared.push([file.name, btoa(text)]);
  } });'''


class Site(serve.Handler):
    """測試用的網站。down：斷線；busy：忙不過來，每個檔案第一次要都說 503；newer：假裝出了新版，引擎的編號多一個 x。"""
    down = newer = False
    busy = None

    def do_GET(self):
        if Site.down:
            self.close_connection = True
            return
        if Site.busy is not None and self.path != '/word/' and self.path not in Site.busy:
            Site.busy.add(self.path)
            self.send_response(503)
            self.send_header('Content-Length', '0')
            self.end_headers()
            return
        if Site.newer:
            self.path = self.path.replace(f'/engine/{ENGINE}x/', f'/engine/{ENGINE}/')
            if self.path.split('?')[0].endswith(('/engine-id.js', '/sw-engine.js', '/packed.js')):
                body = open(self.translate_path(self.path), encoding='utf-8').read().replace(ENGINE, f'{ENGINE}x').encode()
                self.send_response(200)
                self.send_header('Content-Type', 'text/javascript')
                self.send_header('Content-Length', str(len(body)))
                self.end_headers()
                self.wfile.write(body)
                return
        super().do_GET()


def check(name, ok, more=''):
    global failed
    failed += not ok
    print('通過' if ok else '不對', name, more, flush=True)


class Phone:
    def __init__(self, browser, name, **device):
        self.browser, self.name, self.device, self.shots = browser, name, device, 0

    async def __aenter__(self):
        self.context = await self.browser.new_context(locale='zh-TW', **self.device)
        await self.context.add_init_script(SHARE)
        self.page = await self.context.new_page()
        self.page.on('pageerror', lambda error: check(f'{self.name}：網頁錯誤', False, str(error)[:300]))
        self.page.on('console', lambda message: print('   [console]', message.text[:300]) if message.type == 'error' and 'warm.json' not in message.text and Site.busy is None else None)
        await self.page.goto(SITE)
        await self.page.wait_for_timeout(1000)
        return self

    async def __aexit__(self, *_):
        await self.context.close()

    async def shot(self, name):
        self.shots += 1
        await self.page.screenshot(path=f'{OUT}/{self.name}-{self.shots:02}-{name}.png')

    async def tap(self, x, y, wait=900):
        await self.page.touchscreen.tap(x, y)
        await self.page.wait_for_timeout(wait)

    async def press(self, selector, text=None, wait=900, frame=False):
        """點網頁上（frame：編輯器裡）的東西。"""
        root = self.page.frame_locator('#holder iframe') if frame else self.page
        item = root.locator(selector, has_text=text).first
        await item.scroll_into_view_if_needed()
        box = await item.bounding_box()
        await self.tap(box['x'] + box['width'] / 2, box['y'] + box['height'] / 2, wait)

    async def type(self, text):
        await self.page.keyboard.type(text)
        await self.page.wait_for_timeout(700)

    async def ready(self):
        await self.page.wait_for_function("wenfangDebug.doc?.editor?.ready && document.querySelector('#opening').hidden", timeout=120000)
        await self.page.wait_for_timeout(1500)

    async def template(self, path):
        start = time.time()
        await self.page.evaluate('''async (name) => void wenfangDebug.open({ name, data: new Uint8Array(await (await fetch('templates/' + name)).arrayBuffer()) })''', path)
        await self.ready()
        return time.time() - start - 1.5

    async def ink(self):
        """文件的畫面上有多少深色的點。"""
        return await self.page.evaluate('''() => {
          const canvas = document.querySelector('#holder iframe').contentDocument.querySelector('#id_viewer');
          const copy = Object.assign(document.createElement('canvas'), { width: canvas.width, height: canvas.height });
          const pen = copy.getContext('2d');
          pen.drawImage(canvas, 0, 0);
          const { data } = pen.getImageData(0, 0, copy.width, copy.height);
          let count = 0;
          for (let i = 0; i < data.length; i += 4) if (data[i + 3] > 200 && data[i] + data[i + 1] + data[i + 2] < 300) count += 1;
          return count;
        }''')

    async def state(self):
        return await self.page.evaluate("[document.querySelector('#doc-name').textContent, document.querySelector('#doc-state').textContent, document.querySelector('#toasts').textContent]")

    async def share(self, label, wait=6000):
        await self.press('#save-as')
        await self.press('.menu button', label, 0)
        for _ in range(wait // 200):
            await self.page.wait_for_timeout(200)
            if files := await self.page.evaluate('shared.splice(0)'):
                await self.page.wait_for_timeout(1500)
                return files[0][0], base64.b64decode(files[0][1])
            if await self.page.locator('dialog').count():
                return None
        return None

    async def names(self):
        return await self.page.evaluate("[...document.querySelectorAll('#recent .file b')].map((item) => item.textContent)")


def inside(data, text, folder):
    pack = zipfile.ZipFile(io.BytesIO(data))
    return any(text in pack.read(name).decode('utf8', 'ignore') for name in pack.namelist() if name.startswith(folder))


async def phone(browser, device):
    async with Phone(browser, 'iPhone', **device) as p:
        await p.shot('首頁')
        check('首頁有安裝說明', await p.page.locator('#install').is_visible())
        await p.press('#install .go')
        await p.shot('安裝說明')
        await p.press('dialog button', '知道了')

        await p.press('[data-new=word]')
        await p.ready()
        await p.shot('新文件')
        check('用手指操作的畫面', await p.page.evaluate('wenfangDebug.doc.editor.touch'))
        await p.tap(200, 300)
        await p.type('手機打的字')
        await p.shot('打字')
        file = await p.share('Word 文件')
        check('分享 docx', bool(file) and inside(file[1], '手機打的字', 'word/document.xml'), file and file[0])
        file = await p.share('PDF', 20000)
        check('做成 PDF', bool(file) and file[1].startswith(b'%PDF'), file and (file[0], len(file[1])))
        await p.tap(200, 300)
        await p.type('再加一句')
        await p.page.wait_for_timeout(9000)
        check('自動留在文房裡', (await p.state())[1] == '已存檔', await p.state())
        await p.type('最後一句')
        await p.page.reload()  # 就像被系統關掉
        await p.ready()
        await p.shot('重新打開')
        file = await p.share('Word 文件')
        check('接著上次的內容', bool(file) and inside(file[1], '最後一句', 'word/document.xml'), await p.state())
        await p.press('#more')
        await p.shot('更多')
        await p.press('.menu button', '看整頁排版', 1500)
        await p.shot('整頁')
        await p.press('#more')
        await p.press('.menu button', '深色', 1500)
        await p.shot('深色')
        await p.press('#more')
        await p.press('.menu button', '深色', 1500)
        await p.press('#more')
        await p.press('.menu button', '完整的工具列', 500)
        await p.ready()
        await p.shot('完整的工具列')
        await p.press('#more')
        await p.press('.menu button', '手指操作', 500)
        await p.ready()
        await p.press('#to-home', wait=3000)
        check('首頁列出檔案', await p.names() == ['未命名文件.docx'], await p.names())

        await p.template('budget.xlsx')
        await p.shot('試算表')
        for _ in range(2):
            await p.page.touchscreen.tap(150, 350)
            await p.page.wait_for_timeout(120)
        await p.page.wait_for_timeout(900)
        print('   儲存格', await p.page.evaluate("(() => { const page = document.querySelector('#holder iframe'); return [document.activeElement.tagName, page.contentDocument.activeElement?.id, page.contentDocument.hasFocus()]; })()"))
        await p.type('54321')
        await p.shot('儲存格打字')
        await p.page.keyboard.press('Enter')
        file = await p.share('Excel 活頁簿')
        check('分享 xlsx', bool(file) and inside(file[1], '54321', 'xl/'), file and file[0])
        await p.share('PDF', 3000)
        await p.press('dialog button', '全部', 5000)
        files = await p.page.evaluate('shared.splice(0)')
        check('試算表做成 PDF', bool(files) and base64.b64decode(files[0][1]).startswith(b'%PDF'))
        for _ in range(2):
            await p.page.touchscreen.tap(150, 450)
            await p.page.wait_for_timeout(120)
        await p.page.wait_for_timeout(900)
        await p.type('98765')  # 還沒按換行就離開
        await p.press('#to-home', wait=3000)
        await p.press('#recent .file', 'budget.xlsx', 500)
        await p.ready()
        rows = await p.page.evaluate("wenfangDebug.doc.editor.export('csv').then((data) => new TextDecoder().decode(data))")
        check('打到一半的儲存格有留下來', '98765' in rows)
        await p.press('#to-home', wait=3000)

        await p.template('pitch.pptx')
        await p.shot('簡報')
        view = await p.page.frame_locator('#holder iframe').locator('#id_viewer').bounding_box()
        await p.tap(view['x'] + view['width'] * .27, view['y'] + view['height'] / 2 - view['width'] * .037)  # 標題
        await p.type('新的')
        await p.shot('簡報打字')
        await p.page.evaluate('window.deny = 1')
        check('準備太久會請使用者再點一次', await p.share('PowerPoint 簡報', 8000) is None and await p.page.locator('dialog').count() == 1)
        await p.press('dialog button', '分享', 1500)
        files = await p.page.evaluate('shared.splice(0)')
        check('分享 pptx', bool(files) and inside(base64.b64decode(files[0][1]), '新的', 'ppt/slides/'))
        await p.press('.navbar .icon-only >> nth=2', wait=2500, frame=True)
        await p.shot('放映')
        await p.press('.pe-preview__close', wait=1500, frame=True)
        await p.shot('放映結束')
        await p.press('#to-home', wait=3000)
        await p.shot('首頁有檔案')


async def tablet(browser, device):
    async with Phone(browser, 'iPad', **device) as p:
        await p.shot('首頁')
        await p.template('minutes.docx')
        await p.shot('文件')
        check('平板用完整的工具列', not await p.page.evaluate('wenfangDebug.doc.editor.touch'))
        typing = "document.querySelector('#holder iframe').contentDocument.activeElement?.id === 'area_id'"
        check('剛開檔不跳出鍵盤', not await p.page.evaluate(typing))
        await p.tap(410, 520)
        check('點一下就能打字', await p.page.evaluate(typing))
        await p.type('平板打的字')
        await p.shot('打字')
        file = await p.share('Word 文件')
        check('平板分享 docx', bool(file) and inside(file[1], '平板打的字', 'word/document.xml'), await p.state())
        await p.press('#more')
        await p.press('.menu button', '手指操作', 500)
        await p.ready()
        await p.shot('手指操作')
        await p.tap(560, 850)
        await p.type('換畫面再打')
        file = await p.share('Word 文件')
        check('換成手指操作的畫面', bool(file) and inside(file[1], '換畫面再打', 'word/document.xml'), await p.state())
        await p.press('#to-home', wait=3000)


async def fonts(browser, device):
    """中文字型分成好幾份，用到才下載：剛打的字、少見的字都要畫得出來。"""
    async with Phone(browser, '字型', **device) as p:
        await p.press('[data-new=word]')
        await p.ready()
        await p.tap(200, 300)
        before = await p.ink()
        for text in ('颱風', '堃喆', '龘'):
            await p.type(text)
            await p.page.wait_for_timeout(2500)
            now = await p.ink()
            check(f'看得到「{text}」', now - before > 300 * len(text), now - before)
            before = now
        await p.shot('少見的字')
        file = await p.share('Word 文件')
        check('打的字都在', bool(file) and inside(file[1], '颱風堃喆龘', 'word/document.xml'))


async def ahead(browser, device):
    """首頁閒著的時候先載入一個編輯器，開檔就用它。"""
    async with Phone(browser, '先準備', **device) as p:
        slow = await p.template('resume.docx')
        await p.press('#to-home', wait=1000)
        await p.page.wait_for_function("document.querySelector('#desk.waiting iframe')", timeout=60000)
        await p.page.wait_for_timeout(6000)
        await p.shot('首頁')
        check('看不到先載入的編輯器', await p.page.evaluate("document.elementFromPoint(innerWidth / 2, innerHeight / 2).closest('#home') !== null && document.activeElement === document.body"))
        await p.page.evaluate("window.spare = document.querySelector('#holder iframe')")
        fast = await p.template('minutes.docx')
        check('用先載入的那一個', await p.page.evaluate('wenfangDebug.doc.editor.frame === spare'), f'第一次 {slow:.1f} 秒，之後 {fast:.1f} 秒')
        await p.shot('文件')
        await p.press('#to-home', wait=1000)
        await p.page.wait_for_function("document.querySelector('#desk.waiting iframe')", timeout=60000)
        await p.press('[data-new=cell]')  # 不是先載入的那一種
        await p.ready()
        check('別種檔案也開得了', await p.page.evaluate("wenfangDebug.doc.editor.kind === 'cell'"))
        kinds = await p.page.evaluate("caches.keys().then(async (names) => { const files = (await Promise.all(names.map(async (name) => (await caches.open(name)).keys()))).flat(); return ['.br', '.gz'].map((end) => files.filter(({ url }) => url.endsWith(end)).length); })")
        print(f'   下載了 {kinds[0]} 個 .br、{kinds[1]} 個 .gz')


async def busy(browser, device):
    """網站忙不過來，每個檔案第一次要都被退回。"""
    Site.busy = set()
    try:
        async with Phone(browser, '忙不過來', **device) as p:
            await p.page.wait_for_function('Boolean(window.wenfangDebug)', timeout=30000)
            start = time.time()
            await p.press('[data-new=word]')
            await p.ready()
            await p.tap(200, 300)
            await p.type('忙線')
            await p.shot('文件')
            file = await p.share('Word 文件')
            check('網站忙不過來也開得了', bool(file) and inside(file[1], '忙線', 'word/document.xml'), f'{time.time() - start:.1f} 秒，被退回 {len(Site.busy)} 次')
    finally:
        Site.busy = None


async def update(browser, device):
    """網站出了新版。"""
    version = "import('./app/engine-id.js').then(({ ENGINE_ID }) => ENGINE_ID)"

    async def newest(p):
        for _ in range(60):
            try:
                if await p.page.evaluate(version) == f'{ENGINE}x' and await p.page.evaluate('Boolean(window.wenfangDebug)'):
                    return True
            except Exception:  # 正在重新載入
                pass
            await p.page.wait_for_timeout(500)
        return False

    async with Phone(browser, '換版', **device) as p:
        await p.press('[data-new=word]')
        await p.ready()
        await p.page.wait_for_timeout(9000)  # 等它存好自己的檔案
        Site.newer = True
        try:
            await p.page.evaluate('navigator.serviceWorker.getRegistration().then((registration) => registration.update())')
            await p.page.wait_for_timeout(5000)
            await p.tap(200, 300)
            await p.type('換版時打的字')
            file = await p.share('Word 文件')
            check('換版時開著的文件照常用', bool(file) and inside(file[1], '換版時打的字', 'word/document.xml'), await p.page.evaluate(version))
            await p.page.evaluate("document.querySelector('#to-home').click()")
            check('回首頁就換成新版', await newest(p))
            files = await p.page.evaluate(f"caches.open('engine-{ENGINE}x').then((cache) => cache.keys()).then((keys) => keys.map(({{ url }}) => url))")
            check('新版先下載好才換', any('/word/sdk-all.js' in url for url in files) and any('/x2t-lite.wasm' in url for url in files), len(files))
            await p.template('resume.docx')
            await p.shot('新版')
            await p.press('#to-home', wait=12000)
            names = await p.page.evaluate('caches.keys()')
            check('舊版刪掉了', not any(name == f'engine-{ENGINE}' for name in names), names)
        finally:
            Site.newer = False


async def offline(browser, device):
    """裝到主畫面以後，關掉網站再打開。"""
    async with Phone(browser, '離線', **device) as p:
        await p.context.add_init_script("Object.defineProperty(navigator, 'standalone', { value: true })")
        await p.page.reload()
        await p.page.wait_for_function("document.querySelector('#ready').textContent.includes('下載好了')", timeout=120000)
        await p.shot('準備好了')
        Site.down = True
        await p.page.reload()
        await p.page.wait_for_timeout(1500)
        await p.shot('首頁')
        await p.press('[data-new=cell]')
        await p.ready()
        for _ in range(2):
            await p.page.touchscreen.tap(150, 350)
            await p.page.wait_for_timeout(120)
        await p.page.wait_for_timeout(900)
        await p.type('24680')
        await p.shot('打字')
        file = await p.share('Excel 活頁簿')
        check('裝好以後，沒有網路也能用', bool(file) and inside(file[1], '24680', 'xl/'), file and file[0])


async def main():
    server = http.server.ThreadingHTTPServer(('127.0.0.1', 8811), functools.partial(Site, directory=serve.ROOT))
    server.daemon_threads = True
    threading.Thread(target=server.serve_forever, daemon=True).start()
    async with async_playwright() as playwright:
        browser = await playwright.webkit.launch()
        print('WebKit', browser.version)
        for run, device in ((phone, 'iPhone 15'), (tablet, 'iPad (gen 7)'), (fonts, 'iPhone 15'), (ahead, 'iPhone 15'), (busy, 'iPhone 15'), (update, 'iPhone 15'), (offline, 'iPhone 15')):
            if len(sys.argv) > 2 and run.__name__ not in sys.argv[2:]:
                continue
            try:
                await run(browser, playwright.devices[device])
            except Exception as error:
                check(f'{device} 中途停下來', False, str(error)[:600])
    sys.exit(f'{failed} 項不對' if failed else 0)

asyncio.run(main())
