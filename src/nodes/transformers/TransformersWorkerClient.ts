import { WorkerRpcClient } from '../data/worker/WorkerRpcClient';
import type {
  DeleteResult,
  GenerateProgress,
  GenerateRequest,
  GenerateResult,
  LoadRequest,
  LoadResult,
  ModelStatus,
  WebGPUInfo,
  WorkerRequest,
} from './protocol';

type DistributiveOmit<T, K extends keyof any> = T extends unknown
  ? Omit<T, K>
  : never;

// One worker for every Transformers.js node, because the models live in its
// registry: a model loaded by one node is used by all the nodes wired to it.
// Unlike the Statistics worker it is never terminated when a node is removed,
// and there is no timeout, since a first download can take many minutes. A
// crashed worker takes its models with it; the next request starts a new one.
export class TransformersWorkerClient {
  private static instance: TransformersWorkerClient | undefined;
  private rpc: WorkerRpcClient;

  constructor(createWorker: () => Worker) {
    this.rpc = new WorkerRpcClient(createWorker, {
      name: 'Transformers.js worker',
    });
  }

  static get(): TransformersWorkerClient {
    TransformersWorkerClient.instance ??= new TransformersWorkerClient(
      () =>
        new Worker(new URL('./transformers-worker.ts', import.meta.url), {
          type: 'module',
          name: 'transformers',
        }),
    );
    return TransformersWorkerClient.instance;
  }

  private send<T>(
    message: DistributiveOmit<WorkerRequest, 'id'>,
    onProgress?: (progress: any) => void,
  ): Promise<T> {
    return this.rpc.request(message, onProgress);
  }

  checkWebGPU(): Promise<WebGPUInfo> {
    return this.send({ type: 'webgpu' });
  }

  // Tests only, like CompanionBackend's dummy mode.
  simulateWebGPU(info: WebGPUInfo | null): Promise<boolean> {
    return this.send({ type: 'simulate-webgpu', info });
  }

  load(
    request: LoadRequest,
    onProgress: (update: { status: ModelStatus; webgpu?: WebGPUInfo }) => void,
  ): Promise<LoadResult> {
    return this.send({ type: 'load', request }, onProgress);
  }

  generate(
    request: GenerateRequest,
    onProgress: (progress: GenerateProgress) => void,
  ): Promise<GenerateResult> {
    return this.send({ type: 'generate', request }, onProgress);
  }

  stop(handleId: string): Promise<{ stopped: boolean }> {
    return this.send({ type: 'stop', handleId });
  }

  deleteModel(request: LoadRequest): Promise<DeleteResult> {
    return this.send({ type: 'delete', request });
  }
}
