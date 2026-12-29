// 讀寫檔案。

const { app } = require('electron');
const { execFile } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');

// ---------------------------------------------------- 使用者給過權限的檔案

const listFile = () => path.join(app.getPath('userData'), 'files.json');
const allowed = new Set();
let saving = Promise.resolve();

async function load() {
  try {
    for (const item of JSON.parse(await fs.readFile(listFile(), 'utf8'))) allowed.add(item);
  } catch { /* 第一次使用 */ }
}

function allow(file) {
  allowed.delete(file);
  allowed.add(file); // 最近用過的排在最後
  while (allowed.size > 300) allowed.delete(allowed.values().next().value);
  saving = saving.then(() => fs.writeFile(listFile(), JSON.stringify([...allowed]))).catch(() => {});
}

function check(file) {
  if (typeof file !== 'string' || !allowed.has(file)) throw Object.assign(new Error('沒有這個檔案的權限'), { name: 'NotAllowedError' });
}

// ------------------------------------------------------------------ 讀寫

const stampOf = ({ mtimeMs, size }) => `${Math.round(mtimeMs)}-${size}`;

async function read(file) {
  check(file);
  const data = await fs.readFile(file);
  return { name: path.basename(file), path: file, data, stamp: stampOf(await fs.stat(file)) };
}

/** 開啟之後，檔案有沒有被別的程式改過。 */
async function changed(file, stamp) {
  check(file);
  if (!stamp) return false;
  try {
    return stampOf(await fs.stat(file)) !== stamp;
  } catch {
    return false; // 不見了：存檔會重新建立
  }
}

/**
 * 寫回檔案。直接寫進原來的檔案，Finder 的標籤、權限和捷徑才會留著；
 * 寫到一半失敗（磁碟滿了、隨身碟拔掉）時，把原本的內容放回去。
 */
async function write(file, data) {
  check(file);
  const old = await fs.readFile(file).catch(() => null);
  if (old) {
    const safe = path.join(app.getPath('userData'), 'writing');
    await fs.mkdir(safe, { recursive: true });
    const copy = path.join(safe, `${crypto.randomUUID()}${path.extname(file)}`);
    await fs.writeFile(copy, old);
    try {
      await put(file, data);
    } catch (error) {
      await put(file, old).catch(() => { throw Object.assign(error, { reason: `原來的內容放在 ${copy}。` }); });
      await fs.unlink(copy).catch(() => {});
      throw error;
    }
    await fs.unlink(copy).catch(() => {});
  } else {
    await put(file, data);
  }
  return stampOf(await fs.stat(file));
}

async function put(file, data) {
  const handle = await fs.open(file, 'w');
  try {
    await handle.writeFile(data);
    await handle.sync();
  } finally {
    await handle.close();
  }
}

// ------------------------------------------------------------------ 列印

/** 打開 macOS 的列印視窗。用系統的 PDFKit 印，和「預覽程式」一樣。 */
const PRINT = `
ObjC.import('AppKit');
ObjC.import('Quartz');
function run([file, title]) {
  const app = $.NSApplication.sharedApplication;
  app.setActivationPolicy($.NSApplicationActivationPolicyAccessory);
  const doc = $.PDFDocument.alloc.initWithURL($.NSURL.fileURLWithPath(file));
  if (doc.isNil()) throw new Error('讀不到 PDF');
  const info = $.NSPrintInfo.sharedPrintInfo;
  info.topMargin = info.bottomMargin = info.leftMargin = info.rightMargin = 0;
  const box = doc.pageAtIndex(0).boundsForBox($.kPDFDisplayBoxMediaBox);
  if (box.size.width > box.size.height) info.orientation = $.NSPaperOrientationLandscape;
  const job = doc.printOperationForPrintInfoScalingModeAutoRotate(info, $.kPDFPrintPageScaleToFit, true);
  job.jobTitle = title;
  job.showsPrintPanel = true;
  app.activateIgnoringOtherApps(true);
  return job.runOperation ? 'printed' : 'cancelled';
}`;

async function print(data, name) {
  const dir = path.join(app.getPath('temp'), 'wenfang-print');
  await fs.mkdir(dir, { recursive: true });
  const file = path.join(dir, `${crypto.randomUUID()}.pdf`);
  await fs.writeFile(file, data);
  try {
    if (process.platform !== 'darwin') return file;
    return await new Promise((resolve, reject) => {
      execFile('/usr/bin/osascript', ['-l', 'JavaScript', '-e', PRINT, file, name], (error, out, err) => (error ? reject(new Error(err || error.message)) : resolve(out.trim())));
    });
  } finally {
    if (process.platform === 'darwin') await fs.unlink(file).catch(() => {});
  }
}

// ---------------------------------------------------- 設為預設的打開方式

const TYPES = [
  'org.openxmlformats.wordprocessingml.document', 'com.microsoft.word.doc', 'org.openxmlformats.wordprocessingml.document.macroenabled', 'org.oasis-open.opendocument.text',
  'org.openxmlformats.spreadsheetml.sheet', 'com.microsoft.excel.xls', 'org.openxmlformats.spreadsheetml.sheet.macroenabled', 'org.oasis-open.opendocument.spreadsheet',
  'org.openxmlformats.presentationml.presentation', 'com.microsoft.powerpoint.ppt', 'org.openxmlformats.presentationml.slideshow', 'org.oasis-open.opendocument.presentation',
];
const DEFAULTS = `
ObjC.import('CoreServices');
function handler(type) {
  try {
    return String(ObjC.unwrap(ObjC.castRefToObject($.LSCopyDefaultRoleHandlerForContentType($(type), $.kLSRolesAll)))).toLowerCase();
  } catch (error) {
    return '';
  }
}
function run([mode, id, ...types]) {
  if (mode === 'get') return types.filter((type) => handler(type) === id.toLowerCase()).length + '/' + types.length;
  return types.map((type) => $.LSSetDefaultRoleHandlerForContentType($(type), $.kLSRolesAll, $(id))).filter((code) => code !== 0).length + ' failed';
}`;

function defaults(mode, id) {
  return new Promise((resolve, reject) => {
    execFile('/usr/bin/osascript', ['-l', 'JavaScript', '-e', DEFAULTS, mode, id, ...TYPES], (error, out, err) => (error ? reject(new Error(err || error.message)) : resolve(out.trim())));
  });
}

module.exports = { load, allow, read, write, changed, print, defaults };
