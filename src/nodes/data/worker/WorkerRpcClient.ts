// Request and response over one long-lived worker, shared by the Statistics
// and Transformers.js clients. Each request carries an id. The worker answers
// { id, result } or { id, error }, and may first send any number of
// { id, progress } messages. (The Custom function pool, PNPWorker, is
// different: one job per sandboxed worker, recycled between jobs.)

export type WorkerRpcReply =
  | { id: number; progress: unknown }
  | { id: number; error: string }
  | { id: number; result: unknown };

export interface WorkerRpcOptions {
  // Names the worker in errors, e.g. "Statistics worker failed."
  name: string;
  // Per request. On a timeout the worker may still be busy, so it is
  // terminated and the next request starts a new one. Leave out for none.
  timeoutMs?: number;
  timeoutMessage?: string;
}

type Pending = {
  resolve: (value: any) => void;
  reject: (error: Error) => void;
  onProgress?: (progress: any) => void;
  timer?: ReturnType<typeof setTimeout>;
};

export class WorkerRpcClient {
  private worker?: Worker;
  private nextId = 0;
  private pending = new Map<number, Pending>();

  constructor(
    private createWorker: () => Worker,
    private options: WorkerRpcOptions,
  ) {}

  request<T>(
    message: Record<string, unknown>,
    onProgress?: (progress: any) => void,
  ): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const worker = this.ensureWorker();
      const id = ++this.nextId;
      const request: Pending = { resolve, reject, onProgress };
      const { timeoutMs, timeoutMessage, name } = this.options;
      if (timeoutMs) {
        request.timer = setTimeout(() => {
          this.dispose(new Error(timeoutMessage ?? `${name} timed out.`));
        }, timeoutMs);
      }
      this.pending.set(id, request);
      try {
        worker.postMessage({ ...message, id });
      } catch (error) {
        clearTimeout(request.timer);
        this.pending.delete(id);
        reject(error);
      }
    });
  }

  // Terminates the worker and rejects everything still waiting. The next
  // request starts a new worker.
  dispose(error = new Error(`${this.options.name} stopped.`)): void {
    this.worker?.terminate();
    this.worker = undefined;
    for (const request of this.pending.values()) {
      clearTimeout(request.timer);
      request.reject(error);
    }
    this.pending.clear();
  }

  private ensureWorker(): Worker {
    if (this.worker) return this.worker;
    const worker = this.createWorker();
    this.worker = worker;
    worker.onmessage = ({ data }: MessageEvent<WorkerRpcReply>) => {
      const request = this.pending.get(data?.id);
      if (!request) return;
      if ('progress' in data) {
        request.onProgress?.(data.progress);
        return;
      }
      clearTimeout(request.timer);
      this.pending.delete(data.id);
      if ('error' in data && data.error !== undefined) {
        request.reject(new Error(data.error));
      } else {
        request.resolve((data as { result: unknown }).result);
      }
    };
    worker.onerror = (event) => {
      event.preventDefault?.();
      this.dispose(new Error(event.message || `${this.options.name} failed.`));
    };
    worker.onmessageerror = () => {
      this.dispose(new Error(`Could not read the ${this.options.name} reply.`));
    };
    return worker;
  }
}
