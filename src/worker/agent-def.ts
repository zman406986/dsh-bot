import { buildWorkerSystemPrompt } from "./prompt.js";
import {
  buildWorkerToolFilter,
  type WorkerToolFilter,
} from "./tool-barrier.js";






export interface WorkerAgentDef {
  







  readonly persona: string;
  



  resolveToolFilter(knownGlobalToolNames: ReadonlySet<string>): WorkerToolFilter;
  






  readonly maxDepth: number;
}














export const WORKER_MAX_DEPTH = 0;














export function workerSpawnMaxDepth(
  parentDelegationDepth: number,
  budget: number = WORKER_MAX_DEPTH,
): number {
  return parentDelegationDepth + 1 + budget;
}


export function createWorkerAgentDef(): WorkerAgentDef {
  return {
    persona: buildWorkerSystemPrompt(),
    resolveToolFilter: buildWorkerToolFilter,
    maxDepth: WORKER_MAX_DEPTH,
  };
}
