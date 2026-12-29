#!/usr/bin/env python3
"""做出空白檔案和範本。

  tools/templates/make.py <輸出目錄>

需要 python-docx、openpyxl、python-pptx。縮圖由 tools/templates/shots.py 產生。
"""
import copy, os, sys
from docx import Document
from docx.enum.section import WD_ORIENT
from docx.enum.table import WD_TABLE_ALIGNMENT, WD_CELL_VERTICAL_ALIGNMENT as VA
from docx.enum.text import WD_ALIGN_PARAGRAPH as AL
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Cm, Pt, RGBColor

OUT = sys.argv[1]
os.makedirs(OUT, exist_ok=True)
INK, GREEN, GREY, LINE = '1E2422', '24564A', '5C6863', 'BFC9C4'
KAI, MING, HEI = '標楷體', '新細明體', '微軟正黑體'


# ================================================================== Word

def set_fonts(rpr, latin, east):
    fonts = rpr.find(qn('w:rFonts'))
    if fonts is None:
        fonts = OxmlElement('w:rFonts')
        rpr.insert(0, fonts)
    for key in list(fonts.attrib):
        del fonts.attrib[key]
    for key, value in (('ascii', latin), ('hAnsi', latin), ('eastAsia', east), ('cs', latin)):
        fonts.set(qn(f'w:{key}'), value)


def new_doc(latin='Calibri', east=MING, size=12, margins=(2.54, 3.17)):
    """空白文件：A4、台灣 Word 的預設字型。樣式的字型都明確寫出來，換電腦開也一樣。"""
    doc = Document()
    section = doc.sections[0]
    section.page_width, section.page_height = Cm(21), Cm(29.7)
    section.top_margin = section.bottom_margin = Cm(margins[0])
    section.left_margin = section.right_margin = Cm(margins[1])
    section.header_distance, section.footer_distance = Cm(1.5), Cm(1.75)
    grid = section._sectPr.find(qn('w:docGrid'))
    if grid is None:
        grid = OxmlElement('w:docGrid')
        section._sectPr.append(grid)
    grid.set(qn('w:type'), 'lines')
    grid.set(qn('w:linePitch'), '360')

    styles = doc.styles.element
    defaults = styles.find(qn('w:docDefaults'))
    rpr = defaults.find(qn('w:rPrDefault')).find(qn('w:rPr'))
    set_fonts(rpr, latin, east)
    for tag in ('w:sz', 'w:szCs'):
        rpr.find(qn(tag)).set(qn('w:val'), str(int(size * 2)))
    lang = rpr.find(qn('w:lang'))
    lang.set(qn('w:val'), 'en-US')
    lang.set(qn('w:eastAsia'), 'zh-TW')
    spacing = defaults.find(qn('w:pPrDefault')).find(qn('w:pPr')).find(qn('w:spacing'))
    for key in list(spacing.attrib):
        del spacing.attrib[key]
    spacing.set(qn('w:after'), '0')
    spacing.set(qn('w:line'), '240')
    spacing.set(qn('w:lineRule'), 'auto')

    sizes = {'Title': 24, 'Subtitle': 14, 'Heading 1': 20, 'Heading 2': 16, 'Heading 3': 14, 'Heading 4': 12, 'Heading 5': 12, 'Heading 6': 12}
    for style in doc.styles:
        rpr = style.element.find(qn('w:rPr'))
        if rpr is not None and rpr.find(qn('w:rFonts')) is not None:
            set_fonts(rpr, latin, HEI if style.name in sizes else east)
        if style.name in sizes:
            style.font.size = Pt(sizes[style.name])
            style.font.color.rgb = RGBColor.from_string(INK if style.name in ('Title', 'Heading 1', 'Heading 2', 'Heading 3') else GREY)
            style.font.italic = False
            style.paragraph_format.space_before = Pt(0 if style.name in ('Title', 'Subtitle') else 14)
            style.paragraph_format.space_after = Pt(6)
            style.paragraph_format.keep_with_next = True
    title = doc.styles['Title'].element.find(qn('w:pPr'))
    border = title.find(qn('w:pBdr'))
    if border is not None:
        title.remove(border)
    doc.styles['Title'].font.bold = True
    props = doc.core_properties
    props.author = props.last_modified_by = props.title = props.comments = props.keywords = ''
    return doc


def text(paragraph, value, font=None, latin=None, size=None, bold=None, color=None):
    run = paragraph.add_run(value)
    if font:
        set_fonts(run._element.get_or_add_rPr(), latin or 'Calibri', font)
    if size:
        run.font.size = Pt(size)
    if bold is not None:
        run.bold = bold
    if color:
        run.font.color.rgb = RGBColor.from_string(color)
    return run


def para(holder, value='', align=None, before=0, after=0, line=None, indent=None, hanging=None, **kw):
    p = holder.add_paragraph()
    style(p, align, before, after, line, indent, hanging)
    if value:
        text(p, value, **kw)
    return p


def style(p, align=None, before=0, after=0, line=None, indent=None, hanging=None):
    f = p.paragraph_format
    f.space_before, f.space_after = Pt(before), Pt(after)
    if align is not None:
        p.alignment = align
    if line:
        f.line_spacing = Pt(line)
    if indent is not None:
        f.left_indent = Cm(indent)
    if hanging is not None:
        f.first_line_indent = Cm(-hanging)


