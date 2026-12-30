#!/usr/bin/env node
// 從完整的 x2t 做出兩個載入比較快的版本，並用大量檔案驗算。
//
//   node --max-old-space-size=8000 make.mjs <放 x2t.js 和 x2t.wasm.gz 的目錄> <範例檔案目錄> <輸出目錄>
//
// 輸出：x2t.wasm.gz（全部功能）、x2t-lite.wasm.gz（只有 docx、xlsx、pptx、csv、txt 的開和存）。
// 作法寫在 README.md。需要 Node 22 以上（用到 WebAssembly 的第二塊記憶體）。
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { createHash } from 'node:crypto';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { ID, addExports, build, change, codeSection, codeStart, dataSection, exported, functionTable, functions, importedFunctions, parse, section, sleb, stackPointer, uleb, walk, withMemory } from './wasm.mjs';
import { EDITOR, convert, saveCode, start } from './run.mjs';

const FAST = /\.(docx|docm|dotx|xlsx|xlsm|xltx|pptx|pptm|ppsx|potx|csv|txt)$/i;
const OTHER = /\.(doc|dot|xls|xlt|ppt|pps|odt|ods|odp|rtf|xlsb|html?|epub|fb2)$/i;
const BIGGEST = 2.5e6; // 太大的檔案跳過，只是比較慢
const STACK = 8 * 1048576; // tools/x2t/build.sh 的 STACK_SIZE
const REACH = 64; // 往前看多遠（16 個位元組一格）：1 KB

if (isMainThread) await main();
else await work();

// ------------------------------------------------------------------ 一個執行緒：把檔案轉過去、存回去

async function work() {
  const { script, modules, mode } = workerData; // mode：profile 記下用到的函式、compare 比較兩個版本
  const boxes = [];
  const used = () => {
    const marks = new Uint8Array(boxes[0].wasm.wenfang_marks.buffer);
    const list = [];
    for (let i = 0; i < marks.length; i++) if (marks[i]) list.push(i);
    marks.fill(0);
    return Uint32Array.from(list);
  };
  const boot = async (i) => {
    boxes[i] = await start(script, modules[i]);
    if (mode === 'profile') used(); // 啟動時用到的不算
  };
  for (let i = 0; i < modules.length; i++) await boot(i);
  const print = ({ exitCode, files }) => `${exitCode} ${Object.keys(files).sort().map((name) => name + createHash('sha1').update(timeless(files[name])).digest('hex').slice(0, 12)).join(' ')}`;

  async function step(from, files, to, code, report) {
    let first;
    try {
      first = convert(boxes[0], from, files, to, code);
    } catch {
      await boot(0);
      report.push('當掉');
      return null;
    }
    if (mode === 'profile') return first;
    let second;
    try {
      second = convert(boxes[1], from, files, to, code);
    } catch (error) {
      report.push(error instanceof WebAssembly.RuntimeError ? '沒有這個功能' : `出錯 ${error}`);
      await boot(1);
      return first;
    }
    report.push(print(first) === print(second) ? '一樣' : '不同');
    return first;
  }

  parentPort.on('message', async (file) => {
    const data = fs.readFileSync(file);
    const ext = file.split('.').pop().toLowerCase();
    const report = [];
    if (workerData.fresh) {
      for (let i = 0; i < modules.length; i++) await boot(i);
      if (modules[0] === modules[1]) convert(boxes[1], 'origin.txt', { 'origin.txt': Buffer.from('先轉過別的檔案') }, 'Editor.bin', EDITOR); // 自己和自己比：讓其中一個有前一個檔案
    }
    if (data.length <= BIGGEST) {
      const opened = await step(`origin.${ext}`, { [`origin.${ext}`]: data }, 'Editor.bin', EDITOR, report);
      const target = saveCode(ext) ? ext : { csv: 'xlsx', txt: 'docx', doc: 'docx', xls: 'xlsx', ppt: 'pptx' }[ext];
      if (opened?.files['Editor.bin'] && target) await step('Editor.bin', opened.files, `output.${target}`, saveCode(target), report);
    }
    parentPort.postMessage(mode === 'profile' ? { used: used() } : { report });
  });
  parentPort.postMessage({ ready: true });
}

