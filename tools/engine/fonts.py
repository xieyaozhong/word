#!/usr/bin/env python3
"""組出編輯引擎用的字型表。

引擎自帶的字型沒有明體，楷體和黑體也和台灣常用的文件對不上。這裡加入三套開放
授權的中文字型，並讓文件裡寫的「新細明體、標楷體、微軟正黑體」（以及其他常見的
中文字型名稱）對應到它們；存檔時仍然保留文件原本的字型名稱。

  fonts.py <引擎目錄> <輸出目錄> <來源字型目錄>

輸出：fonts/NNN、AllFonts.js、Images/fonts_thumbnail*.png(.bin)
"""
import base64, json, os, re, shutil, struct, subprocess, sys, tempfile
from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer

ENGINE, OUT, SRC = (os.path.abspath(p) for p in sys.argv[1:4])
CACHE = os.path.expanduser('~/.cache/wenfang/zh-fonts')

# 引擎自帶字型裡要留下的（其餘是古文字、重複字重，或被下面的中文字型取代）
KEEP = [
    r'^ASC\.ttf$', r'^asana/', r'^caladea/', r'^crosextra/', r'^liberation/', r'^openoffice/', r'^opensans/',
    r'^dejavu/DejaVu(Sans|SansMono|Serif)(-(Bold|Oblique|BoldOblique|Italic|BoldItalic))?\.ttf$', r'^dejavu/DejaVuMathTeXGyre',
    r'^freefont/Free(Serif|Sans)', r'^ancient-scripts/Symbola', r'^noto/NotoEmoji', r'^noto/NotoNaskhArabic-hinted/NotoNaskhArabic-',
    r'^noto/NotoSerifSinhala', r'^noto/NotoSansTamil', r'^lohit-(bengali|devanagari|gujarati|kannada|malayalam|punjabi|telugu)/', r'^ttf-khmeros-core/KhmerOS\.ttf', r'^padauk/Padauk(-bold)?\.ttf$',
    r'^takao-gothic/Takao(P)?Gothic\.ttf$', r'^nanum/Nanum(Gothic|GothicBold|Myeongjo)\.ttf$',
    r'^ubuntu-font-family/Ubuntu(Mono)?-(R|B|RI|BI)\.ttf$',
]

def rng(*pairs):
    return {c for a, b in pairs for c in range(a, b + 1)}

# 收錄的字：Unicode 基本漢字全部（含罕用姓名用字）、注音、假名、標點與常用符號
CHARS = rng((0x20, 0x7e), (0xa0, 0x17f), (0x2c7, 0x2d9), (0x370, 0x3ff), (0x400, 0x45f), (0x2000, 0x206f), (0x20a0, 0x20bf),
            (0x2100, 0x214f), (0x2150, 0x23ff), (0x2460, 0x27bf), (0x2e80, 0x2fdf), (0x3000, 0x33ff), (0x3400, 0x4dbf),
            (0x4e00, 0x9fff), (0xf900, 0xfaff), (0xfe30, 0xfe6f), (0xff00, 0xffef))
CHARS_KAI = CHARS - rng((0x3400, 0x4dbf))   # 楷體的筆畫資料大，只收基本漢字

# 名稱：介面上顯示的中文名、寫進文件的英文名，以及其他對應到同一套字型的名稱
SERIF = ['新細明體', '細明體', 'MingLiU', '細明體_HKSCS', '新細明體-ExtB', '細明體-ExtB', 'SimSun', '宋体', 'NSimSun', '新宋体', 'STSong', '华文宋体',
         'Songti TC', '宋體-繁', 'Songti SC', '宋体-简', 'LiSong Pro', '儷宋 Pro', 'Apple LiSung', '蘋果儷細宋',
         'Noto Serif TC', 'Noto Serif CJK TC', 'Source Han Serif TC', '思源宋體', '思源宋體 TW', 'TW-Sung', '全字庫正宋體',
         'MS Mincho', 'ＭＳ 明朝', 'MS PMincho', 'ＭＳ Ｐ明朝', 'Yu Mincho', '游明朝', 'FangSong', '仿宋', 'STFangsong', '华文仿宋']
SANS = ['微軟正黑體', '微軟正黑體 Light', '微軟正黑體 UI', 'Microsoft YaHei', '微软雅黑', '微软雅黑 UI', 'SimHei', '黑体', 'DengXian', '等线', '等线 Light',
        'PingFang TC', '蘋方-繁', '蘋方-港', 'PingFang HK', 'PingFang SC', '苹方-简', 'Heiti TC', '黑體-繁', 'Heiti SC', '黑体-简', 'STHeiti', '华文黑体', 'STXihei', '华文细黑',
        'LiHei Pro', '儷黑 Pro', 'Apple LiGothic', '蘋果儷中黑', 'Hiragino Sans GB', '冬青黑体简体中文',
        'Noto Sans TC', 'Noto Sans CJK TC', 'Source Han Sans TC', '思源黑體', '思源黑體 TW', '華康中黑體', '華康儷中黑']
