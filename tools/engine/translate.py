#!/usr/bin/env python3
"""補齊編輯引擎的繁體中文介面。

官方的 zh-tw 還有一部分是英文。這裡用同一版的簡體中文翻譯補上，轉成台灣用語
（儲存格、活頁簿、復原、列／欄……）。官方已經翻好的句子只換掉不是台灣用語的詞。

  translate.py <web-apps/apps 目錄>
"""
import json, os, re, sys
from opencc import OpenCC

APPS = sys.argv[1]
s2t = OpenCC('s2twp')

TERMS = [
    ('單元格', '儲存格'), ('計算機', '電腦'), ('腳註', '註腳'), ('尾註', '章節附註'), ('居中對齊', '置中對齊'), ('居中', '置中'), ('兩端對齊', '左右對齊'),
    ('撤銷', '復原'), ('撤消', '復原'), ('工作簿', '活頁簿'), ('當前', '目前'), ('批註', '註解'), ('雙擊', '按兩下'), ('單擊', '按一下'), ('點選', '按一下'),
    ('保留源', '保留來源'), ('源格式', '來源格式'), ('源資料', '來源資料'), ('資料透視表', '樞紐分析表'), ('透視表', '樞紐分析表'), ('條件格式', '設定格式化的條件'),
    ('函式', '函數'), ('切片器', '交叉分析篩選器'), ('幻燈片', '投影片'), ('母版', '母片'), ('演示文稿', '簡報'), ('演示者', '簡報者'), ('迷你圖', '走勢圖'),
    ('水印', '浮水印'), ('頁邊距', '邊界'), ('文字處理軟體', '文書處理軟體'), ('磅', '點'), ('畫素', '像素'), ('模式視窗', '對話方塊'), ('對話方塊視窗', '對話方塊'),
    ('彈窗', '彈出視窗'), ('巨集指令碼', '巨集'), ('下標', '下標'), ('專案符號', '項目符號'), ('無序項目符號列表', '項目符號清單'), ('列表', '清單'), ('字型大小', '字型大小'),
    ('鏈接', '連結'), ('超連結', '超連結'), ('粘貼', '貼上'), ('貼上板', '剪貼簿'), ('縮放', '縮放'), ('打印', '列印'), ('默認', '預設'), ('用戶', '使用者'), ('賬戶', '帳戶'),
    ('信息', '資訊'), ('屏幕', '螢幕'), ('數據', '資料'), ('文檔', '文件'), ('文本', '文字'), ('光標', '游標'), ('高亮', '醒目提示'), ('突出顯示', '醒目提示'), ('加載項', '增益集'),
    ('嵌入工作簿', '嵌入活頁簿'), ('巢狀表', '巢狀表格'), ('單詞', '字'), ('字元', '字元'), ('塗改', '註記'), ('編修', '校對'), ('密文', '遮蓋'),
]
# 「行」在台灣是文字的一行，表格的橫向叫「列」、直向叫「欄」
NOT_ROW = r'(?<![執進平並可銀自])行(?![距首尾末為文間數動號])'
NOT_COL = r'(?<![系序排陣佇下上並])列(?![表印出舉])'