def borders(cell, **edges):
    """edges：top='4 24564A' → 0.5pt 的線；'none' → 沒有線"""
    pr = cell._element.get_or_add_tcPr()
    box = pr.find(qn('w:tcBorders'))
    if box is None:
        box = OxmlElement('w:tcBorders')
        pr.append(box)
    for edge in ('top', 'left', 'bottom', 'right'):
        if edge not in edges:
            continue
        node = OxmlElement(f'w:{edge}')
        if edges[edge] == 'none':
            node.set(qn('w:val'), 'nil')
        else:
            size, color = edges[edge].split()
            for key, value in (('val', 'single'), ('sz', size), ('space', '0'), ('color', color)):
                node.set(qn(f'w:{key}'), value)
        box.append(node)


def shade(cell, color):
    pr = cell._element.get_or_add_tcPr()
    node = OxmlElement('w:shd')
    for key, value in (('val', 'clear'), ('color', 'auto'), ('fill', color)):
        node.set(qn(f'w:{key}'), value)
    pr.append(node)


def table(holder, rows, widths, height=None, grid=True):
    t = holder.add_table(rows=rows, cols=len(widths))
    if grid:
        t.style = 'Table Grid'
    t.alignment = WD_TABLE_ALIGNMENT.CENTER
    t.autofit = False
    pr = t._tbl.tblPr
    layout = OxmlElement('w:tblLayout')
    layout.set(qn('w:type'), 'fixed')
    pr.append(layout)
    for column, width in zip(t.columns, widths):
        column.width = Cm(width)
    for row in t.rows:
        for cell, width in zip(row.cells, widths):
            cell.width = Cm(width)
            cell.vertical_alignment = VA.CENTER
        if height:
            row.height = Cm(height)
    return t


def cell(c, value, align=None, **kw):
    p = c.paragraphs[0]
    style(p, align, 2, 2)
    if value:
        text(p, value, **kw)
    return p


def repeat_header(row):
    pr = row._tr.get_or_add_trPr()
    node = OxmlElement('w:tblHeader')
    pr.append(node)


new_doc().save(f'{OUT}/blank.docx')


def minutes():
    d = new_doc(latin='Times New Roman', east=KAI, size=14, margins=(2.2, 2.3))
    kai = dict(font=KAI, latin='Times New Roman')
    para(d, '〇〇股份有限公司　第〇次業務會議紀錄', AL.CENTER, after=12, size=20, bold=True, **kai)
    t = table(d, 5, [2.7, 5.5, 2.7, 5.5], 0.95)
    rows = [['時　　間', '民國〇年〇月〇日（星期〇）下午 2 時', '地　　點', '三樓會議室'], ['主　　席', '', '紀　　錄', ''], ['出　　席', None], ['列　　席', None], ['請　　假', None]]
    for r, row in enumerate(rows):
        if row[1] is None:
            t.cell(r, 1).merge(t.cell(r, 3))
        for c, value in enumerate(row):
            if value is not None:
                target = t.cell(r, c)
                cell(target, value, AL.CENTER if c in (0, 2) else None, size=13, bold=c in (0, 2) or None, **kai)
                if c in (0, 2):
                    shade(target, 'EEF2EF')
    for head, items in (
        ('壹、主席致詞', ['（略）']),
        ('貳、報告事項', ['一、上次會議決議事項辦理情形。', '二、各部門工作報告。']),
        ('參、討論事項', ['案由一：', '說　明：', '決　議：']),
    ):
        para(d, head, before=12, after=3, size=15, bold=True, **kai)
        for item in items:
            para(d, item, indent=0.9, line=24, size=14, **kai)
    para(d, '肆、辦理事項', before=12, after=5, size=15, bold=True, **kai)
    t = table(d, 4, [1.5, 8.6, 3.2, 3.1], 0.85)
    for c, value in enumerate(['項次', '工作內容', '負責人', '完成日期']):
        cell(t.cell(0, c), value, AL.CENTER, size=13, bold=True, **kai)
        shade(t.cell(0, c), 'EEF2EF')
    repeat_header(t.rows[0])
    for r in range(1, 4):
        cell(t.cell(r, 0), str(r), AL.CENTER, size=13, **kai)
    para(d, '伍、臨時動議：無。', before=12, size=15, bold=True, **kai)
    para(d, '陸、散會：下午 3 時 30 分。', before=8, size=15, bold=True, **kai)
    d.save(f'{OUT}/minutes.docx')


