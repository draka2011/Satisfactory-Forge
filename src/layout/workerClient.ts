import type { FactoryGraph } from '../types/graph';
import type { ModProfile } from '../types/profile';
import type { SolverResult } from '../types/solver';
import { compileFactoryLayout } from './compiler';
import type { LayoutOptions, PhysicalFactoryLayout } from './types';
import type { LayoutWorkerRequest, LayoutWorkerResponse } from './worker';

class LayoutWorkerClient {
  private worker: Worker | null = null;
  private nextRequestId = 1;
  private transferredProfiles = new WeakSet<ModProfile>();
  private pending = new Map<
    number,
    {
      resolve: (res: { layout: PhysicalFactoryLayout; compileTimeMs: number }) => void;
      reject: (err: Error) => void;
    }
  >();

  private ensureWorker(): Worker | null {
    if (typeof Worker === 'undefined') return null;
    if (!this.worker) {
      this.transferredProfiles = new WeakSet<ModProfile>();
      this.worker = new Worker(new URL('./worker.ts', import.meta.url), {
        type: 'module',
      });
      this.worker.onmessage = (event: MessageEvent<LayoutWorkerResponse>) => {
        const resp = event.data;
        const entry = this.pending.get(resp.requestId);
        if (!entry) return;
        this.pending.delete(resp.requestId);
        if (resp.error) {
          entry.reject(new Error(resp.error));
        } else if (resp.layout) {
          entry.resolve({
            layout: resp.layout,
            compileTimeMs: resp.compileTimeMs ?? 0,
          });
        } else {
          entry.reject(new Error('Layout worker returned empty layout'));
        }
      };
      this.worker.onerror = (event) => {
        const err = new Error(event.message || 'Layout Web Worker error');
        for (const entry of this.pending.values()) {
          entry.reject(err);
        }
        this.pending.clear();
      };
    }
    return this.worker;
  }

  async compile(
    graph: FactoryGraph,
    profile: ModProfile,
    solverResult: SolverResult | null,
    selectedBeltTierId: string | undefined,
    selectedPipeTierId: string | undefined,
    options: LayoutOptions
  ): Promise<{ layout: PhysicalFactoryLayout; compileTimeMs: number }> {
    const worker = this.ensureWorker();
    if (!worker) {
      const t0 = performance.now();
      const layout = compileFactoryLayout(
        graph,
        profile,
        solverResult,
        selectedBeltTierId,
        selectedPipeTierId,
        options
      );
      return { layout, compileTimeMs: performance.now() - t0 };
    }

    const requestId = this.nextRequestId++;
    const sendProfile = !this.transferredProfiles.has(profile);
    this.transferredProfiles.add(profile);

    return new Promise((resolve, reject) => {
      this.pending.set(requestId, { resolve, reject });
      const msg: LayoutWorkerRequest = {
        requestId,
        profileId: profile.id,
        ...(sendProfile ? { profile } : {}),
        graph,
        solverResult,
        selectedBeltTierId,
        selectedPipeTierId,
        options,
      };
      worker.postMessage(msg);
    });
  }

  dispose() {
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
    this.transferredProfiles = new WeakSet<ModProfile>();
    this.pending.clear();
  }
}

export const layoutWorkerClient = new LayoutWorkerClient();
