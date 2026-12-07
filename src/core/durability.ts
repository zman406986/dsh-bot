import type { ModelRoute, WorkerRecord, WorkerStatus } from "./types.js";
import type { SummonModelDefaults } from "./session-model-defaults.js";
import type { TodoExternalOrigin } from "./todo-reconciler.js";







export interface DurableWorkerMarker {
  readonly workerId: string;
  
  readonly runId?: string;
  readonly parentSessionId: string;
  readonly streamKey: string;
  readonly title: string;
  
  readonly status: WorkerStatus;
  
  readonly transcriptRef: string | null;
  readonly todoId: string | null;
  





  readonly redriveAttempts?: number;
  

  readonly delivered?: boolean;
  





  readonly external?: TodoExternalOrigin;
  readonly startedAtMs: number;
  readonly updatedAtMs: number;
}



























export interface CompactionBoundary {
  
  readonly sessionId: string;
  
  readonly passSeq: number;
  




  readonly status: "applied";
  
  readonly layer: "microcompact";
  
  readonly trigger: "ratio";
  
  readonly ratio: number;
  
  readonly keepNewest: number;
  
  readonly usedTokens: number;
  
  readonly windowTokens: number;
  
  readonly thresholdTokens: number;
  
  readonly clearedSeqs: readonly number[];
  



  readonly replacementSeqs: readonly number[];
  




  readonly boundarySeq: number;
  
  readonly clearedCount: number;
  
  readonly clearedChars: number;
  
  readonly clearedBytes: number;
  
  readonly freedTokens: number;
  
  readonly updatedAtMs: number;
}















export interface DurableDispatcherMark {
  readonly sessionId: string;
  









  readonly parentSessionId?: string;
  










  readonly generation?: number;
  









  readonly workerModel?: ModelRoute;
}





export type DurableDispatcherMarkAnswer =
  | { readonly kind: "dispatcher"; readonly mark: DurableDispatcherMark }
  | { readonly kind: "not-dispatcher" }
  | { readonly kind: "unknown" };














export interface DurableWorkerSession {
  readonly sessionId: string;
  
  readonly runId?: string;
  





  readonly parentSessionId: string;
}






export interface CompactionBoundaryStore {
  
  writeCompactionBoundary(boundary: CompactionBoundary): void | Promise<void>;
  




  readCompactionBoundary(
    sessionId: string,
  ):
    | CompactionBoundary
    | undefined
    | Promise<CompactionBoundary | undefined>;
}












export interface DurabilityPort {
  
  writeWorkerMarker(marker: DurableWorkerMarker): void | Promise<void>;
  
  readWorkerMarkers(
    parentSessionId: string,
  ): readonly DurableWorkerMarker[] | Promise<readonly DurableWorkerMarker[]>;
  








  listWorkerMarkers?():
    | readonly DurableWorkerMarker[]
    | Promise<readonly DurableWorkerMarker[]>;
  
  deleteWorkerMarker(workerId: string): void | Promise<void>;
  








  writeDispatcherMark?(mark: DurableDispatcherMark): void | Promise<void>;
  



  readDispatcherMark?(
    sessionId: string,
  ):
    | DurableDispatcherMark
    | undefined
    | Promise<DurableDispatcherMark | undefined>;
  






  listDispatcherMarks?():
    | readonly DurableDispatcherMark[]
    | Promise<readonly DurableDispatcherMark[]>;
  















  peekDispatcherMark?(sessionId: string): DurableDispatcherMarkAnswer;
  









  writeWorkerSession?(session: DurableWorkerSession): void | Promise<void>;
  
  readWorkerSession?(
    workerId: string,
  ): DurableWorkerSession | undefined | Promise<DurableWorkerSession | undefined>;
  
  deleteWorkerSession?(workerId: string): void | Promise<void>;
  




  listWorkerSessions?():
    | readonly DurableWorkerSession[]
    | Promise<readonly DurableWorkerSession[]>;
  









  readSessionModelDefaults?(
    sessionId: string,
  ):
    | SummonModelDefaults
    | undefined
    | Promise<SummonModelDefaults | undefined>;
  
  writeSessionModelDefaults?(
    sessionId: string,
    defaults: SummonModelDefaults,
  ): void | Promise<void>;
}










export interface UnknownStateWorker {
  readonly workerId: string;
  
  readonly runId?: string;
  readonly parentSessionId: string;
  readonly streamKey: string;
  readonly title: string;
  
