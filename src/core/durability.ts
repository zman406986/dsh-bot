import type { WorkerRecord, WorkerStatus } from "./types.js";
import type { TodoExternalOrigin } from "./todo-reconciler.js";







export interface DurableWorkerMarker {
  readonly workerId: string;
  readonly parentSessionId: string;
  readonly streamKey: string;
  readonly title: string;
  
  readonly status: WorkerStatus;
  
  readonly transcriptRef: string | null;
  readonly todoId: string | null;
  





  readonly redriveAttempts?: number;
  





  readonly external?: TodoExternalOrigin;
  readonly startedAtMs: number;
  readonly updatedAtMs: number;
}







export interface DurabilityPort {
  
  writeWorkerMarker(marker: DurableWorkerMarker): void | Promise<void>;
  
  readWorkerMarkers(
    parentSessionId: string,
  ): readonly DurableWorkerMarker[] | Promise<readonly DurableWorkerMarker[]>;
  
  deleteWorkerMarker(workerId: string): void | Promise<void>;
}









export interface UnknownStateWorker {
  readonly workerId: string;
  readonly parentSessionId: string;
  readonly streamKey: string;
  readonly title: string;
  
  readonly lastKnownStatus: WorkerStatus;
  readonly transcriptRef: string | null;
  readonly todoId: string | null;
}


export interface RebuildReport {
  
  readonly restored: readonly WorkerRecord[];
  





  readonly unknownState: readonly UnknownStateWorker[];
}







export function toDurableMarker(
  record: WorkerRecord,
  external?: TodoExternalOrigin | null,
): DurableWorkerMarker {
  return {
    workerId: record.workerId,
    parentSessionId: record.parentSessionId,
    streamKey: record.streamKey,
    title: record.title,
    status: record.status,
    transcriptRef: record.transcriptRef,
    todoId: record.todoId,
    redriveAttempts: record.redriveAttempts,
    ...(external ? { external } : {}),
    startedAtMs: record.startedAtMs,
    updatedAtMs: Date.now(),
  };
}






export interface InMemoryDurability extends DurabilityPort {
  
  readonly markers: Map<string, DurableWorkerMarker>;
}

export function createInMemoryDurability(): InMemoryDurability {
  const markers = new Map<string, DurableWorkerMarker>();
  return {
    markers,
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
    deleteWorkerMarker(workerId: string): void {
      markers.delete(workerId);
    },
  };
}
