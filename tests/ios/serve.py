#!/usr/bin/env python3
"""測試用的網站：和 tests/serve.py 一樣，另外放進 probe.js，把網頁送回來的紀錄寫成檔案。"""
import functools, http.server, json, os, sys, threading, time
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT, LOG = sys.argv[1], open(sys.argv[2], 'a', buffering=1, encoding='utf-8')
STATE, ORDER, OFFLINE, LOCK = os.path.join(os.path.dirname(os.path.abspath(sys.argv[2])), 'state.json'), 0, False, threading.Lock()

class Handler(http.server.SimpleHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, '.js': 'text/javascript', '.wasm': 'application/wasm', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml'}
    def translate_path(self, path):
        path = path.split('?', 1)[0]
        return super().translate_path(path[5:] or '/') if path.startswith('/word/') else '/nowhere'
    def do_GET(self):
        path = self.path.split('?', 1)[0]
        if OFFLINE: # 假裝沒有網路：不回答，直接斷線
            LOG.write(f'{time.strftime("%H:%M:%S")} 離線時想抓 {path}\n'); self.close_connection = True; return
        if path in ('/word/', '/word/index.html'):
            body, kind = open(f'{ROOT}/index.html', encoding='utf-8').read().replace('<head>', '<head><script>' + open(f'{HERE}/probe.js', encoding='utf-8').read() + '</script>', 1).encode(), 'text/html; charset=utf-8'
            self.send_response(200); self.send_header('Content-Type', kind); self.send_header('Content-Length', str(len(body))); self.end_headers(); return self.wfile.write(body)
        super().do_GET()
    def do_POST(self):
        global ORDER, OFFLINE
        text = self.rfile.read(int(self.headers.get('Content-Length', 0))).decode('utf8', 'replace')
        self.send_response(204); self.send_header('Content-Length', '0'); self.end_headers()
        if self.path.endswith('__stop'): OFFLINE = True; LOG.write(f'---- {time.strftime("%H:%M:%S")} 關掉網站 ----\n')
        elif self.path.endswith('__state'):
            with LOCK:
                order = json.loads(text)['order']
                if order > ORDER:
                    ORDER = order
                    with open(STATE + '.new', 'w', encoding='utf-8') as f: f.write(text)
                    os.replace(STATE + '.new', STATE)
        else: LOG.write(text + '\n')
    def log_message(self, *_): pass
http.server.ThreadingHTTPServer(('127.0.0.1', 8811), functools.partial(Handler, directory=ROOT)).serve_forever()
