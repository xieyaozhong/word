// 檔案格式：哪些能開、用哪個編輯器、存成什麼。

export const KINDS = {
  word: { label: '文件', blank: '未命名文件.docx' },
  cell: { label: '試算表', blank: '未命名試算表.xlsx' },
  slide: { label: '簡報', blank: '未命名簡報.pptx' },
  pdf: { label: 'PDF' },
  diagram: { label: '圖表' },
};

// save：存檔時要改成的格式。沒寫就是存回原格式。
// 舊格式（doc、ppt）轉換器只能讀；純文字和 csv 存回去會丟掉格式，所以也存成新格式。
const TYPES = {
  docx: { kind: 'word', name: 'Word 文件' },
  docm: { kind: 'word', name: '含巨集的 Word 文件' },
  dotx: { kind: 'word', name: 'Word 範本', save: 'docx' },
  dotm: { kind: 'word', name: '含巨集的 Word 範本', save: 'docx' },
  doc: { kind: 'word', name: 'Word 97–2003 文件', save: 'docx' },
  dot: { kind: 'word', name: 'Word 97–2003 範本', save: 'docx' },
  odt: { kind: 'word', name: 'OpenDocument 文件' },
  ott: { kind: 'word', name: 'OpenDocument 範本', save: 'odt' },
  fodt: { kind: 'word', name: 'OpenDocument 文件', save: 'odt' },
  rtf: { kind: 'word', name: 'RTF 文件' },
  txt: { kind: 'word', name: '純文字', save: 'docx' },
  md: { kind: 'word', name: 'Markdown', save: 'docx' },
  html: { kind: 'word', name: '網頁', save: 'docx' },
  htm: { kind: 'word', name: '網頁', save: 'docx' },
  mht: { kind: 'word', name: '網頁', save: 'docx' },
  epub: { kind: 'word', name: 'EPUB 電子書', save: 'docx' },
  wps: { kind: 'word', name: 'WPS 文件', save: 'docx' },
  pages: { kind: 'word', name: 'Pages 文件', save: 'docx' },
  hwp: { kind: 'word', name: 'HWP 文件', save: 'docx' },
  hwpx: { kind: 'word', name: 'HWP 文件', save: 'docx' },

  xlsx: { kind: 'cell', name: 'Excel 活頁簿' },
  xlsm: { kind: 'cell', name: '含巨集的 Excel 活頁簿' },
  xlsb: { kind: 'cell', name: 'Excel 二進位活頁簿', save: 'xlsx' },
  xltx: { kind: 'cell', name: 'Excel 範本', save: 'xlsx' },
  xltm: { kind: 'cell', name: '含巨集的 Excel 範本', save: 'xlsx' },
  xls: { kind: 'cell', name: 'Excel 97–2003 活頁簿', save: 'xlsx' },
  xlt: { kind: 'cell', name: 'Excel 97–2003 範本', save: 'xlsx' },
  ods: { kind: 'cell', name: 'OpenDocument 試算表' },
  ots: { kind: 'cell', name: 'OpenDocument 試算表範本', save: 'ods' },
  fods: { kind: 'cell', name: 'OpenDocument 試算表', save: 'ods' },
  csv: { kind: 'cell', name: 'CSV', save: 'xlsx' },
  tsv: { kind: 'cell', name: 'TSV', save: 'xlsx' },
  et: { kind: 'cell', name: 'WPS 表格', save: 'xlsx' },
  numbers: { kind: 'cell', name: 'Numbers 試算表', save: 'xlsx' },

  pptx: { kind: 'slide', name: 'PowerPoint 簡報' },
  pptm: { kind: 'slide', name: '含巨集的 PowerPoint 簡報' },
  ppsx: { kind: 'slide', name: 'PowerPoint 播放檔' },
  ppsm: { kind: 'slide', name: 'PowerPoint 播放檔', save: 'pptx' },
  potx: { kind: 'slide', name: 'PowerPoint 範本', save: 'pptx' },
  potm: { kind: 'slide', name: 'PowerPoint 範本', save: 'pptx' },
  ppt: { kind: 'slide', name: 'PowerPoint 97–2003 簡報', save: 'pptx' },
  pps: { kind: 'slide', name: 'PowerPoint 97–2003 播放檔', save: 'pptx' },
  pot: { kind: 'slide', name: 'PowerPoint 97–2003 範本', save: 'pptx' },
  odp: { kind: 'slide', name: 'OpenDocument 簡報' },
  otp: { kind: 'slide', name: 'OpenDocument 簡報範本', save: 'odp' },
  fodp: { kind: 'slide', name: 'OpenDocument 簡報', save: 'odp' },
  dps: { kind: 'slide', name: 'WPS 演示', save: 'pptx' },
  key: { kind: 'slide', name: 'Keynote 簡報', save: 'pptx' },

  pdf: { kind: 'pdf', name: 'PDF' },
  xps: { kind: 'pdf', name: 'XPS', save: 'pdf' },
  oxps: { kind: 'pdf', name: 'XPS', save: 'pdf' },
  djvu: { kind: 'pdf', name: 'DjVu', save: 'pdf' },

  vsdx: { kind: 'diagram', name: 'Visio 圖表', view: true },
  vsdm: { kind: 'diagram', name: 'Visio 圖表', view: true },
  vstx: { kind: 'diagram', name: 'Visio 範本', view: true },
};

