import { buildWorkerSystemPrompt, type WorkerPromptLanguage } from "./prompt.js";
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


export function createWorkerAgentDef(
  language: WorkerPromptLanguage = "en",
): WorkerAgentDef {
  return {
    persona: buildWorkerSystemPrompt(language),
    resolveToolFilter: buildWorkerToolFilter,
    maxDepth: WORKER_MAX_DEPTH,
  };
}
