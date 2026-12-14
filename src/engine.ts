// Main-thread client for the OpenSCAD worker. One job runs at a time; starting a
// new render while one is running restarts the worker, since a WebAssembly
// callMain cannot be interrupted.
//
// OpenSCAD + BOSL2 recurse deeply, and browsers give workers a smaller stack
// than the page (Chrome: roughly a third). When a job overflows the worker's
// stack, it is run again on the page itself, which freezes the UI while it runs
// but has room for the deepest parts.
import type { ExportFormat, ScadParameter, WorkerRequest, WorkerResponse } from "./protocol";

type Pending = {
  resolve: (v: WorkerResponse) => void;
  reject: (e: Error) => void;
};

export class Engine {
  private worker!: Worker;
  private nextId = 1;
  private pending = new Map<number, Pending>();
  private busyRender: number | null = null;
  onLog: (line: string, stream: "out" | "err") => void = () => {};
  onReady: () => void = () => {};
  onFatal: (msg: string) => void = () => {};
  /** Called before a job is retried on the page, which blocks the UI. */
  onMainThreadFallback: () => void = () => {};

  constructor() {
    this.spawn();
  }

  private spawn() {
    this.worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
    this.worker.onmessage = (ev: MessageEvent<WorkerResponse>) => {
      const msg = ev.data;
      if (msg.type === "log") return this.onLog(msg.line, msg.stream);
      if (msg.id === 0) {
        if (msg.type === "ready") this.onReady();
        else if (msg.type === "error") this.onFatal(msg.message);
        return;
      }
      const p = this.pending.get(msg.id);
      if (!p) return;
      this.pending.delete(msg.id);
      if (this.busyRender === msg.id) this.busyRender = null;
      if (msg.type === "error") p.reject(new Error(msg.message));
      else p.resolve(msg);
    };
    this.worker.onerror = (e) => this.onFatal(e.message || "Worker failed to start");
  }

  private sendToWorker(req: WorkerRequest): Promise<WorkerResponse> {
    return new Promise((resolve, reject) => {
      this.pending.set(req.id, { resolve, reject });
      this.worker.postMessage(req);
    });
  }

  private async send(req: WorkerRequest): Promise<WorkerResponse> {
    try {
      return await this.sendToWorker(req);
    } catch (e) {
      if (!(e instanceof Error) || !isStackOverflow(e.message)) throw e;
      this.onLog("Worker ran out of stack; running this job on the page instead.", "err");
      this.onMainThreadFallback();
      // Let the browser paint the status message before the page blocks.
      await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
      return this.runOnPage(req);
    }
  }

  private async runOnPage(req: WorkerRequest): Promise<WorkerResponse> {
    const { runRequest } = await import("./runner");
    let result: WorkerResponse | undefined;
    await runRequest(req, (msg) => {
      if (msg.type === "log") this.onLog(msg.line, msg.stream);
      else result = msg;
    });
    if (!result) throw new Error("OpenSCAD returned no result");
    if (result.type === "error") throw new Error(result.message);
    return result;
  }

  /** Abort whatever is running by restarting the worker. */
  restart(reason = "Cancelled") {
    this.worker.terminate();
    for (const p of this.pending.values()) p.reject(new CancelledError(reason));
    this.pending.clear();
    this.busyRender = null;
    this.spawn();
  }

  get busy() {
    return this.pending.size > 0;
  }

  async params(file: string): Promise<ScadParameter[]> {
    const res = await this.send({ id: this.nextId++, type: "params", file });
    if (res.type !== "params") throw new Error("Unexpected worker reply");
    return res.parameters;
  }

  async render(file: string, format: ExportFormat, defines: string[]) {
    if (this.busy) this.restart("Superseded by a newer render");
    const id = this.nextId++;
    this.busyRender = id;
    const res = await this.send({ id, type: "render", file, format, defines });
    if (res.type !== "rendered") throw new Error("Unexpected worker reply");
    return res;
  }
}

export class CancelledError extends Error {}

const isStackOverflow = (msg: string) => /Maximum call stack size exceeded|too much recursion/i.test(msg);