def memo():
    d = new_doc(latin='Times New Roman', east=KAI, size=16, margins=(2.5, 2.5))
    kai = dict(font=KAI, latin='Times New Roman')
    p = para(d, '簽', after=10, size=26, bold=True, **kai)
    text(p, '　　於　〇〇部', size=16, bold=False, **kai)
    p.paragraph_format.tab_stops.add_tab_stop(Cm(16), 2)
    text(p, '\t日期：民國〇年〇月〇日', size=14, bold=False, **kai)
    line = OxmlElement('w:pBdr')
    node = OxmlElement('w:bottom')
    for key, value in (('val', 'single'), ('sz', '8'), ('space', '6'), ('color', INK)):
        node.set(qn(f'w:{key}'), value)
    line.append(node)
    p._p.get_or_add_pPr().append(line)
    para(d, '主旨：擬採購辦公室咖啡機一台，請　核示。', before=14, after=8, line=28, indent=1.7, hanging=1.7, size=16, **kai)
    para(d, '說明：', line=28, size=16, **kai)
    for item in ('一、現有咖啡機已使用六年，近三個月送修四次，維修費共新臺幣 8,600 元。', '二、經詢三家廠商報價，以〇〇公司 28,000 元（含稅、保固二年）最低，報價單如附件。', '三、經費由本年度辦公設備預算支應，餘額足夠。'):
        para(d, item, line=28, indent=2.3, hanging=1.15, size=16, **kai)
    para(d, '擬辦：奉核後向〇〇公司訂購，預計一週內完成安裝。', before=8, after=16, line=28, indent=1.7, hanging=1.7, size=16, **kai)
    para(d, '敬陳', line=28, size=16, **kai)
    para(d, '經理', line=28, indent=1.1, size=16, **kai)
    para(d, '總經理', line=28, indent=1.1, after=18, size=16, **kai)
    t = table(d, 2, [5.3, 5.3, 5.4])
    t.rows[0].height, t.rows[1].height = Cm(0.95), Cm(3.6)
    for c, value in enumerate(['承辦單位', '會辦單位', '決　行']):
        cell(t.cell(0, c), value, AL.CENTER, size=14, bold=True, **kai)
        shade(t.cell(0, c), 'EEF2EF')
        t.cell(1, c).vertical_alignment = VA.TOP
    d.save(f'{OUT}/memo.docx')


def resume():
    d = new_doc(latin='Calibri', east=HEI, size=11, margins=(1.8, 2.1))
    hei = dict(font=HEI)
    t = table(d, 1, [12.6, 4.2], grid=False)
    left, photo = t.rows[0].cells
    t.rows[0].height = Cm(4.6)
    left.vertical_alignment = VA.TOP
    p = left.paragraphs[0]
    style(p, after=2)
    text(p, '王小明', size=30, bold=True, color=INK, **hei)
    para(left, '產品企劃，六年食品通路經驗', after=12, size=13, color=GREEN, **hei)
    for label, value in (('電話', '0912-345-678'), ('信箱', 'name@example.com'), ('居住地', '臺中市西區')):
        p = para(left, after=3)
        text(p, f'{label}　', size=11, color=GREY, **hei)
        text(p, value, size=11, **hei)
    shade(photo, 'E9EEEB')
    cell(photo, '照片', AL.CENTER, size=11, color=GREY, **hei)

    def section(title):
        p = para(d, title, before=16, after=7, size=14, bold=True, color=GREEN, **hei)
        edge = OxmlElement('w:pBdr')
        node = OxmlElement('w:bottom')
        for key, value in (('val', 'single'), ('sz', '6'), ('space', '4'), ('color', LINE)):
            node.set(qn(f'w:{key}'), value)
        edge.append(node)
        p._p.get_or_add_pPr().append(edge)
        p.paragraph_format.keep_with_next = True

    def entries(items):
        t = table(d, len(items), [3.9, 12.9], grid=False)
        for row, (time, head, lines) in zip(t.rows, items):
            row.cells[0].vertical_alignment = row.cells[1].vertical_alignment = VA.TOP
            cell(row.cells[0], time, size=11, color=GREY, **hei)
            p = cell(row.cells[1], head, size=12, bold=True, **hei)
            for line in lines:
                para(row.cells[1], line, after=2, line=18, size=11, **hei)
            p.paragraph_format.space_after = Pt(3)
            row.cells[1].paragraphs[-1].paragraph_format.space_after = Pt(8)

    section('工作經歷')
    entries([
        ('2022 年 3 月至今', '禾日食品　產品企劃', ['負責即食濃湯系列，從配方提案到上架共八支產品。', '上架一年內進到兩家連鎖超市，占部門營收三成。']),
        ('2019 年 7 月至 2022 年 2 月', '青田貿易　採購助理', ['管理三十家供應商的報價、交期與進口文件。', '改用共用表單追蹤訂單，缺貨次數減少一半。']),
    ])
    section('學歷')
    entries([('2015 至 2019 年', '〇〇大學　食品科學系', ['畢業專題：冷凍乾燥對水果香氣的影響'])])
    section('專長')
    entries([
        ('工作', '市場調查、成本估算、專案時程', ['會用 Excel 樞紐分析表整理銷售資料。']),
        ('語言', '中文、台語母語；英文可開會、寫信', ['多益 860 分（2024 年）']),
    ])
    d.save(f'{OUT}/resume.docx')


minutes()
memo()
resume()


# ================================================================== Excel

from openpyxl import Workbook
from openpyxl.chart import BarChart, Reference
from openpyxl.chart.label import DataLabelList
from openpyxl.styles import Alignment, Border, Font, NamedStyle, PatternFill, Side
from openpyxl.utils import get_column_letter
from openpyxl.worksheet.datavalidation import DataValidation


