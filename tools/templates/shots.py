#!/usr/bin/env python3
"""用文房自己的引擎把範本印成 PDF，再做成首頁的縮圖。

  tools/templates/shots.py <網站網址，例如 http://127.0.0.1:8811/word/> [<放每一頁圖片的目錄>]

需要 playwright、Chrome、pdftoppm、pillow。
"""
import asyncio, base64, os, subprocess, sys, tempfile
from PIL import Image
from playwright.async_api import async_playwright

SITE = sys.argv[1]
PAGES = sys.argv[2] if len(sys.argv) > 2 else None
HERE = os.path.join(os.path.dirname(os.path.abspath(__file__)), '../../templates')


async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(channel='chrome', args=['--no-sandbox'])
        page = await browser.new_page(viewport={'width': 1400, 'height': 900}, locale='zh-TW')
        await page.goto(SITE)
        for name in sorted(os.listdir(HERE)):
            slug, ext = os.path.splitext(name)
            if ext == '.webp' or slug == 'blank':
                continue
            await page.evaluate('''async (name) => {
              const data = new Uint8Array(await (await fetch('templates/' + name)).arrayBuffer());
              await wenfangDebug.open({ name, data, fresh: true });
              await new Promise((resolve) => setTimeout(resolve, 1500));
              window.job = wenfangDebug.doc.editor.export('pdf');
            }''', name)
            if ext == '.xlsx':  # 試算表會先問範圍和縮放
                await page.frame_locator('iframe').locator('.asc-window .btn.primary').click()
            data = await page.evaluate('''async () => {
              const pdf = await window.job;
              wenfangDebug.doc.dirty = false;
              let text = '';
              for (let i = 0; i < pdf.length; i += 32768) text += String.fromCharCode(...pdf.subarray(i, i + 32768));
              return btoa(text);
            }''')
            with tempfile.TemporaryDirectory() as folder:
                pdf = f'{folder}/a.pdf'
                open(pdf, 'wb').write(base64.b64decode(data))
                pages = subprocess.run(['pdfinfo', pdf], capture_output=True, text=True).stdout.split('Pages:')[1].split()[0]
                subprocess.run(['pdftoppm', '-r', '110', '-f', '1', '-l', '1', '-singlefile', '-png', pdf, f'{folder}/a'], check=True)
                image = Image.open(f'{folder}/a.png').convert('RGB')
                image.thumbnail((448, 296 if image.width > image.height else 420), Image.LANCZOS)
                image.save(f'{HERE}/{slug}.webp', quality=84, method=6)
                if PAGES:
                    subprocess.run(['pdftoppm', '-r', '70', '-png', pdf, f'{PAGES}/{slug}'], check=True)
                print(f'{name}：{pages} 頁，縮圖 {image.size}')
        await browser.close()

asyncio.run(main())
