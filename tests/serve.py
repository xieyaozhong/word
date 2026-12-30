#!/usr/bin/env python3
"""在自己的電腦上打開網頁版：python3 tests/serve.py，然後開 http://127.0.0.1:8811/word/"""
import functools, http.server, os, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


class Handler(http.server.SimpleHTTPRequestHandler):
    """和 GitHub Pages 一樣，網站放在 /word/ 底下。"""
    protocol_version = 'HTTP/1.1'
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, '.js': 'text/javascript', '.wasm': 'application/wasm', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml'}

    def translate_path(self, path):
        path = path.split('?', 1)[0]
        return super().translate_path(path[5:] or '/') if path.startswith('/word/') else '/nowhere'

    def log_message(self, *_):
        pass


if __name__ == '__main__':
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8811
    print(f'http://127.0.0.1:{port}/word/')
    http.server.ThreadingHTTPServer(('127.0.0.1', port), functools.partial(Handler, directory=ROOT)).serve_forever()
