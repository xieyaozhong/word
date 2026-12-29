// 檔案轉換：把工作交給 convert.worker.js（裡面是 x2t，ONLYOFFICE 的轉換器）。

// 閒置多久就關掉，把記憶體還給系統。手機的記憶體少，用太多整個網頁會被關掉。
const IDLE = matchMedia('(pointer: coarse)').matches ? 15 * 1000 : 2 * 60 * 1000;

export class Converter {
  /**
   * @param {string} engine  引擎目錄的完整網址，結尾有斜線
   * @param {(loaded: number) => void} [onProgress]  第一次下載轉換器的進度（位元組）
   */
  constructor(engine, onProgress) {
    this.engine = engine;
    this.onProgress = onProgress;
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
      if (data.progress) return this.onProgress?.(data.progress);
      const job = this.jobs.get(data.id);
      if (!job) return;
      this.jobs.delete(data.id);
      if (data.files) job.resolve(data.files);
      else job.reject(Object.assign(new Error(data.error), { exitCode: data.exitCode, log: data.log }));
      // 沒有代碼表示轉換器當掉了，狀態不可靠，下次重新啟動
      if (!data.files && data.exitCode === undefined) this.#stop('轉換器重新啟動了');
      if (this.jobs.size === 0) this.idle = setTimeout(() => this.#stop(), IDLE);
    };
    this.worker.onerror = (event) => this.#stop(event.message || '轉換器停止了');
    return this.worker;
  }

  /** 不等了：停掉正在做的轉換。下次會重新啟動。 */
  stop() {
    this.#stop('不等了');
  }

  #stop(reason) {
    clearTimeout(this.idle);
    this.worker?.terminate();
    this.worker = null;
    for (const job of this.jobs.values()) job.reject(new Error(reason));
    this.jobs.clear();
  }

  /** 先把轉換器載入好，開檔時就不用等。 */
  warmUp() {
    this.#start().postMessage({ engine: this.engine });
  }

  /**
   * @param {object} job
   * @param {string} job.from   輸入檔名（在 files 裡）
   * @param {Record<string, Uint8Array>} job.files  輸入檔與它旁邊的檔案（media/…、changes/…）
   * @param {string} job.to     輸出檔名
   * @param {object} [job.params]
   * @param {boolean} [job.fonts]  需要字型（產生 PDF）
   * @returns {Promise<Record<string, Uint8Array>>}  輸出檔與它的 media/
   */
  convert(job) {
    return new Promise((resolve, reject) => {
      const id = ++this.next;
      this.jobs.set(id, { resolve, reject });
      this.#start().postMessage({ id, engine: this.engine, ...job });
    });
  }
}