/** docx、xlsx、pptx 是 zip，每個檔案都寫著時間：比較之前先清掉。 */
function timeless(data) {
  if (data[0] !== 0x50 || data[1] !== 0x4b) return data;
  const copy = Buffer.from(data);
  for (const [mark, at] of [['PK\x03\x04', 10], ['PK\x01\x02', 12]]) for (let from = 0; (from = copy.indexOf(mark, from, 'latin1')) >= 0; from++) copy.fill(0, from + at, from + at + 4);
  return copy;
}

/** 用兩個執行緒跑完所有檔案；有的檔案會讓轉換器停不下來，等 40 秒就跳過。 */
async function each(files, data, onResult) {
  let next = 0;
  await Promise.all([0, 1].map(async () => {
    let worker;
    let wake;
    const wait = () => new Promise((resolve) => (wake = resolve));
    const boot = async () => {
      worker = new Worker(new URL(import.meta.url), { workerData: data, resourceLimits: { maxOldGenerationSizeMb: 4000 } });
      worker.on('message', (message) => wake(message));
      worker.on('error', (error) => wake({ error }));
      const { error } = await wait();
      if (error) throw error;
    };
    await boot();
    while (next < files.length) {
      const file = files[next++];
      const answer = wait();
      worker.postMessage(file);
      const timer = setTimeout(() => wake({ stuck: true }), 40000);
      const result = await answer;
      clearTimeout(timer);
      onResult(file, result);
      if (!result.stuck && !result.error) continue;
      await worker.terminate();
      await boot();
    }
    await worker.terminate();
  }));
}

// ------------------------------------------------------------------ 主程式

