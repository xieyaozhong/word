// 在 Node 裡執行轉換器：啟動、轉一個檔案。
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const CODES = { docx: 0x41, docm: 0x46, dotx: 0x47, xlsx: 0x101, xlsm: 0x105, xltx: 0x106, pptx: 0x81, ppsx: 0x84, pptm: 0x85, potx: 0x86 };
export const EDITOR = 0x2000;
export const saveCode = (ext) => CODES[ext];

/** @param {(wasm: WebAssembly.Exports) => void} [init]  不要照平常的方式初始化，改成自己來 */
export async function start(script, module, { init } = {}) {
  const run = new Function('Module', 'require', '__filename', '__dirname', fs.readFileSync(script, 'utf8'));
  const x2t = { jobs: 0 };
  await new Promise((resolve, reject) => {
    x2t.Module = {
      noExitRuntime: true, print() {}, printErr() {}, onAbort: reject, onRuntimeInitialized: resolve,
      instantiateWasm(imports, done) {
        WebAssembly.instantiate(module, imports).then((instance) => {
          x2t.wasm = instance.exports;
          done(init ? { exports: { ...instance.exports, __wasm_call_ctors: () => init(instance.exports) } } : instance, module);
        }).catch(reject);
        return {};
      },
    };
    run(x2t.Module, createRequire(import.meta.url), script, path.dirname(script));
  });
  return x2t;
}

export function convert(x2t, from, files, to, code) {
  const { FS } = x2t.Module;
  const dir = `/job${++x2t.jobs}`;
  const makeDirs = (name) => name.split('/').slice(1).reduce((at, part) => {
    if (!FS.analyzePath(`${at}/${part}`).exists) FS.mkdir(`${at}/${part}`);
    return `${at}/${part}`;
  }, '');
  const list = (at) => FS.readdir(at).filter((name) => name !== '.' && name !== '..');
  const remove = (at) => {
    if (!FS.isDir(FS.stat(at).mode)) return FS.unlink(at);
    for (const name of list(at)) remove(`${at}/${name}`);
    FS.rmdir(at);
  };
  for (const name of ['in/media', 'out/media', 'temp']) makeDirs(`${dir}/${name}`);
  for (const [name, data] of Object.entries(files)) FS.writeFile(`${dir}/in/${name}`, data);
  FS.writeFile(`${dir}/task.xml`, `<?xml version="1.0" encoding="utf-8"?><TaskQueueDataConvert xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:xsd="http://www.w3.org/2001/XMLSchema">`
    + `<m_sFileFrom>${dir}/in/${from}</m_sFileFrom><m_sFileTo>${dir}/out/${to}</m_sFileTo><m_nFormatTo>${code}</m_nFormatTo><m_bIsNoBase64>true</m_bIsNoBase64>`
    + `<m_nLcid>1028</m_nLcid><m_nCsvTxtEncoding>46</m_nCsvTxtEncoding><m_nCsvDelimiter>4</m_nCsvDelimiter><m_sTempDir>${dir}/temp</m_sTempDir></TaskQueueDataConvert>`);
  const exitCode = x2t.Module.ccall('main1', 'number', ['string'], [`${dir}/task.xml`]);
  const result = {};
  if (exitCode === 0 && FS.analyzePath(`${dir}/out/${to}`).exists) {
    result[to] = FS.readFile(`${dir}/out/${to}`);
    for (const name of list(`${dir}/out/media`)) result[`media/${name}`] = FS.readFile(`${dir}/out/media/${name}`);
  }
  remove(dir);
  return { exitCode, files: result };
}
