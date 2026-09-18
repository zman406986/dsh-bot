




















import { isTerminalStatus, type WorkerStatus } from "./types.js";







export type WorkerLiveness = "active" | "quiet" | "stalled";







export const WORKER_STALL_THRESHOLD_MS = 10 * 60_000;


export const WORKER_ACTIVE_WINDOW_MS = 60_000;


export interface WorkerLivenessInput {
  
  readonly status: WorkerStatus;
  
  readonly startedAtMs: number;
  
  readonly toolCallCount: number;
  




  readonly lastActivityAtMs: number | null;
  





  readonly blocked: boolean;
}



























export function deriveWorkerLiveness(
  input: WorkerLivenessInput,
  nowMs: number,
): WorkerLiveness {
  
  
  if (isTerminalStatus(input.status) || input.blocked) return "quiet";
  const referenceMs =
    input.lastActivityAtMs ??
    (input.toolCallCount > 0 ? null : input.startedAtMs);
  
  
  
  
  if (referenceMs === null) return "quiet";
  const quietForMs = Math.max(0, nowMs - referenceMs);
  if (quietForMs > WORKER_STALL_THRESHOLD_MS) return "stalled";
  if (input.lastActivityAtMs !== null && quietForMs <= WORKER_ACTIVE_WINDOW_MS) {
    return "active";
  }
  return "quiet";
}