async function main() {
  const [, , source, docs, out] = process.argv;
  if (!out) throw new Error('用法：node make.mjs <x2t 目錄> <範例檔案目錄> <輸出目錄>');
  const script = path.resolve(source, 'x2t.js');
  const original = zlib.gunzipSync(fs.readFileSync(path.join(source, 'x2t.wasm.gz')));
  const sections = parse(original);
  const code = functions(sections);
  const names = importedFunctions(sections);
  const imports = names.length;
  const all = fs.readdirSync(docs, { recursive: true, withFileTypes: true }).filter((one) => one.isFile()).map((one) => path.join(one.parentPath, one.name)).sort();
  const fast = all.filter((name) => FAST.test(name));
  const other = all.filter((name) => OTHER.test(name));
  console.log(`轉換器有 ${code.length} 個函式。範例：${fast.length} 個常用格式，${other.length} 個其他格式`);

  // 1. 哪些函式會用到：在每個函式開頭記一筆，把範例檔案全部轉一遍
  const used = new Uint8Array(code.length);
  const marked = build(change(sections, {
    [ID.memory]: (body) => Buffer.concat([Buffer.from([2]), body.subarray(1), Buffer.from([0, ...uleb(Math.ceil(code.length / 65536))])]),
    [ID.export]: (body) => addExports(body, [['wenfang_marks', 2, 1]]),
    [ID.code]: () => codeSection(code.map((body, i) => {
      const at = codeStart(body);
      return Buffer.concat([body.subarray(0, at), Buffer.from([0x41, ...sleb(i), 0x41, 1, 0x3a, 0x40, 1, 0]), body.subarray(at)]);
    })),
  }));
  await each(fast, { script, modules: [await WebAssembly.compile(marked)], mode: 'profile' }, (file, result) => {
    for (const i of result.used ?? []) used[i] = 1;
  });
  const keep = new Set([...used.keys()].filter((i) => used[i]));
  const ran = keep.size;
  // 範例沒跑到、但和用到的函式只差兩步的也留著，少一點「缺功能」
  let edge = [...keep];
  for (let depth = 0; depth < 2; depth++) {
    const more = new Set();
    for (const i of edge) walk(code[i], { call: (index) => index >= imports && code[index - imports].length < 8000 && !keep.has(index - imports) && more.add(index - imports) });
    for (const i of more) keep.add(i);
    edge = [...more];
  }
  console.log(`常用格式用到 ${ran} 個函式，加上鄰近的留下 ${keep.size} 個`);

  // 2. 啟動時要跑三千多個初始化函式。先跑好，把記憶體存成快照；精簡版只跑用得到的
  const constructors = exported(sections, '__wasm_call_ctors') - imports;
  const inits = [];
  walk(code[constructors], { call: (index) => inits.push(index - imports) });
  const embedded = inits.filter((i) => callsImport(code[i], names, '_emscripten_fs_load_embedded_files'));
  if (embedded.length !== 1) throw new Error('找不到放編碼對照表的初始化函式');
  const opened = await WebAssembly.compile(build(change(sections, { [ID.export]: (body) => addExports(body, inits.map((i, k) => [`init${k}`, 0, i + imports])) })));
  const isEmbedded = (k) => inits[k] === embedded[0];
  const { needed, traps } = await neededInits({ script, opened, inits, code, keep, sections, constructors, imports });
  const everything = await snapshot(script, opened, inits, (k) => !isEmbedded(k));
  const some = await snapshot(script, opened, inits, (k) => needed.has(k) && !isEmbedded(k));
  for (const at of traps(isEmbedded)) some.writeUInt32LE(0xffffffff, at);
  console.log(`初始化函式 ${inits.length} 個，精簡版要跑 ${needed.size} 個`);

  // 3. 組起來
  const stop = Buffer.from([0, 0x00, 0x0b]); // unreachable：精簡版沒有的功能，停下來，換完整版重做
  const begin = Buffer.from([0, 0x10, ...uleb(embedded[0] + imports), 0x0b]); // 啟動時只剩這一個：把編碼資料放進檔案系統
  // 完整版：只有啟動時用一次的初始化函式不用再留著
  const spent = new Set(inits);
  spent.delete(embedded[0]);
  for (const index of functionTable(sections).values()) spent.delete(index - imports);
  code.forEach((body, i) => i !== constructors && walk(body, { call: (index) => spent.delete(index - imports) }));
  const full = assemble(sections, everything, code.map((body, i) => (i === constructors ? begin : spent.has(i) ? stop : body)));
  keep.delete(encodingGate(sections, some, code, imports));
  const lite = assemble(sections, trim(some, sections, keep, code), code.map((body, i) => (i === constructors ? begin : i === embedded[0] || keep.has(i) ? body : stop)));
  fs.mkdirSync(out, { recursive: true });
  for (const [name, data] of [['x2t.wasm', full], ['x2t-lite.wasm', lite]]) {
    const packed = zlib.gzipSync(data, { level: 9 });
    fs.writeFileSync(path.join(out, `${name}.gz`), packed);
    console.log(`${name}：${(data.length / 1e6).toFixed(1)} MB，壓縮後 ${(packed.length / 1e6).toFixed(2)} MB`);
  }
  fs.copyFileSync(script, path.join(out, 'x2t.js'));

  // 4. 驗算：和原本的一個一個比
  const modules = await Promise.all([original, full, lite].map((data) => WebAssembly.compile(data)));
  await verify('精簡版', fast, { script, modules: [modules[0], modules[2]], mode: 'compare' });
  await verify('完整版', [...other, ...fast.filter((_, i) => i % 5 === 0)], { script, modules: [modules[0], modules[1]], mode: 'compare' });
  process.exit(0);
}

function callsImport(body, names, name) {
  let found = false;
  walk(body, { call: (index) => names[index] === name && (found = true) });
  return found;
}

/** 只跑挑選的初始化函式，傳回當時的記憶體。 */
async function snapshot(script, opened, inits, wanted) {
  const { wasm } = await start(script, opened, { init: (exports) => inits.forEach((_, k) => wanted(k) && exports[`init${k}`]()) });
  return Buffer.from(wasm.memory.buffer);
}