# 兩種譯文都要換的
BOTH = [
    ('重置', '重設'), ('搜索', '搜尋'), ('格式刷', '複製格式'), ('單選按鈕', '選項按鈕'), ('此樞紐表', '此樞紐分析表'), ('剪切', '剪下'), ('複制', '複製'), ('聯繫支持', '聯絡支援'), ('與支持', '與支援'),
    ('通過新增', '透過新增'), ('通過限制', '透過限制'), ('通過密碼', '用密碼'), ('將通過電子郵件', '會用電子郵件'), ('郵件合併', '合併列印'),
    ('設置', '設定'), ('滾動', '捲動'), ('列表源', '清單來源'), ('列表', '清單'), ('影象', '圖片'), ('反饋', '意見回饋'), ('當選中', '選取'), ('選中狀態', '勾選'), ('選中', '選取'), ('被禁用', '停用'), ('禁用', '停用'), ('生成', '產生'),
    ('高級', '進階'), ('常規數值格式', '通用格式'), ('常規', '一般'), ('智能引號', '彎引號'), ('不匹配', '不相符'), ('匹配項', '符合的項目'), ('匹配', '符合'), ('縮進', '縮排'), ('佈局', '版面配置'), ('模板', '範本'), ('無拼寫建議', '沒有拼字建議'), ('拼寫', '拼字'),
    ('工具欄', '工具列'), ('狀態欄', '狀態列'), ('標題欄', '標題列'), ('突顯', '醒目提示'), ('%1宏', '巨集 %1'), ('該宏', '這個巨集'), ('所有宏', '所有巨集'), ('外掛程式', '增益集'), ('外掛', '增益集'), ('共享', '共用'), ('只讀', '唯讀'),
    ('擴充套件到', '延伸到'), ('擴充套件', '延伸'), ('將此錶', '將這個表格'), ('許可證', '授權'), ('許可權', '權限'), ('邊框', '框線'),
]


def both(text, english):
    for a, b in BOTH:
        text = text.replace(a, b)
    if re.search(r'\bshapes?\b', english, re.I):
        text = text.replace('形狀', '圖案')
    return text


def polish(text, english):
    out = s2t.convert(text)
    for a, b in TERMS:
        out = out.replace(a, b)
    out = both(out, english)
    if re.search(r'\bcolumns?\b', english, re.I):
        out = re.sub(NOT_COL, '欄', out)
    if re.search(r'\brows?\b', english, re.I):
        out = re.sub(NOT_ROW, '列', out)
    return out


# 簡體也沒有翻的句子，自己翻的在 zh-tw.json
MANUAL = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'zh-tw.json'), encoding='utf-8'))


# 官方譯文裡混進來的用語
OFFICIAL = [
    ('&lt;br&gt;', '<br>'), ('创', '創'), ('结', '結'), ('叠', '疊'), ('搜索結果', '搜尋結果'), ('數據透視表', '樞紐分析表'), ('數據', '資料'), ('保存', '儲存'), ('文檔', '文件'), ('單元格', '儲存格'), ('用戶', '使用者'), ('服務器', '伺服器'), ('打印', '列印'),
    ('僅粘貼', '只貼上'), ('粘貼', '貼上'), ('鏈接', '連結'), ('幻燈片', '投影片'), ('母版', '母片'), ('工作簿', '活頁簿'), ('字體', '字型'), ('信息', '資訊'), ('計算機', '電腦'), ('重新加載', '重新載入'), ('加載', '載入'),
    ('創建', '建立'), ('默認', '預設'), ('插件', '外掛'), ('圖標', '圖示'), ('音頻', '音訊'), ('剪貼板', '剪貼簿'), ('訪問', '存取'), ('不支持', '不支援'), ('受支持', '受支援'), ('縮略圖', '縮圖'), ('對話框', '對話方塊'),
    ('撤消/重做', '復原/取消復原'), ('撤消', '復原'), ('撤銷', '復原'), ('單擊', '按一下'), ('點擊', '按一下'), ('當前', '目前'), ('重命名', '重新命名'), ('硬碟驅動器', '硬碟'), ('範例:', '範例：'), ('圖像', '圖片'), ('密鑰', '金鑰'),
    ('％1', '%1'), ('選項卡', '索引標籤'), ('添加', '新增'), ('外部源', '外部來源'), ('視頻', '影片'), ('屏幕', '螢幕'), ('鼠標', '滑鼠'), ('評論', '註解'), ('追蹤變更', '追蹤修訂'),
    ('視圖', '檢視'), ('浮水印', '水印'), ('水印', '浮水印'), ('火花圖', '走勢圖'), ('迷你圖', '走勢圖'), ('切片器', '交叉分析篩選器'), ('資料分析器', '交叉分析篩選器'), ('顔', '顏'), ('錄製宏', '錄製巨集'), ('網格線', '格線'), ('來來源', '來源'),
    ('頁腳', '頁尾'), ('佔位符', '預留位置'), ('下劃線', '底線'), ('居中', '置中'), ('兩端對齊', '左右對齊'), ('重新應用', '重新套用'), ('自定義', '自訂'), ('標注', '標註'), ('字符串', '字串'), ('字符', '字元'), ('文本', '文字'), ('應用程序', '應用程式'), ('單詞', '單字'),
    ('過濾器', '篩選'), ('過濾', '篩選'), ('智慧圖形', 'SmartArt'), ('制表符', '定位點'), ('制表位', '定位點'),
]
# 圖表、圖案、動畫、樣式、選單的名稱在 names.json：看英文決定，跟著 Office 的中文版走，
# 熟悉 Word 的人才找得到。同一個英文字在不同地方意思不同，所以分段，每段寫明用在哪些句子（keys）。
# names-touch.json 是手機、平板用的觸控介面，畫面小，句子要短。
plain = lambda english: ' '.join(english.lower().split())


