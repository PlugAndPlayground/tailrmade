import { WorkerRpcClient } from '../worker/WorkerRpcClient';
import type { StatisticsSummary } from './computeStatistics';

export class StatisticsWorkerClient {
  private rpc: WorkerRpcClient;

  constructor(createWorker: () => Worker) {
    this.rpc = new WorkerRpcClient(createWorker, {
      name: 'Statistics worker',
      timeoutMs: 30000,
      timeoutMessage: 'Statistics calculation timed out.',
    });
  }

  compute(values: unknown, sample: boolean): Promise<StatisticsSummary> {
    return this.rpc.request({ values, sample });
  }

  dispose(error = new Error('Statistics node removed.')): void {
    this.rpc.dispose(error);
  }
}
