#!/usr/bin/env python3
"""畫出 app 的圖示、標準字和檔案圖示。字形取自全字庫正楷體的輪廓。

  tools/icons/make.py <TW-Kai 字型檔> <輸出目錄> [<Mac 圖示目錄>]

需要 fonttools、pillow 和 rsvg-convert。
"""
import io, os, subprocess, sys
from fontTools.ttLib import TTFont
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.pens.boundsPen import BoundsPen

FONT, OUT = sys.argv[1:3]
MAC = sys.argv[3] if len(sys.argv) > 3 else None
font = TTFont(FONT, fontNumber=0) if FONT.endswith('.ttc') else TTFont(FONT)
glyphs, cmap = font.getGlyphSet(), font.getBestCmap()

GREEN, GREEN_DARK, PAPER, INK = '#24564a', '#173b33', '#fdfdfb', '#1e2422'
RULE = '#b8433a'


def glyph(char, box, width_only=False):
    """字的輪廓，放進 box = (x, y, 寬, 高) 的正中央。"""
    shape = glyphs[cmap[ord(char)]]
    bounds = BoundsPen(glyphs)
    shape.draw(bounds)
    x0, y0, x1, y1 = bounds.bounds
    x, y, w, h = box
    scale = min(w / (x1 - x0), h / (y1 - y0))
    dx = x + (w - (x1 - x0) * scale) / 2 - x0 * scale
    dy = y + (h - (y1 - y0) * scale) / 2 + y1 * scale
    pen = SVGPathPen(glyphs, ntos=lambda v: f'{v:.1f}'.rstrip('0').rstrip('.'))
    shape.draw(TransformPen(pen, (scale, 0, 0, -scale, dx, dy)))
    return pen.getCommands()


def write(path, text):
    os.makedirs(os.path.dirname(path) or '.', exist_ok=True)
    open(path, 'w', encoding='utf-8').write(text)


def png(svg, size, path):
    os.makedirs(os.path.dirname(path) or '.', exist_ok=True)
    subprocess.run(['rsvg-convert', '-w', str(size), '-h', str(size), '-o', path], input=svg.encode(), check=True)


def sheet(x, y, w, h, char, columns=5):
    """一張紅線直行紙，上面寫一個楷體字。"""
    inset = w * 0.09
    fx, fy, fw, fh = x + inset, y + inset, w - inset * 2, h - inset * 2
    lines = ''.join(f'<path d="M{fx + fw * i / columns:.1f} {fy:.1f}V{fy + fh:.1f}"/>' for i in range(1, columns))
    return (f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{w * .025:.1f}" fill="{PAPER}"/>'
            f'<g fill="none" stroke="{RULE}" stroke-width="{w * .009:.2f}" opacity=".75"><rect x="{fx:.1f}" y="{fy:.1f}" width="{fw:.1f}" height="{fh:.1f}" stroke-width="{w * .02:.2f}"/>{lines}</g>'
            f'<path fill="{INK}" d="{glyph(char, (x + w * .16, y + h * .5 - w * .36, w * .68, w * .72))}"/>')


def app_icon(corner, margin=0):
    """corner：圓角；margin：四周留白（macOS 的圖示要留）。"""
    s = 1024 - margin * 2
    return f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024">
<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2d6858"/><stop offset="1" stop-color="{GREEN_DARK}"/></linearGradient></defs>
<g transform="translate({margin} {margin}) scale({s / 1024:.5f})">
<rect width="1024" height="1024" rx="{corner}" fill="url(#g)"/>
<rect x="222" y="154" width="580" height="740" rx="16" fill="#0c2620" opacity=".38"/>
{sheet(222, 138, 580, 740, '文')}
</g></svg>'''


ICON = app_icon(228)
write(f'{OUT}/icon.svg', ICON)
for size in (192, 512):
    png(ICON, size, f'{OUT}/icon-{size}.png')
png(app_icon(0), 180, f'{OUT}/icon-180.png')  # iOS 會自己切圓角
maskable = app_icon(0).replace('<g transform="translate(0 0) scale(1.00000)">', '<rect width="1024" height="1024" fill="#1f4b40"/><g transform="translate(102 102) scale(.8)">')
png(maskable, 512, f'{OUT}/icon-maskable-512.png')

# 標準字
write(f'{OUT}/wordmark.svg', f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 208 100"><path d="{glyph("文", (2, 4, 96, 92))}{glyph("房", (108, 4, 96, 92))}"/></svg>')

# 檔案圖示：Finder 裡的檔案，和首頁「最近的檔案」沒有縮圖時用
KINDS = {'word': ('文', '#2c5f8a'), 'cell': ('表', '#2f7d5b'), 'slide': ('簡', '#b5532f'), 'pdf': ('頁', '#a23b4a')}


def file_icon(char, color):
    x, y, w, h, fold = 192, 64, 640, 896, 168
    return f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024">
<path d="M{x} {y + 28}a28 28 0 0 1 28-28H{x + w - fold}L{x + w} {y + fold}V{y + h - 28}a28 28 0 0 1-28 28H{x + 28}a28 28 0 0 1-28-28z" fill="{PAPER}" stroke="#c4ccc7" stroke-width="6"/>
<path d="M{x + w - fold} {y}V{y + fold - 24}a24 24 0 0 0 24 24H{x + w}z" fill="#dfe5e1" stroke="#c4ccc7" stroke-width="6" stroke-linejoin="round"/>
<rect x="{x + 70}" y="{y + 300}" width="{w - 140}" height="{w - 140}" rx="22" fill="{color}"/>
<path fill="{PAPER}" d="{glyph(char, (x + 140, y + 370, w - 280, w - 280))}"/></svg>'''


for kind, (char, color) in KINDS.items():
    write(f'{OUT}/file-{kind}.svg', file_icon(char, color))

if MAC:
    from PIL import Image

    def icns(svg, path):
        subprocess.run(['rsvg-convert', '-w', '1024', '-h', '1024', '-o', '/tmp/wenfang-icon.png'], input=svg.encode(), check=True)
        big = Image.open('/tmp/wenfang-icon.png').convert('RGBA')
        big.save(path, format='ICNS', append_images=[big.resize((s, s), Image.LANCZOS) for s in (16, 32, 64, 128, 256, 512)])

    os.makedirs(MAC, exist_ok=True)
    icns(app_icon(228, margin=100), f'{MAC}/icon.icns')
    png(app_icon(228, margin=100), 1024, f'{MAC}/icon.png')
    for kind, (char, color) in KINDS.items():
        icns(file_icon(char, color), f'{MAC}/{kind}.icns')
