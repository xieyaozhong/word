#!/usr/bin/env python3
"""用 WebKit（Safari 的核心）假裝成 iPhone 和 iPad，把網頁版從頭用一遍。

  pip install playwright && playwright install --with-deps webkit
  python3 tests/phone.py <放畫面的目錄>
"""
import asyncio, base64, io, os, subprocess, sys, time, zipfile
from playwright.async_api import async_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = sys.argv[1]
os.makedirs(OUT, exist_ok=True)
SITE = 'http://127.0.0.1:8811/word/'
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
        self.page.on('console', lambda message: print('   [console]', message.text[:300]) if message.type == 'error' and 'warm.json' not in message.text else None)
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
        await self.page.evaluate('''async (name) => wenfangDebug.open({ name, data: new Uint8Array(await (await fetch('templates/' + name)).arrayBuffer()) })''', path)
        await self.ready()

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


async def offline(browser, device, server):
    """裝到主畫面以後，關掉網站再打開。"""
    async with Phone(browser, '離線', **device) as p:
        await p.context.add_init_script("Object.defineProperty(navigator, 'standalone', { value: true })")
        await p.page.reload()
        await p.page.wait_for_function("document.querySelector('#ready').textContent.includes('下載好了')", timeout=120000)
        await p.shot('準備好了')
        server.terminate()
        server.wait()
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
    server = subprocess.Popen([sys.executable, f'{HERE}/serve.py', '8811'], stdout=subprocess.DEVNULL)
    time.sleep(1)
    try:
        async with async_playwright() as playwright:
            browser = await playwright.webkit.launch()
            print('WebKit', browser.version)
            for run, device, *more in ((phone, 'iPhone 15'), (tablet, 'iPad (gen 7)'), (offline, 'iPhone 15', server)):
                try:
                    await run(browser, playwright.devices[device], *more)
                except Exception as error:
                    check(f'{device} 中途停下來', False, str(error)[:600])
    finally:
        server.terminate()
    sys.exit(f'{failed} 項不對' if failed else 0)

asyncio.run(main())
