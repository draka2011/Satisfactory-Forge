/// <reference lib="webworker" />

import type { FactoryGraph } from '../types/graph';
import type { ModProfile, ModProfileId } from '../types/profile';
import type { SolverResult } from '../types/solver';
import type { PlannerConstraints } from '../types/plannerConstraints';
import { compileFactoryLayout } from './compiler';
import type { LayoutOptions, PhysicalFactoryLayout } from './types';

export interface LayoutWorkerRequest {
  requestId: number;
  profileId: ModProfileId;
  /** Sent once per profile object; worker caches it by profileId. */
  profile?: ModProfile;
  graph: FactoryGraph;
  solverResult: SolverResult | null;
  selectedBeltTierId?: string;
  selectedPipeTierId?: string;
  options: LayoutOptions;
  constraints?: PlannerConstraints;
}

export interface LayoutWorkerResponse {
  requestId: number;
  layout?: PhysicalFactoryLayout;
  compileTimeMs?: number;
  error?: string;
}

const cachedProfiles = new Map<ModProfileId, ModProfile>();

self.onmessage = (event: MessageEvent<LayoutWorkerRequest>) => {
  const req = event.data;
  try {
    if (req.profile) {
      cachedProfiles.set(req.profileId, req.profile);
    }
    const profile = req.profile ?? cachedProfiles.get(req.profileId);
    if (!profile) {
      throw new Error(`Layout Worker missing cached profile "${req.profileId}"`);
    }
    const t0 = performance.now();
    const layout = compileFactoryLayout(
      req.graph,
      profile,
      req.solverResult,
      req.selectedBeltTierId,
      req.selectedPipeTierId,
      req.options,
      req.constraints
    );
    const compileTimeMs = performance.now() - t0;
    const resp: LayoutWorkerResponse = {
      requestId: req.requestId,
      layout,
      compileTimeMs,
    };
    self.postMessage(resp);
  } catch (err) {
    const resp: LayoutWorkerResponse = {
      requestId: req.requestId,
      error: err instanceof Error ? err.message : String(err),
    };
    self.postMessage(resp);
  }
};
