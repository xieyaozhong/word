#!/usr/bin/env node
// 把空白檔案和範本先轉成編輯器自己的格式（templates/*.bin.gz），開新檔案時就不用等轉換器。
//
//   node tools/templates/ready.mjs
//
// 改了 templates/ 裡的檔案，或轉換器升級之後，都要再跑一次。需要 Node 22 以上。
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { EDITOR, convert, start } from '../x2t/lite/run.mjs';

const root = path.resolve(import.meta.dirname, '../..');
const [engine] = fs.readdirSync(path.join(root, 'engine'));
const x2t = path.join(root, 'engine', engine, 'x2t');
const module = await WebAssembly.compile(zlib.gunzipSync(fs.readFileSync(path.join(x2t, 'x2t.wasm.gz'))));
const converter = await start(path.join(x2t, 'x2t.js'), module);

const folder = path.join(root, 'templates');
for (const file of fs.readdirSync(folder).filter((name) => /\.(docx|xlsx|pptx)$/.test(name))) {
  const from = `origin${path.extname(file)}`;
  const { exitCode, files } = convert(converter, from, { [from]: fs.readFileSync(path.join(folder, file)) }, 'Editor.bin', EDITOR);
  const names = Object.keys(files);
  if (exitCode !== 0 || names.length !== 1) throw new Error(`${file} 轉不過去，或裡面有圖片（還不支援）：${exitCode} ${names}`);
  const packed = zlib.gzipSync(files['Editor.bin'], { level: 9 });
  fs.writeFileSync(path.join(folder, `${file}.bin.gz`), packed);
  console.log(`${file}：${(packed.length / 1024).toFixed(1)} KB`);
}
process.exit(0);