def book(font=MING, size=12):
    wb = Workbook()
    wb._fonts[0] = Font(name=font, size=size, family=2)
    normal = wb._named_styles['Normal']
    normal.font = Font(name=font, size=size, family=2)
    wb.properties.creator = ''
    return wb


wb = book()
wb.active.title = '工作表1'
wb.save(f'{OUT}/blank.xlsx')

fill = lambda color: PatternFill('solid', fgColor=color)
side = lambda color=LINE, kind='thin': Side(style=kind, color=color)


def put(ws, ref, value, size=11, bold=False, color=INK, align=None, fmt=None, bg=None, wrap=False, vertical='center'):
    c = ws[ref]
    c.value = value
    c.font = Font(name=HEI, size=size, bold=bold, color=color)
    c.alignment = Alignment(horizontal=align, vertical=vertical, wrap_text=wrap)
    if fmt:
        c.number_format = fmt
    if bg:
        c.fill = fill(bg)
    return c


def quote():
    wb = book(HEI, 11)
    ws = wb.active
    ws.title = '報價單'
    ws.sheet_view.showGridLines = False
    for col, width in zip('ABCDEFG', (2, 7, 34, 9, 9, 14, 16)):
        ws.column_dimensions[col].width = width
    ws.row_dimensions[1].height = 12
    ws.row_dimensions[2].height = 34
    put(ws, 'B2', '〇〇有限公司', 18, True)
    put(ws, 'G2', '報價單', 20, True, GREEN, 'right')
    put(ws, 'B3', '統一編號 12345678　電話 02-2345-6789', 10, color=GREY)
    put(ws, 'B4', '臺北市中山區〇〇路 1 號 2 樓', 10, color=GREY)
    for c in 'BCDEFG':
        ws[f'{c}5'].border = Border(bottom=side(GREEN, 'medium'))
    ws.row_dimensions[5].height = 8
    ws.row_dimensions[6].height = 10
    for r, (a, b, c, d) in enumerate((('客戶', '〇〇股份有限公司', '報價單號', 'Q-20270105'), ('聯絡人', '王小姐', '報價日期', '=TODAY()'), ('統一編號', '87654321', '有效期限', '=G8+30')), 7):
        put(ws, f'B{r}', a, color=GREY)
        put(ws, f'C{r}', b).alignment = Alignment(indent=1, vertical='center')
        put(ws, f'F{r}', c, color=GREY)
        put(ws, f'G{r}', d, align='right', fmt='yyyy/mm/dd' if d.startswith('=') else '@')
        ws.row_dimensions[r].height = 21
    ws.row_dimensions[10].height = 12
    for c, value in zip('BCDEFG', ('項次', '品名與規格', '數量', '單位', '單價', '金額')):
        put(ws, f'{c}11', value, bold=True, color='FFFFFF', bg=GREEN, align='left' if c == 'C' else 'center')
    ws.row_dimensions[11].height = 25
    items = [('衣索比亞水洗 半磅', 20, '包', 380), ('掛耳咖啡 10 入', 30, '盒', 320), ('手沖濾杯 01 號', 5, '個', 450)]
    for i in range(8):
        r = 12 + i
        name, count, unit, price = items[i] if i < len(items) else (None,) * 4
        put(ws, f'B{r}', f'=IF(C{r}="","",ROW()-11)', align='center')
        put(ws, f'C{r}', name)
        put(ws, f'D{r}', count, align='right', fmt='#,##0')
        put(ws, f'E{r}', unit, align='center')
        put(ws, f'F{r}', price, align='right', fmt='#,##0')
        put(ws, f'G{r}', f'=IF(D{r}*F{r}=0,"",D{r}*F{r})', align='right', fmt='#,##0')
        ws.row_dimensions[r].height = 22
        for c in 'BCDEFG':
            ws[f'{c}{r}'].border = Border(bottom=side())
    for r, (label, formula, strong) in enumerate((('未稅金額', '=SUM(G12:G19)', False), ('營業稅 5%', '=ROUND(G20*5%,0)', False), ('總計（新臺幣）', '=G20+G21', True)), 20):
        ws.merge_cells(f'D{r}:F{r}')
        put(ws, f'D{r}', label, 13 if strong else 11, strong, align='right')
        put(ws, f'G{r}', formula, 13 if strong else 11, strong, align='right', fmt='#,##0')
        ws.row_dimensions[r].height = 28 if strong else 22
    for c in 'DEFG':
        ws[f'{c}22'].fill = fill('E8EFEB')
    put(ws, 'B24', '備註', bold=True)
    for r, note in enumerate(('一、交貨日期：訂購後 7 個工作天內。', '二、付款方式：貨到 30 天內匯款。', '三、滿 5,000 元免運費。'), 25):
        put(ws, f'B{r}', note, 10.5)
    put(ws, 'B30', '客戶確認簽章', color=GREY)
    put(ws, 'F30', '報價人', color=GREY)
    for c in 'BC':
        ws[f'{c}33'].border = Border(bottom=side(INK))
    for c in 'FG':
        ws[f'{c}33'].border = Border(bottom=side(INK))
    ws.print_area = 'A1:G34'
    ws.page_setup.paperSize, ws.page_setup.orientation = 9, 'portrait'
    ws.page_setup.fitToWidth, ws.page_setup.fitToHeight = 1, 1
    ws.sheet_properties.pageSetUpPr.fitToPage = True
    ws.page_margins.left = ws.page_margins.right = .5
    ws.print_options.horizontalCentered = True
    wb.save(f'{OUT}/quote.xlsx')