KAI = ['標楷體', '標楷體-繁', 'BiauKai', 'BiauKaiTC', 'KaiTi', '楷体', '楷体_GB2312', 'KaiTi_GB2312', 'STKaiti', '华文楷体', 'Kaiti TC', '楷體-繁', 'Kaiti SC', '楷体-简',
       'TW-Kai', '全字庫正楷體', 'AR PL UKai TW', '文鼎ＰＬ中楷', '教育部標準楷書', '華康楷書體W5', '華康標楷體']

# 行高：抄原字型的數字（以 1 em 為單位），換行、分頁才會和 Word 接近
FAMILIES = [
    dict(key='Microsoft JhengHei', names=SANS, own='Noto Sans TC', metrics=(1.0698, 0.2598), chars=CHARS, panose=(2, 11, 6, 4, 3, 5, 4, 4, 2, 4),
         files={'Regular': 'NotoSansCJK-Regular.ttc', 'Bold': 'NotoSansCJK-Bold.ttc'}, face=3),
    dict(key='PMingLiU', names=SERIF, own='Noto Serif TC', metrics=(0.8008, 0.1992), chars=CHARS, panose=(2, 2, 5, 0, 0, 0, 0, 0, 0, 0),
         files={'Regular': 'NotoSerifCJK-Regular.ttc', 'Bold': 'NotoSerifCJK-Bold.ttc'}, face=3),
    dict(key='DFKai-SB', names=KAI, own='TW-Kai', metrics=(820 / 1024, 204 / 1024), chars=CHARS_KAI, panose=(3, 0, 5, 9, 0, 0, 0, 0, 0, 0),
         files={'Regular': 'TW-Kai-98_1.ttf'}, face=None),
]
# 西文：引擎自帶、字寬和微軟字型完全相同的開放字型。字型選單直接列出文件裡會用到的名稱。
WESTERN = {
    'Arial': ('^liberation/LiberationSans-', ['Liberation Sans', 'Helvetica', 'Helvetica Neue']),
    'Arial Narrow': ('^liberation/LiberationSansNarrow-', ['Liberation Sans Narrow', 'Helvetica Narrow']),
    'Times New Roman': ('^liberation/LiberationSerif-', ['Liberation Serif', 'Times']),
    'Courier New': ('^liberation/LiberationMono-', ['Liberation Mono', 'Courier']),
    'Calibri': ('^crosextra/Carlito-', ['Carlito', 'Aptos', 'Aptos Display', 'Aptos Narrow']),
    'Cambria': ('^caladea/', ['Caladea']),
    'Georgia': ('^gelasio/', ['Gelasio']),
}
XOR = bytes([0xA0, 0x66, 0xD6, 0x20, 0x14, 0x96, 0x47, 0xFA, 0x95, 0x69, 0xB8, 0x50, 0xB0, 0x41, 0x49, 0x48])
LANGS = [0x0404] + [n for n in range(0x0405, 0x0470) if n != 0x0409] + [0x0804] + list(range(0x0805, 0x0820))


def find(name):
    for root, _, files in os.walk(SRC):
        if name in files:
            return os.path.join(root, name)
    sys.exit(f'找不到來源字型 {name}（在 {SRC}）')


def make(family, style):
    path = find(family['files'][style])
    font = TTFont(path, fontNumber=family['face']) if family['face'] is not None else TTFont(path)
    for tag in ('FFTM', 'DSIG'):
        if tag in font:
            del font[tag]
    opt = subset.Options()
    opt.layout_features = ['vert', 'vrt2', 'kern', 'ccmp', 'mark', 'mkmk']
    opt.hinting = False
    opt.notdef_outline = True
    opt.glyph_names = False
    opt.name_IDs = ['*']
    opt.name_languages = ['*']
    opt.name_legacy = True
    sub = subset.Subsetter(opt)
    sub.populate(unicodes=family['chars'])
    sub.subset(font)

    upm = font['head'].unitsPerEm
    up, down = (round(m * upm) for m in family['metrics'])
    font['hhea'].ascent, font['hhea'].descent, font['hhea'].lineGap = up, -down, 0
    os2 = font['OS/2']
    os2.usWinAscent, os2.usWinDescent = up, down
    os2.sTypoAscender, os2.sTypoDescender, os2.sTypoLineGap = up, -down, 0
    os2.fsSelection &= ~(1 << 7)
    os2.ulCodePageRange1 = (1 << 0) | (1 << 20) | (1 << 18)   # 拉丁、繁體中文、簡體中文
    os2.ulCodePageRange2 = 0
    for field, value in zip(('bFamilyType', 'bSerifStyle', 'bWeight', 'bProportion', 'bContrast', 'bStrokeVariation', 'bArmStyle', 'bLetterForm', 'bMidline', 'bXHeight'), family['panose']):
        setattr(os2.panose, field, value + (2 if style == 'Bold' and field == 'bWeight' else 0))
    return font


