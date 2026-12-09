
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
  
  runId?: string;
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






export interface ModelRoute {
  readonly provider: string;
  readonly model: string;
  readonly reasoningEffort?: string;
}


export interface SpawnOptions {
  parentSessionId: string;
  streamKey: string;
  title: string;
  



  credentialNames?: readonly string[];
  












  onWorkerId?: (workerId: string) => void;
  




  model?: ModelRoute;
}










export interface AdoptSpawnedWorkerRequest {
  
  readonly workerId: string;
  
  readonly parentSessionId: string;
  




  readonly label?: string | null;
  
  readonly runId?: string;
}





export type ModelOptionPurpose = "leader" | "worker" | "worker-default";


export type ModelResolutionFailure =
  | "unknown-model"
  | "ambiguous-model"
  | "catalog-unavailable"
  | "catalog-error";






export type ModelOptionResolution =
  | { kind: "absent" }
  | { kind: "resolved"; route: ModelRoute }
  | {
      kind: "fallback";
      requested: string;
      reason: ModelResolutionFailure;
      
      detail?: string;
    };






export interface ModelFallbackNotice {
  readonly option: "model" | "worker_model";
  readonly requested: string;
  readonly reason: ModelResolutionFailure;
}







export interface DispatcherSpawnOptions {
  
  parentSessionId: string;
  




  title: string;
  
  prompt: string;
  



  model?: ModelRoute;
  




  workerModel?: ModelRoute;
  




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
  
  runId?: string;
}


export interface SpawnRequest {
  parentSessionId: string;
  streamKey: string;
  title: string;
  prompt: string;
  
  todoId?: string;
  
  credentialNames?: readonly string[];
  



  model?: ModelRoute;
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
      readonly reason:
        | "unknown-worker"
        | "not-running"
        



        | "already-reviving";
      readonly detail: string;
    };





export type StopResult =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly reason: "already-settled";
      readonly detail: string;
    };
