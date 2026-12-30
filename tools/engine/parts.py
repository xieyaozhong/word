#!/usr/bin/env python3
"""把大的中文字型拆成好幾份，文件用到哪些字才下載哪幾份。

  parts.py <字型目錄> <AllFonts.js>

一套中文字型有三萬字，壓縮後 6～15 MB，一般文件只用到幾百個字。字型本身不動：字的編號、
字寬、行高都一樣，所以排版不會變；只是把漢字的筆畫挖掉（換成空白的字），另外放成幾份：

  fonts/087      標點、符號、英文、編輯器自己要用的三百多個字，其他漢字是空白的
  fonts/087-1    常用的漢字
  fonts/087-2…   其他漢字
  （-1、-2… 的內容：[段數][每段的位置、長度][筆畫]，照位置填回去就是原本的字型）

AllFonts.js 裡加一張表，寫著哪個字在哪一份。文件用到時由編輯器去抓、填回去（tools/engine/editor.js）；
產生 PDF 時由轉換器填回去（app/convert.worker.js）。
"""
import io, json, os, re, struct, sys
from fontTools.misc import psCharStrings
from fontTools.ttLib import TTFont

HERE = os.path.dirname(os.path.abspath(__file__))
XOR = bytes([0xA0, 0x66, 0xD6, 0x20, 0x14, 0x96, 0x47, 0xFA, 0x95, 0x69, 0xB8, 0x50, 0xB0, 0x41, 0x49, 0x48])
FIRST = 0x2000   # 表從這個字開始；前面的（英文、數字）一定在第 0 份
LAST = 0xFFFF


def xor_head(data):
    return bytes(b ^ XOR[i & 15] for i, b in enumerate(data[:32])) + data[32:]


def han(c):
    return 0x3400 <= c <= 0x9FFF


