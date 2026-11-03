














import { isTerminalStatus, type WorkerStatus } from "./types.js";
import type { TodoStatus } from "./todo-reconciler.js";


export type WorkerStage =
  
  | "waiting-for-delivery"
  
  | "working"
  
  | "ended";





export const WORKER_STAGES: readonly WorkerStage[] = [
  "waiting-for-delivery",
  "working",
  "ended",
];


export interface WorkerStageInput {
  
  readonly status: WorkerStatus;
  





  readonly linkedTodo:
    | { readonly delivered: boolean; readonly status: TodoStatus }
    | undefined;
}

















export function deriveWorkerStage(input: WorkerStageInput): WorkerStage {
  const todo = input.linkedTodo;
  if (
    isTerminalStatus(input.status) &&
    todo !== undefined &&
    !todo.delivered &&
    todo.status !== "lost" &&
    todo.status !== "cancelled"
  ) {
    return "waiting-for-delivery";
  }
  
  if (!isTerminalStatus(input.status)) return "working";
  
  return "ended";
}