def set_names(font, main, style, extra, notice):
    """main：主要名稱；extra：其他語言的名稱（只用在產生字型表的暫時檔）。"""
    table = font['name']
    keep = {nid: table.getDebugName(nid) for nid in (0, 5, 7, 8, 9, 11, 13, 14)}
    table.names = []
    full = main if style == 'Regular' else f'{main} {style}'
    values = {1: main, 2: style, 3: f'{full};wenfang', 4: full, 6: re.sub(r'[^A-Za-z0-9-]', '', main) + '-' + style, 10: notice, **{k: v for k, v in keep.items() if v}}
    for nid, value in values.items():
        table.setName(value, nid, 3, 1, 0x0409)
    for lang, name in zip(LANGS, extra):
        table.setName(name, 1, 3, 1, lang)
        table.setName(style, 2, 3, 1, lang)
    assert len(extra) <= len(LANGS)


def add_names(web, native):
    """allfontsgen 每個字型只記得住一個別名，而且記的是暫時檔的路徑。這裡補上全部別名、改記檔案編號。

    編輯器用這張表找字型；匯出 PDF 時，轉換器也讀同一張表（app/convert.worker.js）。
    """
    text = open(web, encoding='utf-8-sig').read()
    files = lambda source: json.loads(re.search(r'window\["__fonts_files"\]\s*=\s*(\[[\s\S]*?\]);', source).group(1))
    ids = dict(zip(files(open(native, encoding='utf-8-sig').read()), files(text)))
    extra = {f['key']: f['names'] for f in FAMILIES} | {k: names for k, (_, names) in WESTERN.items()}
    match = re.search(r'(window\["g_fonts_selection_bin"\]\s*=\s*")([^"]*)"', text)
    data = base64.b64decode(match.group(2))
    count, at = struct.unpack_from('<i', data)[0], 4
    out = [data[:4]]

    def read(pos):
        size = struct.unpack_from('<i', data, pos)[0]
        return data[pos + 4:pos + 4 + size].decode(), pos + 4 + size

    pack = lambda value: struct.pack('<i', len(value.encode())) + value.encode()
    for _ in range(count):
        size = struct.unpack_from('<i', data, at)[0]
        name, pos = read(at + 4)
        total, pos = struct.unpack_from('<i', data, pos)[0], pos + 4
        names = []
        for _ in range(total):
            other, pos = read(pos)
            names.append(other)
        path, pos = read(pos)
        names += [n for n in extra.get(name, []) if n not in names and n != name]
        body = pack(name) + struct.pack('<i', len(names)) + b''.join(map(pack, names)) + pack(ids[path]) + data[pos:at + size]
        out.append(struct.pack('<i', len(body) + 4) + body)
        at += size
    assert at == len(data), (at, len(data))
    text = text[:match.start(2)] + base64.b64encode(b''.join(out)).decode() + text[match.end(2):]
    open(web, 'w', encoding='utf-8').write(text)


def xor_head(data):
    head = bytes(b ^ XOR[i & 15] for i, b in enumerate(data[:32]))
    return head + data[32:]


def western(pool):
    """把西文字型的暫時檔改成微軟的名稱；回傳「暫時檔 → 原檔」的對照。"""
    # Gelasio 是可變字型，先切成四個字重
    folder = os.path.join(pool, 'gelasio')
    os.makedirs(folder)
    for name, tag in (('Gelasio[wght].ttf', ''), ('Gelasio-Italic[wght].ttf', 'Italic')):
        for weight, bold in ((400, ''), (700, 'Bold')):
            font = instancer.instantiateVariableFont(TTFont(find(name)), {'wght': weight}, updateFontNames=False)
            style = (bold + tag) or 'Regular'
            font['OS/2'].usWeightClass = weight
            font['OS/2'].fsSelection = (font['OS/2'].fsSelection & ~0x61) | (0x20 if bold else 0) | (0x01 if tag else 0) | (0 if bold or tag else 0x40)
            font['head'].macStyle = (1 if bold else 0) | (2 if tag else 0)
            for nid, value in ((1, 'Gelasio'), (2, {'BoldItalic': 'Bold Italic'}.get(style, style)), (4, f'Gelasio {style}'), (6, f'Gelasio-{style}')):
                font['name'].setName(value, nid, 3, 1, 0x409)
            font.save(os.path.join(folder, f'Gelasio-{style}.ttf'))
    swap = {}
    for key, (pattern, others) in WESTERN.items():
        files = [os.path.join(r, f) for r, _, fs in os.walk(pool) for f in fs if re.search(pattern, os.path.relpath(os.path.join(r, f), pool)) and re.search(r'\.(ttf|otf)$', f, re.I)]
        assert len(files) == 4, (key, files)
        for path in files:
            original = open(path, 'rb').read()
            font = TTFont(path)
            mac = font['head'].macStyle
            style = {0: 'Regular', 1: 'Bold', 2: 'Italic', 3: 'Bold Italic'}[mac & 3]
            set_names(font, key, style, others, '')
            font.save(path)
            swap[open(path, 'rb').read()] = original
    return swap