/**
 * 精簡版要跑哪些初始化函式。一個一個跑，記下各自寫了哪些全域變數；
 * 留下的函式、啟動用的函式、資料裡的指標提到那些位址（或前面一點：可能是同一個結構的開頭），就要跑。
 *
 * 沒跑的，它們的全域變數填 0xffffffff：萬一還是有人用，指標指到記憶體外面，會停下來換完整版，不會默默轉錯。
 */
async function neededInits({ script, opened, inits, code, keep, sections, constructors, imports }) {
  const PAGE = 65536;
  const end = stackPointer(sections) - STACK;
  const pristine = Buffer.from((await start(script, opened, { init() {} })).wasm.memory.buffer).subarray(0, end);
  const after = (await snapshot(script, opened, inits, () => true)).subarray(0, end);
  const pages = [];
  for (let at = 0; at < end; at += PAGE) if (Buffer.compare(pristine.subarray(at, at + PAGE), after.subarray(at, at + PAGE))) pages.push(at);

  const writes = inits.map(() => []);
  const writers = new Map();
  await start(script, opened, {
    init(exports) {
      const before = pages.map((at) => Buffer.from(pristine.subarray(at, at + PAGE)));
      inits.forEach((_, k) => {
        exports[`init${k}`]();
        const memory = Buffer.from(exports.memory.buffer);
        pages.forEach((at, i) => {
          const now = memory.subarray(at, Math.min(at + PAGE, end));
          if (!Buffer.compare(before[i], now)) return;
          for (let j = 0; j < now.length; j += 4) {
            if (before[i].readUInt32LE(j) === now.readUInt32LE(j)) continue;
            writes[k].push(at + j);
            writers.set(at + j, (writers.get(at + j) ?? 0) + 1);
          }
          now.copy(before[i]);
        });
      });
    },
  });
  // 很多個都會寫的是共用的帳本（配置記憶體等），不算誰的
  const owner = new Map();
  writes.forEach((list, k) => list.forEach((at) => {
    if (writers.get(at) > 3) return;
    const cell = Math.floor(at / 16);
    for (let near = cell - REACH; near <= cell; near++) (owner.get(near) ?? owner.set(near, new Map()).get(near)).set(k, Math.min(cell - near, owner.get(near).get(k) ?? REACH));
  }));

  const needed = new Set();
  const todo = [];
  const mention = (address, reach = REACH) => owner.get(Math.floor(address / 16))?.forEach((distance, k) => {
    if (distance > reach || needed.has(k)) return;
    needed.add(k);
    todo.push(k);
  });
  const scan = (body, reach) => walk(body, { number: (value) => mention(value, reach), offset: (value) => mention(value, reach) });
  const started = await startupFunctions(script, opened, sections, code, inits, constructors, imports);
  for (const i of new Set([...keep, ...started])) scan(code[i]);
  const words = new Uint32Array(pristine.buffer, 0, end >> 2);
  for (let i = 256; i < words.length; i++) if (words[i] >= 1024 && words[i] < end) mention(words[i], 1);
  while (todo.length) scan(code[inits[todo.pop()]], 1); // 初始化函式直接寫位址，不用往前看那麼遠
  const traps = (except) => writes.flatMap((list, k) => (needed.has(k) || except(k) ? [] : list.filter((at) => writers.get(at) <= 3)));
  return { needed, traps };
}

/** 初始化函式會叫到的其他函式（直接叫的，全部展開）。 */
async function startupFunctions(script, opened, sections, code, inits, constructors, imports) {
  const isInit = new Set([...inits, constructors]);
  const found = new Set();
  const todo = [...inits];
  while (todo.length) {
    walk(code[todo.pop()], {
      call(index) {
        const i = index - imports;
        if (i < 0 || isInit.has(i) || found.has(i)) return;
        found.add(i);
        todo.push(i);
      },
    });
  }
  return found;
}