export const extOf = (name) => (/\.([^./\\]+)$/.exec(name)?.[1] ?? '').toLowerCase();
export const baseOf = (name) => name.replace(/\.[^./\\]+$/, '');
export const withExt = (name, ext) => `${baseOf(name)}.${ext}`;

export const canOpen = (ext) => ext in TYPES;
export const kindOf = (ext) => TYPES[ext]?.kind;
export const nameOf = (ext) => TYPES[ext]?.name ?? ext.toUpperCase();
export const saveExt = (ext) => TYPES[ext]?.save ?? ext;
export const isViewOnly = (ext) => Boolean(TYPES[ext]?.view);
export const OPENABLE = Object.keys(TYPES);

// 「另存新檔」能選的格式
export const SAVE_AS = {
  word: ['docx', 'odt', 'rtf', 'dotx', 'pdf'],
  cell: ['xlsx', 'ods', 'xltx', 'pdf'],
  slide: ['pptx', 'ppsx', 'odp', 'potx', 'pdf'],
  pdf: ['pdf'],
  diagram: ['pdf'],
};

const MIME = {
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  dotx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.template',
  docm: 'application/vnd.ms-word.document.macroEnabled.12',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  xltx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.template',
  xlsm: 'application/vnd.ms-excel.sheet.macroEnabled.12',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  ppsx: 'application/vnd.openxmlformats-officedocument.presentationml.slideshow',
  potx: 'application/vnd.openxmlformats-officedocument.presentationml.template',
  pptm: 'application/vnd.ms-powerpoint.presentation.macroEnabled.12',
  odt: 'application/vnd.oasis.opendocument.text',
  ods: 'application/vnd.oasis.opendocument.spreadsheet',
  odp: 'application/vnd.oasis.opendocument.presentation',
  rtf: 'application/rtf', pdf: 'application/pdf', csv: 'text/csv', txt: 'text/plain', html: 'text/html', md: 'text/markdown',
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp', svg: 'image/svg+xml', webp: 'image/webp', tiff: 'image/tiff',
  mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4', mp4: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm',
};
export const mimeOf = (ext) => MIME[ext?.toLowerCase()] ?? 'application/octet-stream';
const IMAGE_BY_MIME = Object.fromEntries(['png', 'jpg', 'gif', 'bmp', 'svg', 'webp', 'tiff'].map((ext) => [MIME[ext], ext]));
export const imageExt = (mime) => IMAGE_BY_MIME[mime?.split(';')[0].trim().toLowerCase()];

// 編輯器用數字代表格式（ONLYOFFICE 的 AVS_OFFICESTUDIO_FILE_*）
export const CODES = {
  docx: 0x41, doc: 0x42, odt: 0x43, rtf: 0x44, txt: 0x45, html: 0x46, epub: 0x48, fb2: 0x49, docm: 0x4b, dotx: 0x4c, dotm: 0x4d, ott: 0x4f, md: 0x5c,
  pptx: 0x81, ppt: 0x82, odp: 0x83, ppsx: 0x84, pptm: 0x85, ppsm: 0x86, potx: 0x87, potm: 0x88, otp: 0x8a,
  xlsx: 0x101, xls: 0x102, ods: 0x103, csv: 0x104, xlsm: 0x105, xltx: 0x106, xltm: 0x107, xlsb: 0x108, ots: 0x10a, tsv: 0x114,
  pdf: 0x201, pdfa: 0x209, json: 0x808,
};
const EXT_BY_CODE = Object.fromEntries(Object.entries(CODES).map(([ext, code]) => [code, ext]));
export const extOfCode = (code) => (code === CODES.pdfa ? 'pdf' : EXT_BY_CODE[code]);