def budget():
    wb = book(HEI, 11)
    ws, log = wb.active, wb.create_sheet('明細')
    ws.title = '總覽'
    ws.sheet_view.showGridLines = False
    kinds = {'收入': ['薪水', '獎金', '其他收入'], '支出': ['房租', '餐飲', '交通', '日用品', '娛樂', '醫療', '保險', '其他支出']}

    for col, width in zip('ABCDEF', (13, 13, 9, 13, 26, 3)):
        log.column_dimensions[col].width = width
    for c, value in zip('ABCDE', ('日期', '項目', '收支', '金額', '說明')):
        put(log, f'{c}1', value, bold=True, color='FFFFFF', bg=GREEN, align='center')
    log.row_dimensions[1].height = 24
    log.freeze_panes = 'A2'
    import datetime
    day = lambda m, d: datetime.date(2027, m, d)
    rows = [(day(1, 5), '薪水', 46000, '一月薪水'), (day(1, 5), '房租', 14000, ''), (day(1, 8), '餐飲', 1280, '全聯買菜'), (day(1, 10), '交通', 1200, '月票'), (day(1, 12), '娛樂', 680, '看電影'),
            (day(1, 15), '餐飲', 2350, '朋友聚餐'), (day(1, 18), '日用品', 920, ''), (day(1, 22), '醫療', 450, '看牙醫'), (day(1, 25), '餐飲', 3100, ''), (day(1, 28), '保險', 2400, ''),
            (day(2, 5), '薪水', 46000, '二月薪水'), (day(2, 5), '獎金', 60000, '年終'), (day(2, 5), '房租', 14000, ''), (day(2, 9), '餐飲', 5200, '年菜'), (day(2, 10), '交通', 3600, '返鄉車票'), (day(2, 14), '其他支出', 12000, '紅包')]
    for i in range(300):
        r = i + 2
        date, item, amount, note = rows[i] if i < len(rows) else (None,) * 4
        put(log, f'A{r}', date, fmt='yyyy/mm/dd', align='center')
        put(log, f'B{r}', item, align='center')
        put(log, f'C{r}', f'=IF(B{r}="","",IF(COUNTIF(總覽!$B$7:$B$9,B{r})>0,"收入","支出"))', align='center', color=GREY)
        put(log, f'D{r}', amount, fmt='#,##0')
        put(log, f'E{r}', note or None)
    pick = DataValidation(type='list', formula1='"' + ','.join(kinds['收入'] + kinds['支出']) + '"', allow_blank=True)
    pick.error, pick.errorTitle = '請從清單選一個項目', '沒有這個項目'
    log.add_data_validation(pick)
    pick.add('B2:B301')

    ws.column_dimensions['A'].width = 2
    ws.column_dimensions['B'].width = 13
    for c in range(3, 16):
        ws.column_dimensions[get_column_letter(c)].width = 9.5
    ws.row_dimensions[2].height = 32
    put(ws, 'B2', '每月收支', 20, True)
    put(ws, 'B3', '年份', color=GREY)
    put(ws, 'C3', 2027, bold=True, align='center', bg='E8EFEB')
    put(ws, 'E3', '在「明細」記帳，這一頁會自己加總。', 10, color=GREY)
    last = 'O'

    def header(r, label):
        put(ws, f'B{r}', label, bold=True, color='FFFFFF', bg=GREEN)
        for m in range(1, 13):
            put(ws, f'{get_column_letter(m + 2)}{r}', f'{m} 月', bold=True, color='FFFFFF', bg=GREEN, align='right')
        put(ws, f'{last}{r}', '全年', bold=True, color='FFFFFF', bg=GREEN, align='right')
        ws.row_dimensions[r].height = 22

    def total(r, label, first, end):
        put(ws, f'B{r}', label, bold=True, bg='E8EFEB')
        for c in range(3, 16):
            put(ws, f'{get_column_letter(c)}{r}', f'=SUM({get_column_letter(c)}{first}:{get_column_letter(c)}{end})', bold=True, fmt='#,##0;-#,##0;-', bg='E8EFEB')

    def lines(r, names):
        for i, name in enumerate(names):
            at = r + i
            put(ws, f'B{at}', name)
            for m in range(1, 13):
                put(ws, f'{get_column_letter(m + 2)}{at}', f'=SUMIFS(明細!$D$2:$D$301,明細!$B$2:$B$301,$B{at},明細!$A$2:$A$301,">="&DATE($C$3,{m},1),明細!$A$2:$A$301,"<"&DATE($C$3,{m + 1},1))', fmt='#,##0;-#,##0;-')
            put(ws, f'{last}{at}', f'=SUM(C{at}:N{at})', fmt='#,##0;-#,##0;-', bold=True)
            for c in range(2, 16):
                ws[f'{get_column_letter(c)}{at}'].border = Border(bottom=side('DDE4E0'))

    header(6, '收入')
    lines(7, kinds['收入'])
    total(10, '收入合計', 7, 9)
    header(12, '支出')
    lines(13, kinds['支出'])
    total(21, '支出合計', 13, 20)
    put(ws, 'B23', '結餘', 13, True)
    for c in range(3, 16):
        col = get_column_letter(c)
        put(ws, f'{col}23', f'={col}10-{col}21', 12, True, fmt='#,##0;[Red]-#,##0;-')
        ws[f'{col}23'].border = Border(top=side(GREEN, 'medium'))
    ws['B23'].border = Border(top=side(GREEN, 'medium'))
    ws.row_dimensions[23].height = 28
    ws.freeze_panes = 'C7'

    chart = BarChart()
    chart.height, chart.width, chart.gapWidth = 7.2, 27, 60
    chart.add_data(Reference(ws, min_col=2, max_col=14, min_row=10), titles_from_data=True, from_rows=True)
    chart.add_data(Reference(ws, min_col=2, max_col=14, min_row=21), titles_from_data=True, from_rows=True)
    chart.set_categories(Reference(ws, min_col=3, max_col=14, min_row=6))
    for series, color in zip(chart.series, ('2F7D5B', 'C98A6B')):
        series.graphicalProperties.solidFill = color
        series.graphicalProperties.line.noFill = True
    chart.y_axis.numFmt, chart.y_axis.delete, chart.x_axis.delete = '#,##0', False, False
    chart.y_axis.majorGridlines.spPr = None
    chart.legend.position = 't'
    ws.add_chart(chart, 'B25')
    ws.page_setup.paperSize, ws.page_setup.orientation = 9, 'landscape'
    ws.page_setup.fitToWidth, ws.page_setup.fitToHeight = 1, 1
    ws.sheet_properties.pageSetUpPr.fitToPage = True
    wb.save(f'{OUT}/budget.xlsx')