/**
 * 精簡版沒有各國編碼的對照表（.cnv），要用到時得停下來換完整版。
 *
 * ICU 找對照表的時候，先在資料包的目錄裡找名稱，找到了就問 isCnvAcceptable 可不可以用。精簡版的目錄還在，
 * 所以：名稱不存在的，和完整版一樣說找不到；名稱存在的，會叫到這個函式，停下來。這裡把它找出來。
 */
function encodingGate(sections, memory, code, imports) {
  const numbers = (body) => {
    const list = [];
    walk(body, { number: (value) => list.push(value) });
    return list;
  };
  // 載入對照表的函式（createConverterFromFile）：唯一提到副檔名「cnv」的那一個
  const icu = memory.indexOf('icudt68l/cnvalias.icu\0');
  const places = new Set();
  for (let at = 0; (at = memory.indexOf('\0cnv\0', at)) >= 0; at++) if (Math.abs(at - icu) > 100) places.add(at + 1);
  const loaders = code.filter((body) => numbers(body).some((value) => places.has(value)));
  // 它把 isCnvAcceptable 當參數傳出去：在函式表裡，外面包了一層；特徵是逐字比對「cnvt」
  const table = functionTable(sections);
  const found = new Set();
  for (const value of loaders.flatMap(numbers)) {
    const wrapper = table.get(value);
    if (wrapper >= imports) walk(code[wrapper - imports], { call: (index) => index >= imports && numbers(code[index - imports]).join().includes('99,110,118,116') && found.add(index - imports) });
  }
  if (loaders.length !== 1 || found.size !== 1) throw new Error(`找不到載入編碼對照表的函式：${loaders.length} ${[...found]}`);
  return [...found][0];
}

/** 清掉精簡版用不到的大塊資料：各國編碼的對照表、PDF 的標準字型、brotli 字典。清成 0 就不佔下載量。 */
function trim(memory, sections, keep, code) {
  const result = Buffer.from(memory);
  const end = stackPointer(sections) - STACK;
  const ranges = [];

  // ICU 的資料包：開頭是目錄，寫著每一項的名稱和位置。只留下不是對照表的（編碼的名稱、正規化）
  const name = result.indexOf('/icu/icudt68l.dat\0');
  const pointer = Buffer.alloc(4);
  pointer.writeUInt32LE(name);
  const entry = result.indexOf(pointer); // _emscripten_fs_load_embedded_files 的清單：檔名、大小、位置
  const [size, at] = [result.readUInt32LE(entry + 4), result.readUInt32LE(entry + 8)];
  if (name < 0 || entry < 0 || result[at + 2] !== 0xda || result[at + 3] !== 0x27) throw new Error('找不到 ICU 的資料');
  const pack = Buffer.from(result.subarray(at, at + size));
  const small = repack(pack);
  result.fill(0, at, at + size);
  small.copy(result, at);
  result.writeUInt32LE(small.length, entry + 4);

  // PDF 的標準字型：PFB 格式，一段一段寫著長度
  for (let from = 0; (from = result.indexOf('%!PS-AdobeFont-1.0: ', from)) >= 0; from++) {
    let next = from - 6;
    while (result[next] === 0x80 && result[next + 1] < 3) next += 6 + result.readUInt32LE(next + 2);
    if (result[next] !== 0x80 || result[next + 1] !== 3) throw new Error('標準字型的格式不對');
    ranges.push([from - 6, next + 2]);
  }
  const words = result.indexOf('timedownlifeleft');
  if (createHash('sha256').update(result.subarray(words, words + 122784)).digest('hex') !== '20e42eb1b511c21806d4d227d07e5dd06877d8ce7b3a817f378f313653f35c70') throw new Error('brotli 字典不對');
  ranges.push([words, words + 122784]);

  // 留下的函式都沒有直接提到這些資料的開頭
  const heads = new Set(ranges.map(([from]) => from));
  for (const i of keep) walk(code[i], { number: (value) => { if (heads.has(value)) throw new Error(`函式 ${i} 會用到 ${value} 的資料`); } });
  for (const [from, to] of ranges) {
    if (to > end) throw new Error('資料不在全域變數區');
    result.fill(0, from, to);
  }
  console.log(`精簡版的編碼資料 ${(size / 1e6).toFixed(1)} MB → ${(small.length / 1e6).toFixed(2)} MB，另外去掉 ${ranges.length} 塊資料，${(ranges.reduce((sum, [from, to]) => sum + to - from, 0) / 1e6).toFixed(1)} MB`);
  return result;
}