def table(file):
    path = os.path.join(os.path.dirname(os.path.abspath(__file__)), file)
    return [(re.compile(part['keys']), {plain(a): b for a, b in part['names'].items()}) for part in json.load(open(path, encoding='utf-8'))]


NAMES = {'main': table('names.json')}
NAMES['mobile'] = table('names-touch.json') + NAMES['main']


def named(kind, key, english):
    text = plain(english)
    for keys, names in NAMES[kind]:
        if not keys.search(key):
            continue
        if text in names:
            return names[text]
        for end, full in (('...', '...'), (':', '：')):
            if text.endswith(end) and text[:-len(end)] in names:
                return names[text[:-len(end)]] + full
    return None


WHOLE = {
    '更多顏': '更多顏色', '標準顏': '標準顏色', '主題顏': '佈景主題顏色', '口音': '輔色', '由...提供': '技術提供', '更暗': '較深', '較淺的': '較淺', '藍': '藍色', '綠': '綠色', '紅': '紅色', '1月': '一月', '行列': '列',
}


def localize(text, english):
    text = WHOLE.get(text, text)
    for a, b in OFFICIAL:
        text = text.replace(a, b)
    if '欄' not in text and re.search(NOT_ROW, text) and re.search(r'\brows?\b', english, re.I):
        if re.search(r'\bcolumns?\b', english, re.I):
            text = re.sub(NOT_COL, '欄', text)
        text = re.sub(NOT_ROW, '列', text)
    return both(text, english)


def fill(folder):
    kind = 'mobile' if '/mobile/' in folder else 'main'
    paths = {l: os.path.join(folder, f'{l}.json') for l in ('en', 'zh', 'zh-tw')}
    if not all(os.path.exists(p) for p in paths.values()):
        return
    en, zh, tw = (json.load(open(paths[l], encoding='utf-8')) for l in ('en', 'zh', 'zh-tw'))
    done = [0, 0, 0]

    def walk(e, z, t, path=''):
        for key, value in e.items():
            if isinstance(value, dict):
                walk(value, z.get(key, {}), t.setdefault(key, {}), f'{path}{key}.')
            elif isinstance(value, str) and (name := named(kind, path + key, value)) is not None:
                done[1] += name != t.get(key)
                t[key] = name
            elif isinstance(value, str) and t.get(key, value) != value:
                new = localize(t[key], value)
                done[2] += new != t[key]
                t[key] = new
            elif isinstance(value, str):
                if isinstance(z.get(key), str) and z[key] != value:
                    t[key] = polish(z[key], value)
                    done[0] += 1
                elif value in MANUAL:
                    t[key] = MANUAL[value]
                    done[1] += 1

    walk(en, zh, tw)
    json.dump(tw, open(paths['zh-tw'], 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
    print(f'{os.path.relpath(folder, APPS)}：補上 {done[0]} 句，自己翻 {done[1]} 句，換掉用語 {done[2]} 句')


for app in sorted(os.listdir(APPS)):
    for kind in ('main', 'mobile'):
        fill(os.path.join(APPS, app, kind, 'locale'))