quote()
budget()


# ================================================================== PowerPoint

import re
from pptx import Presentation
from pptx.chart.data import CategoryChartData
from pptx.dml.color import RGBColor as Color
from pptx.enum.chart import XL_CHART_TYPE, XL_LABEL_POSITION
from pptx.enum.shapes import MSO_SHAPE
from pptx.enum.text import MSO_ANCHOR, PP_ALIGN
from pptx.oxml.ns import qn as pq
from pptx.util import Inches, Pt as P
from lxml import etree

W, H = 13.333, 7.5
LAYOUTS = ['標題投影片', '標題及內容', '章節標題', '兩項內容', '比較', '只有標題', '空白', '含標題的內容', '含標題的圖片', '標題及直排文字', '直排標題及文字']
PROMPTS = {'Click to edit Master title style': '按一下以編輯標題', 'Click to edit Master subtitle style': '按一下以編輯副標題', 'Click to edit Master text styles': '按一下以編輯文字',
           'Second level': '第二層', 'Third level': '第三層', 'Fourth level': '第四層', 'Fifth level': '第五層'}


def new_deck():
    """空白簡報：16:9，標題靠左，中文用微軟正黑體。"""
    deck = Presentation()
    deck.slide_width, deck.slide_height = Inches(W), Inches(H)
    master = deck.slide_masters[0]

    theme = next(rel.target_part for rel in master.part.rels.values() if rel.reltype.endswith('/theme'))
    xml = theme.blob.decode()
    for name, color in {'dk2': GREEN, 'lt2': 'EEF2EF', 'accent1': '2C5F8A', 'accent2': '2F7D5B', 'accent3': 'B5532F', 'accent4': 'C9A871', 'accent5': 'A23B4A', 'accent6': '5C6863', 'hlink': '2C5F8A', 'folHlink': '5C6863'}.items():
        xml, n = re.subn(rf'(<a:{name}>)<a:srgbClr val="[0-9A-Fa-f]+"/>', rf'\g<1><a:srgbClr val="{color}"/>', xml)
        assert n == 1, name
    xml = re.sub(r'<a:latin typeface="Calibri"[^>]*/><a:ea typeface=""/>', f'<a:latin typeface="Calibri"/><a:ea typeface="{HEI}"/>', re.sub(r'>\s+<', '><', xml))
    xml = re.sub(r'(<a:font script="Hant" typeface=")[^"]*', rf'\g<1>{HEI}', xml)
    assert xml.count(f'<a:ea typeface="{HEI}"/>') == 2
    theme._blob = xml.encode()

    place = {  # 每種版面各個位置的 (左, 上, 寬, 高)
        '標題投影片': {0: (1.0, 2.3, 11.3, 1.6), 1: (1.0, 4.1, 11.3, 1.2)},
        '標題及內容': {0: (.8, .55, 11.7, 1.0), 1: (.8, 1.8, 11.7, 4.75)},
        '章節標題': {0: (1.0, 2.9, 11.3, 1.3), 1: (1.0, 4.25, 11.3, 1.0)},
        '兩項內容': {0: (.8, .55, 11.7, 1.0), 1: (.8, 1.8, 5.7, 4.75), 2: (6.8, 1.8, 5.7, 4.75)},
        '比較': {0: (.8, .55, 11.7, 1.0), 1: (.8, 1.75, 5.7, .6), 2: (.8, 2.4, 5.7, 4.15), 3: (6.8, 1.75, 5.7, .6), 4: (6.8, 2.4, 5.7, 4.15)},
        '只有標題': {0: (.8, .55, 11.7, 1.0)},
        '空白': {},
        '含標題的內容': {0: (.8, .8, 4.2, 1.5), 1: (5.4, .8, 7.1, 5.75), 2: (.8, 2.4, 4.2, 4.15)},
        '含標題的圖片': {0: (.8, .8, 4.2, 1.5), 1: (5.4, .8, 7.1, 5.75), 2: (.8, 2.4, 4.2, 4.15)},
        '標題及直排文字': {0: (.8, .55, 11.7, 1.0), 1: (.8, 1.8, 11.7, 4.75)},
        '直排標題及文字': {0: (11.0, .55, 1.5, 6.0), 1: (.8, .55, 9.9, 6.0)},
    }
    common = {10: (.8, 6.85, 3, .4), 11: (4.4, 6.85, 4.5, .4), 12: (9.5, 6.85, 3, .4)}

    def move(shape, box):
        shape.left, shape.top, shape.width, shape.height = (Inches(v) for v in box)

    for shape in master.placeholders:
        kind = shape.placeholder_format.type
        move(shape, {'TITLE (1)': (.8, .55, 11.7, 1.0), 'BODY (2)': (.8, 1.8, 11.7, 4.75), 'DATE (16)': common[10], 'FOOTER (15)': common[11], 'SLIDE_NUMBER (13)': common[12]}[str(kind)])
    for layout, name in zip(deck.slide_layouts, LAYOUTS):
        layout._element.cSld.set('name', name)
        for shape in layout.placeholders:
            index = shape.placeholder_format.idx
            move(shape, place[name].get(index) or common.get(index) or (.8, 1.8, 11.7, 4.75))
    for holder in (master, *deck.slide_layouts):
        for node in holder._element.iter(pq('a:t')):
            node.text = PROMPTS.get(node.text, node.text)
        for node in holder._element.iter(pq('a:rPr'), pq('a:endParaRPr'), pq('a:defRPr')):
            node.attrib.pop('lang', None)
            if node.tag != pq('a:defRPr'):
                node.set('lang', 'zh-TW')

    # 標題靠左、加粗；內文大小
    styles = master._element.find(pq('p:txStyles'))
    title = styles.find(pq('p:titleStyle')).find(pq('a:lvl1pPr'))
    title.set('algn', 'l')
    title.find(pq('a:defRPr')).set('sz', '3400')
    title.find(pq('a:defRPr')).set('b', '1')
    for level, size in zip(range(1, 6), ('2200', '2000', '1800', '1600', '1600')):
        styles.find(pq('p:bodyStyle')).find(pq(f'a:lvl{level}pPr')).find(pq('a:defRPr')).set('sz', size)
    for index in (0, 2):  # 標題投影片、章節標題
        for shape in deck.slide_layouts[index].placeholders:
            size = {0: '4800' if index == 0 else '4000', 1: '2200'}.get(shape.placeholder_format.idx)
            if not size:
                continue
            body = shape._element.txBody
            body.find(pq('a:bodyPr')).set('anchor', 'b' if shape.placeholder_format.idx == 0 else 't')
            levels = body.find(pq('a:lstStyle'))
            for node in list(levels):
                levels.remove(node)
            level = etree.SubElement(levels, pq('a:lvl1pPr'), marL='0', indent='0', algn='l')
            etree.SubElement(level, pq('a:buNone'))
            etree.SubElement(level, pq('a:defRPr'), sz=size)
    deck.core_properties.author = deck.core_properties.title = deck.core_properties.last_modified_by = ''
    return deck


