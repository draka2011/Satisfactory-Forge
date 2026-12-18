import type { FactoryGraph } from '../types/graph';
import type { ModProfile } from '../types/profile';
import type { SolverOptions, SolverResult } from '../types/solver';
import type { SolverWorkerRequest, SolverWorkerResponse } from './worker';

class SolverWorkerClient {
  private worker: Worker | null = null;
  private nextRequestId = 1;
  private pending = new Map<
    number,
    { resolve: (res: SolverResult) => void; reject: (err: Error) => void }
  >();

  private ensureWorker(): Worker {
    if (!this.worker) {
      this.worker = new Worker(new URL('./worker.ts', import.meta.url), {
        type: 'module',
      });
      this.worker.onmessage = (event: MessageEvent<SolverWorkerResponse>) => {
        const { requestId, result, error } = event.data;
        const entry = this.pending.get(requestId);
        if (!entry) return;
        this.pending.delete(requestId);
        if (error || !result) {
          entry.reject(new Error(error ?? 'Solver returned empty result'));
        } else {
          entry.resolve(result);
        }
      };
      this.worker.onerror = (event) => {
        const err = new Error(event.message || 'Solver Web Worker error');
        for (const entry of this.pending.values()) {
          entry.reject(err);
        }
        this.pending.clear();
      };
    }
    return this.worker;
  }

  solve(
    graph: FactoryGraph,
    profile: ModProfile,
    options?: SolverOptions
  ): Promise<SolverResult> {
    const worker = this.ensureWorker();
    const requestId = this.nextRequestId++;
    return new Promise<SolverResult>((resolve, reject) => {
      this.pending.set(requestId, { resolve, reject });
      const msg: SolverWorkerRequest = { requestId, graph, profile, options };
      worker.postMessage(msg);
    });
  }

  dispose() {
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
    this.pending.clear();
  }
}

export const solverClient = new SolverWorkerClient();
