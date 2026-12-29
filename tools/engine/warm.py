#!/usr/bin/env python3
"""記下每一種編輯器開檔時用到的引擎檔案，寫成 engine/<版本>/warm.json。
第一次使用時照這張表先下載，才能顯示進度。

  tools/engine/warm.py <網站網址，例如 http://127.0.0.1:8811/word/>

需要 playwright 和 Chrome。引擎組好之後跑一次。
"""
import asyncio, glob, gzip, json, os, sys
from playwright.async_api import async_playwright

SITE = sys.argv[1]
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '../..')
ENGINE = glob.glob(f'{ROOT}/engine/*/')[0]
FILES = {'word': 'blank.docx', 'cell': 'blank.xlsx', 'slide': 'blank.pptx', 'pdf': None}
PDF = b'''%PDF-1.4
1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj
2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj
3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]>>endobj
trailer<</Root 1 0 R>>
%%EOF'''


async def used(playwright, kind, name):
    browser = await playwright.chromium.launch(channel='chrome', args=['--no-sandbox'])
    page = await (await browser.new_context(viewport={'width': 1400, 'height': 900}, locale='zh-TW')).new_page()
    await page.goto(SITE)
    done = await page.evaluate('''async ([name, pdf]) => {
      const data = name ? new Uint8Array(await (await fetch('templates/' + name)).arrayBuffer()) : new TextEncoder().encode(pdf);
      await wenfangDebug.open({ name: name ?? 'a.pdf', data, fresh: true });
      return Boolean(wenfangDebug.doc?.editor);
    }''', [name, PDF.decode()])
    assert done, kind
    await page.wait_for_timeout(5000)
    paths = await page.evaluate('''async () => {
      const [cache] = (await caches.keys()).filter((name) => name.startsWith('engine-'));
      return (await (await caches.open(cache)).keys()).map(({ url }) => decodeURIComponent(url.split(cache.replace('engine-', 'engine/') + '/')[1].split('?')[0]));
    }''')
    await browser.close()
    return set(paths)


async def main():
    out = f'{ENGINE}/warm.json'
    if os.path.exists(out):
        os.unlink(out)
    async with async_playwright() as p:
        sets = {kind: await used(p, kind, name) for kind, name in FILES.items()}
    common = set.intersection(*(sets[k] for k in ('word', 'cell', 'slide')))

    def sizes(paths):
        rows = []
        for path in sorted(paths):
            data = open(ENGINE + path, 'rb').read()
            rows.append([path, len(data) if path.endswith(('.gz', '.png', '.woff2')) else len(gzip.compress(data, 6)), len(data)])
        return rows

    lists = {'common': sizes(common), **{kind: sizes(paths - common) for kind, paths in sets.items()}}
    lists['diagram'] = []
    json.dump(lists, open(out, 'w'), separators=(',', ':'))
    for kind, rows in lists.items():
        print(f"{kind}：{len(rows)} 個檔案，{sum(r[1] for r in rows) / 1048576:.1f} MB")
        for path, size, _ in sorted(rows, key=lambda r: -r[1])[:6]:
            print(f'    {size / 1048576:6.2f} {path}')

asyncio.run(main())