def main():
    work = tempfile.mkdtemp(prefix='fonts-')
    pool = os.path.join(work, 'in')
    core = os.path.join(ENGINE, 'core-fonts')
    total = 0
    for root, _, files in os.walk(core):
        for name in files:
            rel = os.path.relpath(os.path.join(root, name), core)
            if re.search(r'\.(ttf|ttc|otf)$', name, re.I) and any(re.search(k, rel) for k in KEEP):
                os.makedirs(os.path.dirname(os.path.join(pool, rel)), exist_ok=True)
                shutil.copy(os.path.join(root, name), os.path.join(pool, rel))
                total += 1
    print(f'引擎自帶字型：留下 {total} 個')

    genuine = western(pool)
    os.makedirs(os.path.join(pool, 'zh'), exist_ok=True)
    for family in FAMILIES:
        for style in family['files']:
            cached = os.path.join(CACHE, f"{family['own']}-{style}.font")   # 切字很慢，留著下次用
            if not os.path.exists(cached):
                os.makedirs(CACHE, exist_ok=True)
                make(family, style).save(cached)
            font = TTFont(cached)
            font['OS/2'].fsType = 0   # 授權允許嵌入 PDF
            ext = 'otf' if 'CFF ' in font else 'ttf'
            stem = f"{family['own'].replace(' ', '')}-{style}.{ext}"
            notice = f"Subset of {family['own']} with adjusted vertical metrics, made for this app on 2026-12-29."
            # 產生字型表時用的暫時檔：帶著要對應的名稱
            set_names(font, family['key'], style, family['names'], notice)
            alias = os.path.join(pool, 'zh', stem)
            font.save(alias)
            # 真正放上去的檔：用字型自己的名字
            set_names(font, family['own'], style, [], notice)
            real = os.path.join(work, stem)
            font.save(real)
            genuine[open(alias, 'rb').read()] = open(real, 'rb').read()
            print(f"{family['names'][0]} {style}: {os.path.getsize(real) / 1048576:.1f} MB，{font['maxp'].numGlyphs} 字")

    for sub in ('fonts', 'Images'):
        shutil.rmtree(os.path.join(OUT, sub), ignore_errors=True)
        os.makedirs(os.path.join(OUT, sub))
    env = dict(os.environ, LD_LIBRARY_PATH=os.path.join(ENGINE, 'server/FileConverter/bin'))
    subprocess.run([os.path.join(ENGINE, 'server/tools/allfontsgen'), f'--input={pool}', f'--allfonts-web={OUT}/AllFonts.js', f'--allfonts={work}/AllFonts.js',
                    f'--images={OUT}/Images', f'--selection={work}/font_selection.bin', f'--output-web={OUT}/fonts', '--use-system=false', '--use-system-user-fonts=false'],
                   env=env, check=True)

    add_names(f'{OUT}/AllFonts.js', f'{work}/AllFonts.js')

    # 引擎把每個檔的前 32 個位元組加了密；把暫時檔換回真正的檔
    swapped = 0
    lookup = {xor_head(k): xor_head(v) for k, v in genuine.items()}
    for name in os.listdir(f'{OUT}/fonts'):
        path = f'{OUT}/fonts/{name}'
        data = open(path, 'rb').read()
        if data in lookup:
            open(path, 'wb').write(lookup[data])
            swapped += 1
    assert swapped == len(genuine), (swapped, len(genuine))
    size = sum(os.path.getsize(f'{OUT}/fonts/{n}') for n in os.listdir(f'{OUT}/fonts'))
    print(f'共 {len(os.listdir(OUT + "/fonts"))} 個字型檔，{size / 1048576:.0f} MB')
    shutil.rmtree(work)


main()
