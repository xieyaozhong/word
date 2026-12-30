"""mem_wk.py <輸出目錄> <名字=版本的目錄>…：在 WebKit 裡連續開關檔案，記下網頁行程用多少記憶體（MB）：最高／停下來以後"""
import asyncio, base64, http.server, functools, os, subprocess, sys, threading, time
from playwright.async_api import async_playwright
UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.5 Mobile/15E148 Safari/604.1'
READY = "window.wenfangDebug?.doc?.editor?.ready && document.querySelector('#opening').hidden"
peak = [0]
def rss():
    best = 0
    for line in subprocess.run(['ps', '-axo', 'rss=,command='], capture_output=True, text=True).stdout.splitlines():
        size, _, cmd = line.strip().partition(' ')
        if 'WebProcess' in cmd or 'WebKit.WebContent' in cmd: best = max(best, int(size) / 1024)
    return best
def watch():
    while True: peak[0] = max(peak[0], rss()); time.sleep(0.25)
class Quiet(http.server.SimpleHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'
    def log_message(self, *a): pass
    def translate_path(self, path): return super().translate_path(path[5:] if path.startswith('/word/') else path)
def serve(root, port):
    server = http.server.ThreadingHTTPServer(('127.0.0.1', port), functools.partial(Quiet, directory=root)); threading.Thread(target=server.serve_forever, daemon=True).start()
async def main():
    threading.Thread(target=watch, daemon=True).start()
    async with async_playwright() as p:
        for n, arg in enumerate(sys.argv[2:]):
            name, root = arg.split('='); port = 8701 + n; serve(root, port); url = f'http://127.0.0.1:{port}/word/'
            for kind, dev in {'phone': dict(viewport={'width': 402, 'height': 760}, device_scale_factor=3, is_mobile=True, has_touch=True, user_agent=UA)}.items():
                b = await p.webkit.launch(); c = await b.new_context(locale='zh-TW', **dev); await c.add_init_script('delete window.showOpenFilePicker; delete window.showSaveFilePicker;')
                async def note(step): await pg.wait_for_timeout(4000); print(f'{name} {kind} {step}：最高 {peak[0]:.0f}，之後 {rss():.0f}', flush=True); peak[0] = 0
                async def new(k): await pg.evaluate("(k) => document.querySelector(`[data-new=${k}]`).click()", k); await pg.wait_for_function(READY, timeout=120000)
                async def drop(path):
                    await pg.evaluate("(b) => { window.__d = Uint8Array.from(atob(b), (c) => c.charCodeAt(0)); }", base64.b64encode(open(path, 'rb').read()).decode())
                    await pg.evaluate("(n) => void wenfangDebug.open({ name: n, data: __d, source: null })", path.split('/')[-1]); await pg.wait_for_function(READY, timeout=120000)
                async def back():
                    for _ in range(40):
                        await pg.evaluate("() => { if (wenfangDebug.doc) { wenfangDebug.doc.dirty = false; document.querySelector('#to-home').click() } }"); await pg.wait_for_timeout(500)
                        if await pg.evaluate("!document.querySelector('#home').hidden && !wenfangDebug.doc"): break
                pg = await c.new_page(); await pg.goto(url); await pg.wait_for_function('Boolean(window.wenfangDebug)'); await new('word'); await pg.wait_for_timeout(8000); await pg.close()
                pg = await c.new_page(); await pg.goto(url); await pg.wait_for_function('Boolean(window.wenfangDebug)'); peak[0] = 0
                await note('首頁')
                for step, go in [('resume.docx', lambda: drop('templates/resume.docx')), ('budget.xlsx', lambda: drop('templates/budget.xlsx')), ('pitch.pptx', lambda: drop('templates/pitch.pptx')), ('新文件', lambda: new('word')), ('新試算表', lambda: new('cell')), ('新簡報', lambda: new('slide')), ('新文件', lambda: new('word')), ('新文件', lambda: new('word'))]:
                    await go(); await note(step); await back(); await note('  回首頁')
                await b.close()
asyncio.run(main())
