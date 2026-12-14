// Main-thread client for the OpenSCAD worker. One job runs at a time; starting a
// new render while one is running restarts the worker, since a WebAssembly
// callMain cannot be interrupted.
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

  private send(req: WorkerRequest): Promise<WorkerResponse> {
    return new Promise((resolve, reject) => {
      this.pending.set(req.id, { resolve, reject });
      this.worker.postMessage(req);
    });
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