deck = new_deck()
deck.slides.add_slide(deck.slide_layouts[0])
deck.save(f'{OUT}/blank.pptx')


def words(slide, box, value, size=18, bold=False, color=INK, align=PP_ALIGN.LEFT, anchor=MSO_ANCHOR.TOP, spacing=1.2):
    shape = slide.shapes.add_textbox(*(Inches(v) for v in box))
    frame = shape.text_frame
    frame.word_wrap, frame.vertical_anchor = True, anchor
    frame.margin_left = frame.margin_right = frame.margin_top = frame.margin_bottom = 0
    for i, line in enumerate(value if isinstance(value, list) else [value]):
        p = frame.paragraphs[0] if i == 0 else frame.add_paragraph()
        p.alignment, p.line_spacing = align, spacing
        r = p.add_run()
        r.text = line
        r.font.size, r.font.bold, r.font.color.rgb = P(size), bold, Color.from_string(color)
    return shape


def block(slide, box, color, shape=MSO_SHAPE.RECTANGLE):
    b = slide.shapes.add_shape(shape, *(Inches(v) for v in box))
    b.fill.solid()
    b.fill.fore_color.rgb = Color.from_string(color)
    b.line.fill.background()
    b._element.remove(b._element.find(pq('p:style')))  # 佈景主題的陰影
    return b


