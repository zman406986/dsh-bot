
export type WorkerStatus =
  | "spawned"
  | "running"
  | "steering"
  | "completed"
  | "error"
  | "aborted";

export type TerminalWorkerStatus = Extract<
  WorkerStatus,
  "completed" | "error" | "aborted"
>;

export function isTerminalStatus(status: WorkerStatus): status is TerminalWorkerStatus {
  return status === "completed" || status === "error" || status === "aborted";
}


export interface WorkerRecord {
  workerId: string;
  parentSessionId: string;
  streamKey: string;
  title: string;
  status: WorkerStatus;
  startedAtMs: number;
  toolCallCount: number;
  transcriptRef: string | null;
  todoId: string | null;
  




  redriveAttempts: number;
}





export interface WorkerSummary {
  workerId: string;
  parentSessionId: string;
  streamKey: string;
  title: string;
  status: WorkerStatus;
  startedAtMs: number;
  elapsedMs: number;
  toolCallCount: number;
  transcriptRef: string | null;
  todoId: string | null;
}


export interface SpawnOptions {
  parentSessionId: string;
  streamKey: string;
  title: string;
  



  credentialNames?: readonly string[];
  












  onWorkerId?: (workerId: string) => void;
}







export interface DispatcherSpawnOptions {
  
  parentSessionId: string;
  
  title: string;
  
  prompt: string;
  




  signal?: AbortSignal;
}


export interface DispatcherSpawnResult {
  
  readonly dispatcherId: string;
}


export interface SettledEvent {
  workerId: string;
  status: TerminalWorkerStatus;
  report: string;
  
  transcriptRef?: string;
}


export interface SpawnRequest {
  parentSessionId: string;
  streamKey: string;
  title: string;
  prompt: string;
  
  todoId?: string;
  
  credentialNames?: readonly string[];
}





export type SpawnResult =
  | { readonly ok: true; readonly workerId: string }
  | {
      readonly ok: false;
      readonly reason: "duplicate-stream-key";
      readonly detail: string;
    }
  | {
      






      readonly ok: false;
      readonly reason: "stream-key-held-by-unknown-state";
      readonly detail: string;
    };





export type SteerResult =
  | {
      readonly ok: true;
      







      readonly dormant?: true;
    }
  | {
      readonly ok: false;
      readonly reason: "unknown-worker" | "not-running";
      readonly detail: string;
    };





export type StopResult =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly reason: "already-settled";
      readonly detail: string;
    };