  readonly lastKnownStatus: WorkerStatus;
  readonly transcriptRef: string | null;
  readonly todoId: string | null;
  





  readonly redriveAttempts?: number;
  






  readonly external?: TodoExternalOrigin;
}


export interface RebuildReport {
  
  readonly restored: readonly WorkerRecord[];
  





  readonly unknownState: readonly UnknownStateWorker[];
}











export function toDurableMarker(
  record: WorkerRecord,
  external?: TodoExternalOrigin | null,
  delivered = false,
): DurableWorkerMarker {
  return {
    workerId: record.workerId,
    ...(record.runId !== undefined ? { runId: record.runId } : {}),
    parentSessionId: record.parentSessionId,
    streamKey: record.streamKey,
    title: record.title,
    status: record.status,
    transcriptRef: record.transcriptRef,
    todoId: record.todoId,
    redriveAttempts: record.redriveAttempts,
    delivered,
    ...(external ? { external } : {}),
    startedAtMs: record.startedAtMs,
    updatedAtMs: Date.now(),
  };
}






export interface InMemoryDurability
  extends DurabilityPort,
    CompactionBoundaryStore {
  
  readonly markers: Map<string, DurableWorkerMarker>;
  
  readonly boundaries: Map<string, CompactionBoundary>;
  
  readonly dispatcherMarks: Map<string, DurableDispatcherMark>;
  
  readonly workerSessions: Map<string, DurableWorkerSession>;
  
  readonly sessionModelDefaults: Map<string, SummonModelDefaults>;
}

export function createInMemoryDurability(): InMemoryDurability {
  const markers = new Map<string, DurableWorkerMarker>();
  
  
  const boundaries = new Map<string, CompactionBoundary>();
  
  const dispatcherMarks = new Map<string, DurableDispatcherMark>();
  
  const workerSessions = new Map<string, DurableWorkerSession>();
  
  const sessionModelDefaults = new Map<string, SummonModelDefaults>();
  return {
    markers,
    boundaries,
    dispatcherMarks,
    workerSessions,
    sessionModelDefaults,
    writeWorkerMarker(marker: DurableWorkerMarker): void {
      markers.set(marker.workerId, { ...marker });
    },
    readWorkerMarkers(
      parentSessionId: string,
    ): readonly DurableWorkerMarker[] {
      return [...markers.values()].filter(
        (marker) => marker.parentSessionId === parentSessionId,
      );
    },
    listWorkerMarkers(): readonly DurableWorkerMarker[] {
      return [...markers.values()];
    },
    deleteWorkerMarker(workerId: string): void {
      markers.delete(workerId);
    },
    writeCompactionBoundary(boundary: CompactionBoundary): void {
      boundaries.set(boundary.sessionId, { ...boundary });
    },
    readCompactionBoundary(
      sessionId: string,
    ): CompactionBoundary | undefined {
      return boundaries.get(sessionId);
    },
    writeDispatcherMark(mark: DurableDispatcherMark): void {
      dispatcherMarks.set(mark.sessionId, { ...mark });
    },
    readDispatcherMark(sessionId: string): DurableDispatcherMark | undefined {
      return dispatcherMarks.get(sessionId);
    },
    listDispatcherMarks(): readonly DurableDispatcherMark[] {
      return [...dispatcherMarks.values()];
    },
    
    
    
    peekDispatcherMark(sessionId: string): DurableDispatcherMarkAnswer {
      const mark = dispatcherMarks.get(sessionId);
      return mark === undefined
        ? { kind: "not-dispatcher" }
        : { kind: "dispatcher", mark };
    },
    writeWorkerSession(session: DurableWorkerSession): void {
      workerSessions.set(session.sessionId, { ...session });
    },
    readWorkerSession(workerId: string): DurableWorkerSession | undefined {
      return workerSessions.get(workerId);
    },
    deleteWorkerSession(workerId: string): void {
      workerSessions.delete(workerId);
    },
    listWorkerSessions(): readonly DurableWorkerSession[] {
      return [...workerSessions.values()];
    },
    
    
    readSessionModelDefaults(sessionId: string): SummonModelDefaults | undefined {
      const row = sessionModelDefaults.get(sessionId);
      return row === undefined ? undefined : { ...row };
    },
    writeSessionModelDefaults(
      sessionId: string,
      defaults: SummonModelDefaults,
    ): void {
      sessionModelDefaults.set(sessionId, { ...defaults });
    },
  };
}
