#!/usr/bin/env python3
"""記下開檔時用到的引擎檔案，寫成 engine/<版本>/warm.json。第一次使用時照這張表先下載，才能顯示進度。

  tools/engine/warm.py <網站網址，例如 http://127.0.0.1:8811/word/>

word、cell、slide、pdf         完整的工具列，開一份空白檔案要用的
touch-word、touch-cell、…      手指操作的畫面，同上
more、touch-more               其他會用到的：範本裡的字型、匯出、各種面板。裝成 app 之後才先下載，沒有網路也能用

需要 playwright 和 Chrome。引擎組好之後跑一次。
"""
import asyncio, glob, gzip, json, os, sys
from playwright.async_api import async_playwright

SITE = sys.argv[1]
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '../..')
ENGINE = glob.glob(f'{ROOT}/engine/*/')[0]
BLANK = {'word': ['blank.docx'], 'cell': ['blank.xlsx'], 'slide': ['blank.pptx']}
TEMPLATES = ['minutes.docx', 'memo.docx', 'resume.docx', 'quote.xlsx', 'budget.xlsx', 'pitch.pptx']
PDF = b'''%PDF-1.4
1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj
2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj
3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]>>endobj
trailer<</Root 1 0 R>>
%%EOF'''
DESKTOP = {'viewport': {'width': 1400, 'height': 900}}
PHONE = {
    'viewport': {'width': 390, 'height': 760}, 'device_scale_factor': 3, 'is_mobile': True, 'has_touch': True,
    'user_agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1',
}
# 面板打開時才載入的圖
TOUCH_FILES = ['web-apps/apps/*/mobile/**', 'sdkjs/common/Images/fonts_thumbnail_ea@2x*', 'sdkjs/common/Images/themes_thumbnail@3x.png', 'sdkjs/common/Images/placeholders/*', 'sdkjs/common/Images/content_controls/*']


async def used(playwright, names, device, export=False):
    """依序打開幾份檔案，傳回用到的引擎檔案。"""
    browser = await playwright.chromium.launch(channel='chrome', args=['--no-sandbox'])
    page = await (await browser.new_context(locale='zh-TW', **device)).new_page()
    await page.goto(SITE)
    for name in names:
        done = await page.evaluate('''async ([name, pdf, all]) => {
          const data = name.endsWith('.pdf') ? new TextEncoder().encode(pdf) : new Uint8Array(await (await fetch('templates/' + name)).arrayBuffer());
          if (wenfangDebug.doc) wenfangDebug.doc.dirty = false; // 不要停下來問要不要存
          await wenfangDebug.open({ name, data, fresh: true });
          const { editor } = wenfangDebug.doc ?? {};
          if (all) for (const type of [name.split('.').pop(), ...(editor.touch ? ['pdf'] : [])]) await editor.export(type, true);
          return Boolean(editor);
        }''', [name, PDF.decode(), export])
        assert done, name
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
        lists = {kind: await used(p, names, DESKTOP) for kind, names in BLANK.items()}
        lists['pdf'] = await used(p, ['a.pdf'], DESKTOP)
        lists |= {f'touch-{kind}': await used(p, names, PHONE) for kind, names in BLANK.items()}
        lists['more'] = await used(p, TEMPLATES, DESKTOP, export=True)
        lists['touch-more'] = await used(p, TEMPLATES, PHONE, export=True)
    for pattern in TOUCH_FILES:
        found = [os.path.relpath(path, ENGINE) for path in glob.glob(ENGINE + pattern, recursive=True) if os.path.isfile(path)]
        assert found, pattern
        lists['touch-more'] |= {path for path in found if not path.endswith('.txt') and (('/locale/' not in path) or path.endswith(('/zh-tw.json', '/en.json')))}

    def row(path):
        data = open(ENGINE + path, 'rb').read()
        return [path, len(data) if path.endswith(('.gz', '.png', '.woff2')) else len(gzip.compress(data, 6)), len(data)]

    rows = {path: row(path) for path in set.union(*lists.values())}
    json.dump({kind: [rows[path] for path in sorted(paths)] for kind, paths in lists.items()}, open(out, 'w'), separators=(',', ':'))
    for kind, paths in lists.items():
        print(f'{kind}：{len(paths)} 個檔案，{sum(rows[path][1] for path in paths) / 1048576:.1f} MB')
    for name, kinds in {'電腦全部': ['word', 'cell', 'slide', 'pdf', 'more'], '手機全部': ['touch-word', 'touch-cell', 'touch-slide', 'pdf', 'touch-more']}.items():
        print(f'{name}：{sum(rows[path][1] for path in set.union(*(lists[kind] for kind in kinds))) / 1048576:.1f} MB')

asyncio.run(main())
