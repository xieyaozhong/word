// 檔案轉換：把工作交給 convert.worker.js（裡面是 x2t，ONLYOFFICE 的轉換器）。
//
// 轉換器有兩個版本（tools/x2t/lite/）。精簡版只會 docx、xlsx、pptx 的開和存，載入快很多，平常都用它；
// 其他格式、PDF、密碼用完整版。精簡版遇到自己沒有的功能會停下來，這裡再用完整版從頭轉一次。

// 閒置多久就關掉，把記憶體還給系統。手機的記憶體少，用太多整個網頁會被關掉。
const IDLE = matchMedia('(pointer: coarse)').matches ? 15 * 1000 : 2 * 60 * 1000;

const COMMON = /\.(docx|docm|dotx|xlsx|xlsm|xltx|pptx|pptm|ppsx|potx|csv|txt|bin)$/;
/** 開或存這種檔案要用哪個版本的轉換器。 */
export const converterFor = (ext) => (COMMON.test(`.${ext}`) ? 'lite' : 'full');
const isCommon = ({ from, to, fonts, params }) => COMMON.test(from) && COMMON.test(to) && !/\.(csv|txt)$/.test(to) && !fonts && !params?.password && !params?.savePassword;
/** 不用換完整版再試的結果：要密碼、密碼不對、純文字要先選編碼。 */
const isAnswer = ({ exitCode, message }, { from }) => exitCode === 90 || exitCode === 91 || (exitCode === 89 && /\.(csv|txt)$/.test(from)) || message === STOPPED;
const STOPPED = '不等了';

/** 一個版本的轉換器，在自己的 worker 裡。 */
class Engine {
  constructor(engine, lite) {
    this.engine = engine;
    this.lite = lite;
    this.jobs = new Map();
    this.next = 0;
    this.worker = null;
    this.idle = null;
  }

  #start() {
    clearTimeout(this.idle);
    if (this.worker) return this.worker;
    this.worker = new Worker(new URL('./convert.worker.js', import.meta.url));
    this.worker.onmessage = ({ data }) => {
      const job = this.jobs.get(data.id);
      if (!job) return;
      this.jobs.delete(data.id);
      if (data.files) job.resolve(data.files);
      else job.reject(Object.assign(new Error(data.error), { exitCode: data.exitCode, log: data.log, offline: data.offline }));
      // 沒有代碼表示轉換器當掉了，狀態不可靠，下次重新啟動
      if (!data.files && data.exitCode === undefined) this.stop('轉換器重新啟動了');
      else if (this.jobs.size === 0) this.idle = setTimeout(() => this.stop(), IDLE);
    };
    this.worker.onerror = (event) => this.stop(event.message || '轉換器停止了');
    return this.worker;
  }

  stop(reason) {
    clearTimeout(this.idle);
    this.worker?.terminate();
    this.worker = null;
    for (const job of this.jobs.values()) job.reject(new Error(reason));
    this.jobs.clear();
  }

  warmUp() {
    if (!this.worker) this.#start().postMessage({ engine: this.engine, lite: this.lite });
    clearTimeout(this.idle);
  }

  run(job) {
    return new Promise((resolve, reject) => {
      const id = ++this.next;
      this.jobs.set(id, { resolve, reject });
      this.#start().postMessage({ id, engine: this.engine, lite: this.lite, ...job });
    });
  }
}

export class Converter {
  /** @param {string} engine  引擎目錄的完整網址，結尾有斜線 */
  constructor(engine) {
    this.lite = new Engine(engine, true);
    this.full = new Engine(engine, false);
  }

  /** 不等了：停掉正在做的轉換。下次會重新啟動。 */
  stop() {
    this.lite.stop(STOPPED);
    this.full.stop(STOPPED);
  }

  /** 先把轉換器載入好等著，開檔時就不用等。 */
  warmUp() {
    this.lite.warmUp();
  }

  /** 沒有工作的話就關掉，把記憶體還給系統。 */
  rest() {
    for (const engine of [this.lite, this.full]) if (!engine.jobs.size) engine.stop();
  }

  /**
   * @param {object} job
   * @param {string} job.from   輸入檔名（在 files 裡）
   * @param {Record<string, Uint8Array>} job.files  輸入檔與它旁邊的檔案（media/…、changes/…）
   * @param {string} job.to     輸出檔名
   * @param {object} [job.params]
   * @param {number[]} [job.fonts]  需要字型（產生 PDF）；內容是中文字型的哪幾份，見 tools/engine/parts.py
   * @returns {Promise<Record<string, Uint8Array>>}  輸出檔與它的 media/
   */
  async convert(job) {
    if (!isCommon(job)) return this.full.run(job);
    try {
      return await this.lite.run(job);
    } catch (error) {
      if (isAnswer(error, job)) throw error;
      // 精簡版沒有這個功能，或檔案有問題：完整版說了才算
      return this.full.run(job).catch((reason) => { throw reason.offline ? error : reason; });
    }
  }
}
