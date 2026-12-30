// 拆開、改寫 wasm 檔。只處理轉換器用得到的部分。

export function uleb(n) {
  const out = [];
  for (;;) {
    const byte = n & 127;
    n = Math.floor(n / 128);
    if (!n) return out.push(byte), out;
    out.push(byte | 128);
  }
}

export function sleb(n) {
  const out = [];
  for (;;) {
    const byte = n & 127;
    n >>= 7;
    if ((n === 0 && !(byte & 64)) || (n === -1 && byte & 64)) return out.push(byte), out;
    out.push(byte | 128);
  }
}

class Reader {
  constructor(data, at = 0) {
    this.data = data;
    this.at = at;
  }

  uleb() {
    let value = 0;
    for (let unit = 1; ; unit *= 128) {
      const byte = this.data[this.at++];
      value += (byte & 127) * unit;
      if (byte < 128) return value;
    }
  }

  sleb() {
    let value = 0;
    let shift = 0;
    let byte;
    do {
      byte = this.data[this.at++];
      if (shift < 32) value |= (byte & 127) << shift;
      shift += 7;
    } while (byte & 128);
    if (shift < 32 && byte & 64) value |= -1 << shift;
    return value;
  }

  skip() {
    while (this.data[this.at++] & 128);
  }
}

export const ID = { type: 1, import: 2, function: 3, memory: 5, global: 6, export: 7, code: 10, data: 11, dataCount: 12 };

export function parse(file) {
  const reader = new Reader(file, 8);
  const sections = [];
  while (reader.at < file.length) {
    const id = file[reader.at++];
    const size = reader.uleb();
    sections.push({ id, body: file.subarray(reader.at, reader.at + size) });
    reader.at += size;
  }
  return sections;
}

export function build(sections) {
  return Buffer.concat([Buffer.from([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0]), ...sections.flatMap(({ id, body }) => [Buffer.from([id, ...uleb(body.length)]), body])]);
}

export const change = (sections, changes) => sections.map(({ id, body }) => ({ id, body: changes[id]?.(body) ?? body }));
export const section = (sections, id) => sections.find((one) => one.id === id).body;

export function functions(sections) {
  const reader = new Reader(section(sections, ID.code));
  return Array.from({ length: reader.uleb() }, () => {
    const size = reader.uleb();
    reader.at += size;
    return reader.data.subarray(reader.at - size, reader.at);
  });
}

export const codeSection = (list) => Buffer.concat([Buffer.from(uleb(list.length)), ...list.flatMap((body) => [Buffer.from(uleb(body.length)), body])]);

/** 匯入的函式名稱，照編號排。 */
export function importedFunctions(sections) {
  const reader = new Reader(section(sections, ID.import));
  const names = [];
  const text = () => {
    const size = reader.uleb();
    reader.at += size;
    return Buffer.from(reader.data.subarray(reader.at - size, reader.at)).toString();
  };
  for (let left = reader.uleb(); left > 0; left--) {
    text();
    const name = text();
    const kind = reader.data[reader.at++];
    if (kind === 0) names.push(name);
    else if (kind !== 3 && kind !== 4) throw new Error(`沒看過的匯入 ${name}`);
    else reader.at++; // 全域變數的型別、例外的屬性
    reader.uleb();
  }
  return names;
}

export function exported(sections, name) {
  const reader = new Reader(section(sections, ID.export));
  for (let left = reader.uleb(); left > 0; left--) {
    const size = reader.uleb();
    const found = Buffer.from(reader.data.subarray(reader.at, reader.at + size)).toString();
    reader.at += size + 1;
    const index = reader.uleb();
    if (found === name) return index;
  }
  throw new Error(`沒有匯出 ${name}`);
}

/** 函式表：位置 → 函式編號。間接呼叫的函式都在裡面。 */
export function functionTable(sections) {
  const reader = new Reader(section(sections, 9));
  const table = new Map();
  for (let left = reader.uleb(); left > 0; left--) {
    if (reader.uleb() !== 0 || reader.data[reader.at++] !== 0x41) throw new Error('沒看過的函式表');
    const from = reader.sleb();
    reader.at++; // end
    const count = reader.uleb();
    for (let i = 0; i < count; i++) table.set(from + i, reader.uleb());
  }
  return table;
}

