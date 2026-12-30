#!/usr/bin/env python3
"""把第一次開檔要下載的大檔案再用 Brotli 壓一份（.br），給 Safari 和 Firefox 用，比 .gz 小兩成多。

  tools/engine/brotli.py        在 warm.py 之後跑；需要 python 的 brotli 套件

GitHub Pages 只會用 gzip 送檔案，所以是先壓好、由 sw.js 解開。Chrome 的網頁還解不開 Brotli，照舊用 .gz。
warm.json 每一列加上第四個數字（.br 的大小），packed.js 加上有 .br 的檔案清單。裝成 app 之後才下載的那些（more）不壓，免得網站太大。
"""
import concurrent.futures, glob, gzip, hashlib, json, os, re, sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path = [path for path in sys.path if os.path.abspath(path or '.') != HERE]  # 這個檔案也叫 brotli
import brotli

ENGINE = glob.glob(f'{HERE}/../../engine/*/')[0]
CACHE = os.path.expanduser('~/.cache/wenfang/brotli')
SMALLEST = 20_000


def squeeze(path):
    data = open(ENGINE + path, 'rb').read()
    if path.endswith('.gz'):
        data = gzip.decompress(data)
    saved = f'{CACHE}/{hashlib.sha256(data).hexdigest()}'
    if not os.path.exists(saved):
        out = brotli.compress(data, quality=11, lgwin=24)
        assert brotli.decompress(out) == data
        with open(f'{saved}.part', 'wb') as file:
            file.write(out)
        os.rename(f'{saved}.part', saved)
    return path, open(saved, 'rb').read()


def main():
    os.makedirs(CACHE, exist_ok=True)
    for path in glob.glob(f'{ENGINE}/**/*.br', recursive=True):
        os.unlink(path)
    lists = json.load(open(f'{ENGINE}/warm.json'))
    rows = {row[0]: row[:3] for kind, table in lists.items() if not kind.endswith('more') for row in table}
    wanted = [path for path, (_, size, _) in rows.items() if size >= SMALLEST and re.search(r'\.(gz|js|css|json|svg)$', path)]
    small = {}
    with concurrent.futures.ProcessPoolExecutor() as pool:
        for path, data in pool.map(squeeze, sorted(wanted, key=lambda path: -rows[path][1])):
            if len(data) < rows[path][1] * 0.97:
                name = re.sub(r'\.gz$', '', path)
                open(f'{ENGINE}{name}.br', 'wb').write(data)
                small[path] = len(data)
    for table in lists.values():
        table[:] = [row[:3] + ([small[row[0]]] if row[0] in small else []) for row in table]
    json.dump(lists, open(f'{ENGINE}/warm.json', 'w'), separators=(',', ':'))

    packed = open(f'{ENGINE}/packed.js', encoding='utf-8').read().split('self.ENGINE.brotli')[0]
    names = ''.join(f"  '{re.sub(r'.gz$', '', path)}',\n" for path in sorted(small))
    open(f'{ENGINE}/packed.js', 'w', encoding='utf-8').write(f'{packed}self.ENGINE.brotli = new Set([ // 另外有 .br 的（tools/engine/brotli.py）\n{names}]);\n')

    print(f'{len(small)} 個檔案，{sum(small.values()) / 1048576:.1f} MB')
    for kind, table in lists.items():
        if not kind.endswith('more'):
            print(f'{kind}：{sum(row[1] for row in table) / 1048576:.1f} → {sum(row[3] if len(row) > 3 else row[1] for row in table) / 1048576:.1f} MB')


if __name__ == '__main__':
    main()
