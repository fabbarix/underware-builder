/// <reference lib="webworker" />
// Runs OpenSCAD (WebAssembly) off the main thread.
import type { WorkerRequest, WorkerResponse } from "./protocol";
import { runRequest, warmUp } from "./runner";

const post = (msg: WorkerResponse, transfer: Transferable[] = []) => self.postMessage(msg, transfer);

self.onmessage = (ev: MessageEvent<WorkerRequest>) => runRequest(ev.data, post);

// Warm up downloads as soon as the worker starts.
warmUp().then(
  () => post({ id: 0, type: "ready" }),
  (e) => post({ id: 0, type: "error", message: String(e?.message ?? e) }),
);