def groups():
    """每一份收哪些字；第 0 份是字型檔本身。"""
    usage = {}
    for line in open(f'{HERE}/zh-usage.txt', encoding='utf-8'):
        if not line.startswith('#'):
            name, chars = line.rstrip('\n').split(' ', 1)
            usage[name] = [ord(c) for c in chars]
    big5 = {ord(bytes([a, b]).decode('big5', 'ignore') or '\0') for a in range(0xA4, 0xC7) for b in (*range(0x40, 0x7F), *range(0xA1, 0xFF))}
    marks = {ord(bytes([a, b]).decode('big5', 'ignore') or '\0') for a in (0xA1, 0xA2, 0xA3) for b in (*range(0x40, 0x7F), *range(0xA1, 0xFF))}
    marks |= set(range(0x2000, 0x2070)) | set(range(0x2460, 0x2474)) | set(range(0x2776, 0x2780)) | set(range(0x3000, 0x3130)) | set(range(0x3220, 0x322A)) | set(range(0xFE30, 0xFFF0))
    marks |= {ord(c) for c in '℃℉№℡™Ω←↑→↓↔↕⇒⇔∀∂∈∏∑√∞∠∩∪∫∮∴∵≈≠≡≤≥⊕⊙⊥■□▲△▼▽◆◇○◎●◉★☆☑☐☒✓✔✕✖✗✘❖➔➜➤㊣㎎㎏㎜㎝㎞㎡㏄㏎㏑㏒㏕'}
    taken, out = set(), []

    def add(chars):
        new = [c for c in dict.fromkeys(chars) if c not in taken]
        taken.update(new)
        out.append(new)

    def split(chars, count):
        new = sorted(c for c in set(chars) if c not in taken)
        for i in range(count):
            add(new[len(new) * i // count:len(new) * (i + 1) // count])

    add([*(c for c in marks if c >= FIRST and not han(c)), *usage['編輯器']])
    add(usage['繁體常用'])
    add([*(c for c in big5 if han(c)), *usage['人名地名']])
    add(usage['簡體常用'])
    split(usage['繁體其他'], 3)
    split(usage['簡體其他'], 2)
    split(range(0x4E00, 0xA000), 3)
    split(range(0x3400, 0x4DC0), 2)
    add([c for c in range(FIRST, LAST + 1) if not 0xAC00 <= c < 0xF900])
    return out


# ------------------------------------------------------------------ 字型檔的內部

def tables(data):
    count = struct.unpack_from('>H', data, 4)[0]
    return {data[12 + i * 16:16 + i * 16].decode(): struct.unpack_from('>II', data, 20 + i * 16) for i in range(count)}


def index(data, at):
    """CFF 的 INDEX：每一項的起點（最後多一個終點），和 INDEX 結束的位置。"""
    count = struct.unpack_from('>H', data, at)[0]
    if not count:
        return [at + 2], at + 2
    size = data[at + 2]
    base = at + 2 + (count + 1) * size
    offsets = [int.from_bytes(data[at + 3 + i * size:at + 3 + (i + 1) * size], 'big') + base for i in range(count + 1)]
    return offsets, offsets[-1]


def dictionary(data):
    out, stack, i = {}, [], 0
    while i < len(data):
        c = data[i]
        if c <= 21:
            if c == 12:
                i += 1
                c = 1200 + data[i]
            out[c], stack = stack, []
            i += 1
        elif c == 28:
            stack.append(struct.unpack_from('>h', data, i + 1)[0]); i += 3
        elif c == 29:
            stack.append(struct.unpack_from('>i', data, i + 1)[0]); i += 5
        elif c == 30:
            i += 1
            while data[i] & 15 != 15:
                i += 1
            i += 1
            stack.append(0)
        elif c <= 246:
            stack.append(c - 139); i += 1
        elif c <= 250:
            stack.append((c - 247) * 256 + data[i + 1] + 108); i += 2
        else:
            stack.append(-(c - 251) * 256 - data[i + 1] - 108); i += 2
    return out


class Marking(psCharStrings.SimpleT2Decompiler):
    """執行一個字的筆畫程式，記下它用到哪些共用的片段。"""

    def __init__(self, local, shared, private):
        super().__init__(local, shared, private)
        self.used = set()

    def op_callsubr(self, i):
        self.used.add(('l', self.operandStack[-1] + self.localBias))
        super().op_callsubr(i)

    def op_callgsubr(self, i):
        self.used.add(('g', self.operandStack[-1] + self.globalBias))
        super().op_callgsubr(i)


def outlines(data, font):
    """傳回 (每個字的位元組範圍（含它用到的片段）, 空白字的內容)。"""
    at = tables(data)
    if 'CFF ' not in at:
        order, glyf = font.getReverseGlyphMap(), font['glyf']
        base, loca = at['glyf'][0], font['loca']
        own = [(base + loca[i], base + loca[i + 1]) for i in range(len(font.getGlyphOrder()))]
        ranges = []
        for name in font.getGlyphOrder():
            parts, todo = set(), [name]
            while todo:
                one = todo.pop()
                if order[one] not in parts:
                    parts.add(order[one])
                    todo += glyf[one].getComponentNames(glyf) if glyf[one].isComposite() else []
            ranges.append({own[i] for i in parts})
        return own, ranges, 0

    start = at['CFF '][0]
    _, pos = index(data, start + data[start + 2])
    tops, pos = index(data, pos)
    top = dictionary(data[tops[0]:tops[1]])
    _, pos = index(data, pos)
    shared, _ = index(data, pos)
    glyphs, _ = index(data, start + top[17][0])
    own = list(zip(glyphs, glyphs[1:]))
    fonts, _ = index(data, start + top[1236][0])
    local = []
    for a, b in zip(fonts, fonts[1:]):
        size, offset = dictionary(data[a:b])[18]
        private = dictionary(data[start + offset:start + offset + size])
        local.append(index(data, start + offset + private[19][0])[0] if 19 in private else [])
    cff = font['CFF '].cff
    first = cff.topDictIndex[0]
    strings, select = first.CharStrings, first.FDSelect
    ranges = []
    for i, name in enumerate(font.getGlyphOrder()):
        code, fd = strings[name], select[i]
        private = first.FDArray[fd].Private
        run = Marking(getattr(private, 'Subrs', []), cff.GlobalSubrs, private)
        run.execute(code)
        ranges.append({own[i]} | {(shared[n], shared[n + 1]) if kind == 'g' else (local[fd][n], local[fd][n + 1]) for kind, n in run.used})
    # 片段本身也要能挖掉：全部的片段都列出來
    pieces = list(zip(shared, shared[1:])) + [r for one in local for r in zip(one, one[1:])]
    return own + pieces, ranges, 0x0E   # endchar：沒有筆畫的字


def merge(ranges):
    out = []
    for a, b in sorted(ranges):
        if out and a <= out[-1][1]:
            out[-1][1] = max(out[-1][1], b)
        else:
            out.append([a, b])
    return out


def split(data, chars):
    font = TTFont(io.BytesIO(data), lazy=False)
    everything, ranges, blank = outlines(data, font)
    gid, cmap = font.getReverseGlyphMap(), font.getBestCmap()
    coded = {gid[name] for name in cmap.values()}
    level = {c: i for i, group in enumerate(chars) for c in group}
    keep = {i for i in range(len(ranges)) if i not in coded} | {gid[name] for c, name in cmap.items() if not level.get(c)}
    kept = set().union(*(ranges[i] for i in keep))
    base = bytearray(data)
    for a, b in everything:
        if (a, b) not in kept and b > a:
            base[a:b] = bytes([blank]) * (b - a)
    parts = []
    for group in chars[1:]:
        need = merge(set().union(*(ranges[gid[cmap[c]]] for c in group if c in cmap)) - kept)
        need = [(a, b) for a, b in need if b > a]
        parts.append(struct.pack(f'<I{len(need) * 2}I', len(need), *(n for a, b in need for n in (a, b - a))) + b''.join(data[a:b] for a, b in need) if need else None)
    # 驗算：全部填回去要和原本一模一樣
    whole = bytearray(base)
    for part in filter(None, parts):
        fill(whole, part)
    used = set().union(*ranges)
    for a, b in everything:
        if (a, b) not in used:   # 沒有字用到的片段
            whole[a:b] = data[a:b]
    assert whole == data
    return bytes(base), parts


def fill(font, part):
    count = struct.unpack_from('<I', part)[0]
    at = 4 + count * 8
    for i in range(count):
        offset, size = struct.unpack_from('<II', part, 4 + i * 8)
        font[offset:offset + size] = part[at:at + size]
        at += size


def main():
    folder, table = sys.argv[1:3]
    chars = groups()
    files = {}
    for name in sorted(os.listdir(folder)):
        path = f'{folder}/{name}'
        data = xor_head(open(path, 'rb').read())
        if len(data) < 5_000_000:
            continue
        font = TTFont(io.BytesIO(data), lazy=True)
        cmap = font.getBestCmap()
        if sum(ord(c) in cmap for c in '繁體中文注音') < 6:
            continue
        base, parts = split(data, chars)
        open(path, 'wb').write(xor_head(base))
        for i, part in enumerate(parts, 1):
            if part:
                open(f'{path}-{i}', 'wb').write(part)
        files[name] = [i for i, part in enumerate(parts, 1) if part]
        import zlib
        sizes = [len(zlib.compress(p, 9)) / 1e6 if p else 0 for p in (base, *parts)]
        print(f"{font['name'].getDebugName(4)}：{sizes[0]:.2f} MB，常用字 {sizes[1]:.2f} MB，其他 {' '.join(f'{s:.2f}' for s in sizes[2:])} MB")
    # 哪個字在哪一份：連續相同的合成一段，寫成「長度、份數」
    level = {c: i for i, group in enumerate(chars) for c in group}
    runs = []
    for c in range(FIRST, LAST + 1):
        i = level.get(c, 0)
        if runs and runs[-1][1] == i:
            runs[-1][0] += 1
        else:
            runs.append([1, i])
    text = ''.join(f"{'' if n == 1 else n}{chr(97 + i)}" for n, i in runs)
    with open(table, 'a', encoding='utf-8') as out:
        out.write(f'\nwindow["__fonts_parts"] = {json.dumps({"first": FIRST, "chars": text, "files": files}, separators=(",", ":"))};\n')
    print(f'{len(chars) - 1} 份：', [len(g) for g in chars], f'表 {len(text) / 1024:.0f} KB')


if __name__ == '__main__':
    main()
