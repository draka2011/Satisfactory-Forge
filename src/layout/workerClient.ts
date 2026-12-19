import type { FactoryGraph } from '../types/graph';
import type { ModProfile } from '../types/profile';
import type { SolverResult } from '../types/solver';
import type { PlannerConstraints } from '../types/plannerConstraints';
import { compileFactoryLayout } from './compiler';
import type { LayoutOptions, PhysicalFactoryLayout } from './types';
import type { LayoutWorkerRequest, LayoutWorkerResponse } from './worker';

class LayoutWorkerClient {
  private worker: Worker | null = null;
  private workerBroken = false;
  private nextRequestId = 1;
  private lastSentProfileById = new Map<string, ModProfile>();
  private pending = new Map<
    number,
    {
      resolve: (res: { layout: PhysicalFactoryLayout; compileTimeMs: number }) => void;
      reject: (err: Error) => void;
    }
  >();

  private compileSync(
    graph: FactoryGraph,
    profile: ModProfile,
    solverResult: SolverResult | null,
    selectedBeltTierId: string | undefined,
    selectedPipeTierId: string | undefined,
    options: LayoutOptions,
    constraints?: PlannerConstraints
  ): { layout: PhysicalFactoryLayout; compileTimeMs: number } {
    const t0 = performance.now();
    const layout = compileFactoryLayout(
      graph,
      profile,
      solverResult,
      selectedBeltTierId,
      selectedPipeTierId,
      options,
      constraints
    );
    return { layout, compileTimeMs: performance.now() - t0 };
  }

  private resetWorkerOnError(message: string) {
    if (this.worker) {
      try {
        this.worker.terminate();
      } catch {
        // Ignore termination errors
      }
      this.worker = null;
    }
    this.workerBroken = true;
    this.lastSentProfileById.clear();
    const err = new Error(message);
    for (const entry of this.pending.values()) {
      entry.reject(err);
    }
    this.pending.clear();
  }

  private ensureWorker(): Worker | null {
    if (typeof Worker === 'undefined' || this.workerBroken) return null;
    if (!this.worker) {
      this.lastSentProfileById.clear();
      try {
        this.worker = new Worker(new URL('./worker.ts', import.meta.url), {
          type: 'module',
        });
      } catch {
        this.workerBroken = true;
        return null;
      }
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
        this.resetWorkerOnError(event.message || 'Layout Web Worker error');
      };
      this.worker.onmessageerror = () => {
        this.resetWorkerOnError('Layout Web Worker message deserialization error');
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
    options: LayoutOptions,
    constraints?: PlannerConstraints
  ): Promise<{ layout: PhysicalFactoryLayout; compileTimeMs: number }> {
    const worker = this.ensureWorker();
    if (!worker) {
      return this.compileSync(
        graph,
        profile,
        solverResult,
        selectedBeltTierId,
        selectedPipeTierId,
        options,
        constraints
      );
    }

    const requestId = this.nextRequestId++;
    const sendProfile = this.lastSentProfileById.get(profile.id) !== profile;
    this.lastSentProfileById.set(profile.id, profile);

    try {
      return await new Promise((resolve, reject) => {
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
          constraints,
        };
        worker.postMessage(msg);
      });
    } catch {
      // If the background worker failed (e.g. stale SW cache after deploy rollover),
      // seamlessly fall back to synchronous main-thread compilation so Layout Mode never hangs.
      return this.compileSync(
        graph,
        profile,
        solverResult,
        selectedBeltTierId,
        selectedPipeTierId,
        options,
        constraints
      );
    }
  }

  dispose() {
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
    this.workerBroken = false;
    this.lastSentProfileById.clear();
    this.pending.clear();
  }
}

export const layoutWorkerClient = new LayoutWorkerClient();
