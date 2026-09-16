import { buildWorkerSystemPrompt } from "./prompt.js";
import {
  buildWorkerToolFilter,
  type WorkerToolFilter,
} from "./tool-barrier.js";





export interface WorkerAgentDef {
  
  readonly systemPrompt: string;
  



  resolveToolFilter(knownGlobalToolNames: ReadonlySet<string>): WorkerToolFilter;
  
  readonly maxDepth: number;
}


export const WORKER_MAX_DEPTH = 0;


export function createWorkerAgentDef(): WorkerAgentDef {
  return {
    systemPrompt: buildWorkerSystemPrompt(),
    resolveToolFilter: buildWorkerToolFilter,
    maxDepth: WORKER_MAX_DEPTH,
  };
}