/** 重做一個 ICU 資料包：目錄不變，但所有的對照表（.cnv）都指到同一個空的。 */
function repack(pack) {
  const base = pack.readUInt16LE(0);
  const count = pack.readUInt32LE(base);
  const text = (at) => pack.toString('latin1', at, pack.indexOf(0, at));
  const items = Array.from({ length: count }, (_, i) => ({ name: text(base + pack.readUInt32LE(base + 4 + i * 8)), at: base + pack.readUInt32LE(base + 8 + i * 8) }));
  items.forEach((item, i) => { item.data = pack.subarray(item.at, items[i + 1]?.at ?? pack.length); });
  const align = (n) => Math.ceil(n / 16) * 16;
  const first = items[0].at;
  const parts = [Buffer.from(pack.subarray(0, first))]; // 檔頭、目錄、名稱
  let at = align(first);
  parts.push(Buffer.alloc(at - first));
  const add = (data) => {
    const place = at;
    parts.push(data, Buffer.alloc(align(data.length) - data.length));
    at += align(data.length);
    return place;
  };
  const table = items.find(({ name }) => name.endsWith('.cnv')).data;
  const empty = add(Buffer.from(table.subarray(0, table.readUInt16LE(0)))); // 只有檔頭，ICU 才認得是對照表
  items.forEach(({ name, data }, i) => parts[0].writeUInt32LE((name.endsWith('.cnv') ? empty : add(data)) - base, base + 8 + i * 8));
  return Buffer.concat(parts);
}

function assemble(sections, memory, code) {
  const data = dataSection(memory);
  return build(change(sections, {
    [ID.memory]: (body) => withMemory(body, memory.length / 65536),
    [ID.dataCount]: () => Buffer.from(uleb(data.count)),
    [ID.data]: () => data.body,
    [ID.code]: () => codeSection(code),
  }));
}

async function verify(name, files, data) {
  const results = new Map();
  await each(files, data, (file, { report }) => results.set(file, report ?? ['停不下來']));
  // 有的結果會受前一個檔案影響，有的每次都有隨機編號。不同的再用剛啟動的轉換器各轉一次；
  // 還是不同，就讓原本的版本和自己比，它自己也會變的不算。
  const odd = [...results].filter(([, report]) => report.includes('不同')).map(([file]) => file);
  const retry = async (list, options) => {
    const different = [];
    await each(list, { ...data, ...options, fresh: true }, (file, { report }) => report?.includes('不同') && different.push(file));
    return different;
  };
  const suspects = await retry(odd);
  const unstable = new Set(await retry(suspects, { modules: [data.modules[0], data.modules[0]] }));
  const wrong = suspects.filter((file) => !unstable.has(file));
  const count = {};
  for (const report of results.values()) for (const one of report) count[one] = (count[one] ?? 0) + 1;
  console.log(`${name}：${files.length} 個檔案`, count, `；不同的 ${odd.length} 個裡，${odd.length - suspects.length} 個重新啟動後就一樣，${unstable.size} 個是原本就每次不同，真的不同 ${wrong.length} 個`);
  for (const file of wrong) console.log(`  ✗ ${file}`);
  // 完整版不該停下來；原本的版本連續轉很多檔案，記憶體用完時也會
  if (name === '完整版') for (const [file, report] of results) if (report.includes('沒有這個功能')) console.log(`  ！停下來了：${file}`);
}
