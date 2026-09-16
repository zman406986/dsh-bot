import {
  isTerminalStatus,
  type TerminalWorkerStatus,
  type WorkerStatus,
} from "./types.js";





export type WorkerEvent =
  | { readonly type: "turn-started" }
  | { readonly type: "steer-received" }
  | { readonly type: "steer-injected" }
  | { readonly type: "aborted" }
  | { readonly type: "settled"; readonly status: TerminalWorkerStatus };













export function canTransition(from: WorkerStatus, event: WorkerEvent): boolean {
  if (isTerminalStatus(from)) return false;
  switch (event.type) {
    case "turn-started":
      return from === "spawned";
    case "steer-received":
      return from === "running";
    case "steer-injected":
      return from === "steering";
    case "aborted":
    case "settled":
      
      return true;
  }
}





export function applyEvent(
  from: WorkerStatus,
  event: WorkerEvent,
): WorkerStatus | null {
  if (!canTransition(from, event)) return null;
  switch (event.type) {
    case "turn-started":
    case "steer-injected":
      return "running";
    case "steer-received":
      return "steering";
    case "aborted":
      return "aborted";
    case "settled":
      return event.status;
  }
}
