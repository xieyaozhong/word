#!/usr/bin/env python3
"""對編輯引擎的檔案做的修改，全部集中在這裡。

  patch.py <引擎目錄> <tools/engine 目錄>

1. socket.io 用戶端換成本機版本（socket-shim.js），編輯器不連任何伺服器。
2. 每個編輯器頁面接上 editor.css 和 editor.js，換掉視窗標題和小圖示；不註冊它自己的 service worker（由 sw.js 統一處理）。
3. 拼字檢查略過中日韓文字：它們會被拿去查英文字典，整篇都是紅線。
4. 程式檔照順序執行；Mac app 的列印改用系統的列印視窗。
5. 字型清單顯示中文名稱。
6. 觸控的簡報編輯器：選了字就跳出選單。
7. 合併列印：段落樣式裡的項目符號也要一起複製，不然文件裡用了「清單項目符號」樣式就會出錯。
"""
import glob, os, re, shutil, sys

ENGINE, HERE = sys.argv[1:3]
NOTE = '<!-- 2026-12-29：這是修改過的版本，以 Ascensio System SIA 的 ONLYOFFICE 為基礎；修改內容見 tools/engine/patch.py -->'

shutil.copy(f'{HERE}/socket-shim.js', f'{ENGINE}/web-apps/vendor/socketio/socket.io.min.js')
shutil.copy(f'{HERE}/editor.css', f'{ENGINE}/wenfang.css')
shutil.copy(f'{HERE}/editor.js', f'{ENGINE}/wenfang.js')

def replace(path, old, new, count=1):
    """改一處；找不到就停下來，免得引擎更新後默默失效。"""
    text = open(path, encoding='utf-8').read()
    assert text.count(old) == count, f'{path}：預期有 {count} 處，實際 {text.count(old)} 處：{old[:80]}'
    open(path, 'w', encoding='utf-8').write(text.replace(old, new))


replace(f'{ENGINE}/sdkjs/common/spell/spell/spell.js',
        'data.usrCorrect[i]=1==Module._Spellchecker_Spell(this.engine,word)?true:false',
        r'data.usrCorrect[i]=/[\u2e80-\u9fff\uac00-\ud7ff\ud840-\ud88f\uf900-\ufaff\uff00-\uffef]/.test(data.usrWords[i])||1==Module._Spellchecker_Spell(this.engine,word)')

# CDocument.Get_MailMergedDocument：新文件的編號表清空後，先放進原本的編號（樣式還指著它們）
path = f'{ENGINE}/sdkjs/word/sdk-all.js'
text = open(path, encoding='utf-8').read()
found = re.findall(r'(\w)\.(\w+)=this\.\2\.\w+\(\);(\1\.(\w+)\.\w+\(\);)(?=\1\.\w+=this\.\w+;.{0,400}?var (\w)=this\.\4\.\w+\(\1\.\4\);\1\.\4\.(\w+)\(\5\.(\w+)\);\1\.\4\.(\w+)\(\5\.(\w+)\);)', text, re.S)
assert len(found) == 1, found
new, _, clear, numbering, _, add_abstract, abstract, add_nums, nums = found[0]
assert text.count(clear) == 1, clear
open(path, 'w', encoding='utf-8').write(text.replace(clear, f'{clear}{new}.{numbering}.{add_abstract}(this.{numbering}.{abstract});{new}.{numbering}.{add_nums}(this.{numbering}.{nums});'))

# 觸控的簡報編輯器：用手指選了字，要跳出剪下、複製的選單。原本用選取範圍的寬度判斷，
# 但簡報的寬度常常是 0；改成看是不是真的選了字。
path = f'{ENGINE}/sdkjs/slide/sdk-all.js'
text = open(path, encoding='utf-8').read()
text, found = re.subn(r'(!(\w+)\.(\w+)\(\)&&0<(\w+)&&\(\w+=AscCommon\.\w+\.\w+\);\(\4=this\.\w+\.\w+\(\)\)&&\4\.(\w+)&&\4\.(\w+)&&)'
                      r'1E-4<Math\.abs\(\4\.\5\.(\w+)-\4\.\6\.\7\)&&1E-4<Math\.abs\(\4\.\5\.(\w+)\)&&1E-4<Math\.abs\(\4\.\6\.\8\)&&', r'\1\2.\3()&&', text)
assert found == 1, found
open(path, 'w', encoding='utf-8').write(text)

# 編輯器由一百多個小程式檔組成，有些沒寫明需要別的檔先執行，先到先跑偶爾會出錯。
# 改成同時下載、照要求的順序執行。
replace(f'{ENGINE}/web-apps/vendor/requirejs/require.js', 'node.async = true;', 'node.async = false;')

# 字型清單用中文名稱（標楷體，不是 DFKai-SB）
replace(f'{ENGINE}/web-apps/apps/common/main/lib/component/ComboBoxFonts.js', '/^(zh|ja|ko)$/i', '/^(zh(-tw)?|ja|ko)$/i')

replace(f'{ENGINE}/web-apps/apps/presentationeditor/main/index.reporter.html', "presenter = '演示者视图'", "presenter = '簡報者檢視'")

# Mac app 用 macOS 的列印視窗（app/main.js 的 wenfangPrint）；瀏覽器照舊
for app in ('documenteditor', 'spreadsheeteditor', 'presentationeditor', 'pdfeditor', 'visioeditor'):
    replace(f'{ENGINE}/web-apps/apps/{app}/main/app/controller/Main.js', 'onPrintUrl: function(url) {', 'onPrintUrl: function(url) {\n                if (parent.wenfangPrint) return void parent.wenfangPrint(url);')

pages = glob.glob(f'{ENGINE}/web-apps/apps/*/main/index*.html') + glob.glob(f'{ENGINE}/web-apps/apps/*/mobile/index.html') + glob.glob(f'{ENGINE}/web-apps/apps/common/index.html')
for page in sorted(pages):
    html = open(page, encoding='utf-8').read()
    up = os.path.relpath(ENGINE, os.path.dirname(page))
    html, titles = re.subn(r'<title>[^<]*</title>', '<title>文房</title>', html, count=1)
    html = re.sub(r'<link rel="(?:shortcut )?icon"[^>]*>', f'<link rel="icon" href="{up}/../../icons/icon.svg">', html, count=1)
    if page.endswith('/main/index.html'):
        html, workers = re.subn(r'(\+function registerServiceWorker\(\)\{if\()', r'\1false&&', html)
        assert workers == 1, page
    html, heads = re.subn(r'<head>', f'<head>\n<script src="{up}/wenfang.js"></script>', html, count=1)
    assert heads == 1, page
    # app.css 是非同步載入的；我們的要排在它後面才蓋得過去
    link = f'{NOTE}\n<link rel="stylesheet" href="{up}/wenfang.css">\n'
    last = [m.end() for m in re.finditer(r'<link rel="stylesheet"[^>]*>', html)]
    at = last[-1] if last else html.index('</head>')
    html = html[:at] + '\n' + link + html[at:]
    open(page, 'w', encoding='utf-8').write(html)
    print(f"{os.path.relpath(page, ENGINE)}：{'已換標題' if titles else '沒有標題'}")
