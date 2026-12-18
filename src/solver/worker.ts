import type { FactoryGraph } from '../types/graph';
import type { ModProfile } from '../types/profile';
import type { SolverOptions, SolverResult } from '../types/solver';
import { solveFactoryGraph } from './engine';

export interface SolverWorkerRequest {
  requestId: number;
  graph: FactoryGraph;
  profile: ModProfile;
  options?: SolverOptions;
}

export interface SolverWorkerResponse {
  requestId: number;
  result?: SolverResult;
  error?: string;
}

self.onmessage = async (event: MessageEvent<SolverWorkerRequest>) => {
  const { requestId, graph, profile, options } = event.data;
  try {
    const result = await solveFactoryGraph(graph, profile, options);
    const response: SolverWorkerResponse = { requestId, result };
    self.postMessage(response);
  } catch (err) {
    const response: SolverWorkerResponse = {
      requestId,
      error: err instanceof Error ? err.message : String(err),
    };
    self.postMessage(response);
  }
};