def pitch():
    deck = new_deck()
    add = lambda index, title: (lambda s: (setattr(s.shapes.title, 'text', title), s)[1])(deck.slides.add_slide(deck.slide_layouts[index]))

    s = add(0, '社區圖書角改造提案')
    s.background.fill.solid()
    s.background.fill.fore_color.rgb = Color.from_string(GREEN)
    s.shapes.title.text_frame.paragraphs[0].runs[0].font.color.rgb = Color.from_string('FFFFFF')
    s.placeholders[1].text = '〇〇里辦公處　2027 年 1 月'
    s.placeholders[1].text_frame.paragraphs[0].runs[0].font.color.rgb = Color.from_string('C5DAD1')
    block(s, (1.08, 1.9, 1.1, .07), 'C9A871')

    s = add(5, '圖書角一天平均只有三個人來')
    for i, (number, unit, note) in enumerate((('3', '人', '去年平均每天的使用人數'), ('62', '%', '藏書超過十五年沒有更新'), ('2', '張', '椅子還能坐，沒有插座'))):
        x = .8 + i * 4.0
        block(s, (x, 2.2, 3.6, .05), GREEN)
        words(s, (x, 2.45, 3.6, 1.5), number, 72, True, GREEN, spacing=1)
        words(s, (x + (.75 if len(number) == 1 else 1.3), 3.05, 1, .7), unit, 26, True, GREEN)
        words(s, (x, 4.15, 3.4, 1), note, 20)
    words(s, (.8, 6.0, 11.7, .5), '資料來源：里辦公處登記簿，2026 年 1 至 12 月', 14, color=GREY)

    s = add(5, '分三步改造，不用停止開放')
    for i, (title, lines) in enumerate((('整理藏書', ['淘汰破損與過期書籍', '向市立圖書館申請交換書', '重新編目，貼上分類標']), ('改善空間', ['增加八個座位與插座', '換成暖白光照明', '童書區鋪軟墊']), ('辦理活動', ['每月一場說故事時間', '長輩手機教學', '志工排班，延長開放時間']))):
        x = .8 + i * 4.0
        block(s, (x, 2.0, 3.7, 4.3), 'EEF2EF')
        words(s, (x + .35, 2.3, 1, .9), str(i + 1), 40, True, 'C08B45', spacing=1)
        words(s, (x + .35, 3.15, 3.1, .6), title, 24, True)
        words(s, (x + .35, 3.95, 3.1, 2.2), lines, 17, spacing=1.45)

    s = add(5, '四月底完工，暑假前開始辦活動')
    months = ['一月', '二月', '三月', '四月', '五月', '六月']
    left, top, col, row = 3.2, 2.0, 1.55, .82
    for i, month in enumerate(months):
        words(s, (left + i * col, top, col, .4), month, 16, color=GREY)
        block(s, (left + i * col, top + .45, .012, 3.75), 'D3DBD6')
    for i, (name, start, length, color) in enumerate((('藏書整理', 0, 2, '2C5F8A'), ('設計與採購', .5, 1.5, 'C08B45'), ('施工', 2, 2, 'B5532F'), ('活動籌備與開辦', 3.5, 2.5, '2F7D5B'))):
        y = top + .75 + i * row
        words(s, (.8, y, 2.3, .45), name, 18, anchor=MSO_ANCHOR.MIDDLE)
        block(s, (left + start * col, y + .04, length * col, .38), color)

    s = add(5, '經費 42 萬元，一半來自補助')
    data = CategoryChartData()
    data.categories = ['木作與座位', '燈光水電', '圖書與設備', '活動']
    data.add_series('金額（萬元）', (18, 9, 10, 5))
    frame = s.shapes.add_chart(XL_CHART_TYPE.BAR_CLUSTERED, Inches(.6), Inches(1.8), Inches(7.2), Inches(4.6), data)
    chart = frame.chart
    chart.has_legend, chart.has_title = False, False
    chart.font.size = P(16)
    chart.value_axis.visible = chart.value_axis.has_major_gridlines = False
    chart.category_axis.reverse_order = True
    chart.category_axis.format.line.color.rgb = Color.from_string('BFC9C4')
    plot = chart.plots[0]
    plot.gap_width, plot.has_data_labels = 55, True
    plot.data_labels.font.size, plot.data_labels.position = P(16), XL_LABEL_POSITION.OUTSIDE_END
    plot.series[0].format.fill.solid()
    plot.series[0].format.fill.fore_color.rgb = Color.from_string('2F7D5B')
    words(s, (8.5, 2.1, 4.0, .5), '經費來源', 20, True)
    for i, (name, amount) in enumerate((('市府社區營造補助', '21 萬元'), ('里民捐款', '9 萬元'), ('里辦公處自籌', '12 萬元'))):
        y = 2.85 + i * .72
        words(s, (8.5, y, 2.8, .45), name, 18)
        words(s, (11.0, y, 1.5, .45), amount, 18, True, align=PP_ALIGN.RIGHT)
        block(s, (8.5, y + .53, 4.0, .012), 'D3DBD6')

    s = add(1, '今天想請各位決定的事')
    body = s.placeholders[1].text_frame
    for i, line in enumerate(('同意提出市府補助申請，一月二十日截止', '推派三位里民加入空間設計小組', '確認施工期間的臨時借書地點')):
        p = body.paragraphs[0] if i == 0 else body.add_paragraph()
        p.text = line
        p.space_after = P(14)
    deck.save(f'{OUT}/pitch.pptx')


pitch()