/** @param {[string, number, number][]} more  [名稱, 種類（0 函式、2 記憶體）, 編號] */
export function addExports(body, more) {
  const reader = new Reader(body);
  const total = reader.uleb();
  return Buffer.concat([Buffer.from(uleb(total + more.length)), body.subarray(reader.at), ...more.map(([name, kind, index]) => Buffer.from([...uleb(name.length), ...Buffer.from(name), kind, ...uleb(index)]))]);
}

/** 堆疊的起點：第一個全域變數。 */
export function stackPointer(sections) {
  const body = section(sections, ID.global);
  if (body[1] !== 0x7f || body[3] !== 0x41) throw new Error('第一個全域變數不是堆疊');
  return new Reader(body, 4).sleb();
}

export function withMemory(body, pages) {
  const reader = new Reader(body, 1);
  const flags = reader.uleb();
  reader.uleb();
  return Buffer.concat([Buffer.from([1, ...uleb(flags), ...uleb(pages)]), body.subarray(reader.at)]);
}

/** 區域變數宣告後面、第一個指令的位置。 */
export function codeStart(body) {
  const reader = new Reader(body);
  for (let left = reader.uleb(); left > 0; left--) {
    reader.skip();
    reader.at++;
  }
  return reader.at;
}

/** 走過每個指令。on.number(常數)、on.offset(讀寫記憶體的位移)、on.call(函式編號) */
export function walk(body, on) {
  const reader = new Reader(body, codeStart(body));
  const data = body;
  while (reader.at < body.length) {
    const op = data[reader.at++];
    if (op >= 0x28 && op <= 0x3e) {
      reader.uleb();
      const offset = reader.uleb();
      on.offset?.(offset);
    } else if (op === 0x41) {
      const value = reader.sleb();
      on.number?.(value);
    } else if (op === 0x10) {
      const index = reader.uleb();
      on.call?.(index);
    } else if (op >= 0x45 && op <= 0xc4) {
      // 計算：沒有參數
    } else {
      switch (op) {
        case 0x00: case 0x01: case 0x05: case 0x0a: case 0x0b: case 0x0f: case 0x19: case 0x1a: case 0x1b: case 0xd1:
          break;
        case 0x02: case 0x03: case 0x04: case 0x06: case 0x07: case 0x08: case 0x09: case 0x0c: case 0x0d: case 0x18:
        case 0x20: case 0x21: case 0x22: case 0x23: case 0x24: case 0x25: case 0x26: case 0x42: case 0xd2:
          reader.skip();
          break;
        case 0x0e:
          for (let left = reader.uleb() + 1; left > 0; left--) reader.skip();
          break;
        case 0x11:
          reader.skip();
          reader.skip();
          break;
        case 0x1c: reader.at += reader.uleb(); break;
        case 0x3f: case 0x40: case 0xd0: reader.at++; break;
        case 0x43: reader.at += 4; break;
        case 0x44: reader.at += 8; break;
        case 0xfc: {
          const kind = reader.uleb();
          if (kind < 8) break;
          reader.skip();
          if (kind === 8 || kind === 10 || kind === 12 || kind === 14) reader.skip();
          break;
        }
        default: throw new Error(`沒看過的指令 0x${op.toString(16)}`);
      }
    }
  }
}

/** 記憶體裡不是 0 的部分，寫成資料區段。 */
export function dataSection(memory, gap = 48) {
  const parts = [];
  const words = new Uint32Array(memory.buffer, memory.byteOffset, memory.length >> 2);
  let from = -1;
  let last = -1;
  const push = () => from >= 0 && parts.push(Buffer.from([0, 0x41, ...sleb(from * 4), 0x0b, ...uleb((last + 1 - from) * 4)]), memory.subarray(from * 4, (last + 1) * 4));
  let count = 0;
  for (let i = 0; i < words.length; i++) {
    if (!words[i]) continue;
    if (from < 0 || (i - last) * 4 > gap) {
      push();
      from = i;
      count++;
    }
    last = i;
  }
  push();
  return { count, body: Buffer.concat([Buffer.from(uleb(count)), ...parts]) };
}
