import type { FactoryGraph } from '../types/graph';
import type { ModProfile } from '../types/profile';
import type { SolverOptions, SolverResult } from '../types/solver';
import { planProductionChain, type WizardPlanRequest, type WizardPlanResult } from '../wizard/planner';
import { solveFactoryGraph } from './engine';

export type SolverWorkerRequest =
  | {
      kind: 'solve';
      requestId: number;
      graph: FactoryGraph;
      profile: ModProfile;
      options?: SolverOptions;
    }
  | {
      kind: 'plan';
      requestId: number;
      profile: ModProfile;
      planRequest: WizardPlanRequest;
    };

export interface SolverWorkerResponse {
  requestId: number;
  solveResult?: SolverResult;
  planResult?: WizardPlanResult;
  error?: string;
}

self.onmessage = async (event: MessageEvent<SolverWorkerRequest>) => {
  const msg = event.data;
  try {
    if (msg.kind === 'plan') {
      const planResult = await planProductionChain(msg.profile, msg.planRequest);
      const response: SolverWorkerResponse = { requestId: msg.requestId, planResult };
      self.postMessage(response);
    } else {
      const solveResult = await solveFactoryGraph(msg.graph, msg.profile, msg.options);
      const response: SolverWorkerResponse = { requestId: msg.requestId, solveResult };
      self.postMessage(response);
    }
  } catch (err) {
    const response: SolverWorkerResponse = {
      requestId: msg.requestId,
      error: err instanceof Error ? err.message : String(err),
    };
    self.postMessage(response);
  }
};
