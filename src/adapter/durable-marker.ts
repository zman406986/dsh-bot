import type {
  CompactionBoundary,
  CompactionBoundaryStore,
  DurableDispatcherMark,
  DurableDispatcherMarkAnswer,
  DurableWorkerMarker,
  DurableWorkerSession,
  DurabilityPort,
} from "../core/durability.js";





export interface KvTableLike<V> {
  get(key: string): V | undefined;
  entries(): IterableIterator<[string, V]>;
  put(key: string, value: V): Promise<void>;
  delete(key: string): Promise<boolean>;
}

export interface DomainLike {
  table(name: string): KvTableLike<DurableWorkerMarker>;
  close(): Promise<void>;
}

export interface StorageDomainLike {
  open(spec: unknown): Promise<DomainLike>;
}


export const MARKER_DOMAIN_NAME = "multitask_dispatcher";
export const MARKER_TABLE_NAME = "worker_markers";

export const INBOX_TABLE_NAME = "inbox_jobs";





export const COMPACTION_BOUNDARY_TABLE_NAME = "compaction_boundaries";










export const DISPATCHER_SESSION_TABLE_NAME = "dispatcher_sessions";














export const WORKER_SESSION_TABLE_NAME = "worker_sessions";



















export const DOMAIN_VERSION = 2;




































export const DOMAIN_LEGACY_VERSIONS: readonly number[] = [1];







export type InboxJobState =
  | "claimed"
  | "presented"
  | "replied"
  | "failed"
  | "cancelled";

export interface InboxJobCheckpoint {
  readonly jobId: string;
  readonly state: InboxJobState;
  





  readonly jobDir: string;
  
  readonly sessionId: string | null;
  
  readonly todoId: string | null;
  readonly claimedAtMs: number;
  readonly presentedAtMs: null | number;
  
  readonly endedAtMs: null | number;
  
  readonly presentAttempts: number;
}






function parseWorkerMarker(value: unknown): DurableWorkerMarker {
  if (typeof value !== "object" || value === null) {
    throw new Error("worker marker must be an object");
  }
  const m = value as Record<string, unknown>;
  if (typeof m.workerId !== "string" || m.workerId.length === 0) {
    throw new Error("worker marker.workerId must be a non-empty string");
  }
  if (typeof m.parentSessionId !== "string") {
    throw new Error("worker marker.parentSessionId must be a string");
  }
  if (typeof m.streamKey !== "string") {
    throw new Error("worker marker.streamKey must be a string");
  }
  if (typeof m.title !== "string") {
    throw new Error("worker marker.title must be a string");
  }
  if (typeof m.status !== "string") {
    throw new Error("worker marker.status must be a string");
  }
  if (m.transcriptRef !== null && typeof m.transcriptRef !== "string") {
    throw new Error("worker marker.transcriptRef must be string or null");
  }
  if (m.todoId !== null && typeof m.todoId !== "string") {
    throw new Error("worker marker.todoId must be string or null");
  }
  if (typeof m.startedAtMs !== "number") {
    throw new Error("worker marker.startedAtMs must be a number");
  }
  if (typeof m.updatedAtMs !== "number") {
    throw new Error("worker marker.updatedAtMs must be a number");
  }
  return value as DurableWorkerMarker;
}

const markerValueSchema = {
  parse: parseWorkerMarker,
};

const INBOX_STATES: readonly string[] = [
  "claimed",
  "presented",
  "replied",
  "failed",
  "cancelled",
];


function parseInboxCheckpoint(value: unknown): InboxJobCheckpoint {
  if (typeof value !== "object" || value === null) {
    throw new Error("inbox checkpoint must be an object");
  }
  const c = value as Record<string, unknown>;
  if (typeof c.jobId !== "string" || c.jobId.length === 0) {
    throw new Error("inbox checkpoint.jobId must be a non-empty string");
  }
  if (
    typeof c.state !== "string" ||
    !INBOX_STATES.includes(c.state)
  ) {
    throw new Error("inbox checkpoint.state must be a known state");
  }
  if (typeof c.jobDir !== "string" || c.jobDir.length === 0) {
    throw new Error("inbox checkpoint.jobDir must be a non-empty string");
  }
  if (c.sessionId !== null && typeof c.sessionId !== "string") {
    throw new Error("inbox checkpoint.sessionId must be string or null");
  }
  if (c.todoId !== null && typeof c.todoId !== "string") {
    throw new Error("inbox checkpoint.todoId must be string or null");
  }
  if (typeof c.claimedAtMs !== "number") {
    throw new Error("inbox checkpoint.claimedAtMs must be a number");
  }
  if (
    c.presentedAtMs !== null &&
    typeof c.presentedAtMs !== "number"
  ) {
    throw new Error("inbox checkpoint.presentedAtMs must be number or null");
  }
  if (c.endedAtMs !== null && typeof c.endedAtMs !== "number") {
    throw new Error("inbox checkpoint.endedAtMs must be number or null");
  }
  if (typeof c.presentAttempts !== "number") {
    throw new Error("inbox checkpoint.presentAttempts must be a number");
  }
  return value as InboxJobCheckpoint;
}

const inboxValueSchema = {
  parse: parseInboxCheckpoint,
};






function parseCompactionBoundary(value: unknown): CompactionBoundary {
  if (typeof value !== "object" || value === null) {
    throw new Error("compaction boundary must be an object");
  }
  const b = value as Record<string, unknown>;
  if (typeof b.sessionId !== "string" || b.sessionId.length === 0) {
    throw new Error("compaction boundary.sessionId must be a non-empty string");
  }
  if (typeof b.passSeq !== "number" || !Number.isInteger(b.passSeq) || b.passSeq < 0) {
    throw new Error("compaction boundary.passSeq must be a non-negative integer");
  }
  if (b.status !== "applied") {
    throw new Error("compaction boundary.status must be 'applied'");
  }
  if (b.layer !== "microcompact") {
    throw new Error("compaction boundary.layer must be 'microcompact'");
  }
  if (b.trigger !== "ratio") {
    throw new Error("compaction boundary.trigger must be 'ratio'");
  }
  for (const field of ["ratio", "keepNewest", "usedTokens", "windowTokens"]) {
    if (typeof b[field] !== "number") {
      throw new Error(`compaction boundary.${field} must be a number`);
    }
  }
  for (const field of [
    "thresholdTokens",
    "boundarySeq",
    "clearedCount",
    "clearedChars",
    "clearedBytes",
    "freedTokens",
    "updatedAtMs",
  ]) {
    if (typeof b[field] !== "number") {
      throw new Error(`compaction boundary.${field} must be a number`);
    }
  }
  for (const field of ["clearedSeqs", "replacementSeqs"]) {
    const list = b[field];
    if (!Array.isArray(list) || !list.every((seq) => typeof seq === "number")) {
      throw new Error(`compaction boundary.${field} must be a number array`);
    }
  }
  return value as CompactionBoundary;
}

const compactionBoundaryValueSchema = {
  parse: parseCompactionBoundary,
};













function parseDispatcherMark(value: unknown): DurableDispatcherMark {
  if (typeof value !== "object" || value === null) {
    throw new Error("dispatcher mark must be an object");
  }
  const m = value as Record<string, unknown>;
  if (typeof m.sessionId !== "string" || m.sessionId.length === 0) {
    throw new Error("dispatcher mark.sessionId must be a non-empty string");
  }
  if (
    m.parentSessionId !== undefined &&
    typeof m.parentSessionId !== "string"
  ) {
    throw new Error("dispatcher mark.parentSessionId must be a string");
  }
  if (m.generation !== undefined) {
    if (
      typeof m.generation !== "number" ||
      !Number.isInteger(m.generation) ||
      m.generation < 2
    ) {
      throw new Error(
        "dispatcher mark.generation must be an integer >= 2 when present",
      );
    }
  }
  return value as DurableDispatcherMark;
}

const dispatcherMarkValueSchema = {
  parse: parseDispatcherMark,
};







function parseWorkerSession(value: unknown): DurableWorkerSession {
  if (typeof value !== "object" || value === null) {
    throw new Error("worker session must be an object");
  }
  const s = value as Record<string, unknown>;
  if (typeof s.sessionId !== "string" || s.sessionId.length === 0) {
    throw new Error("worker session.sessionId must be a non-empty string");
  }
  if (typeof s.parentSessionId !== "string" || s.parentSessionId.length === 0) {
    throw new Error("worker session.parentSessionId must be a non-empty string");
  }
  return value as DurableWorkerSession;
}

const workerSessionValueSchema = {
  parse: parseWorkerSession,
};


export function markerDomainSpec(): unknown {
  return {
    name: MARKER_DOMAIN_NAME,
    version: DOMAIN_VERSION,
    
    
    
    
    
    layout: "per-record",
    compatibleVersions: DOMAIN_LEGACY_VERSIONS,
    tables: {
      [MARKER_TABLE_NAME]: {
        valueSchema: markerValueSchema,
      },
      [INBOX_TABLE_NAME]: {
        valueSchema: inboxValueSchema,
      },
      [COMPACTION_BOUNDARY_TABLE_NAME]: {
        valueSchema: compactionBoundaryValueSchema,
      },
      [DISPATCHER_SESSION_TABLE_NAME]: {
        valueSchema: dispatcherMarkValueSchema,
      },
      [WORKER_SESSION_TABLE_NAME]: {
        valueSchema: workerSessionValueSchema,
      },
    },
  };
}


export interface InboxCheckpointStore {
  
  record(entry: InboxJobCheckpoint): Promise<void>;
  get(jobId: string): Promise<InboxJobCheckpoint | undefined>;
  
  list(): Promise<readonly InboxJobCheckpoint[]>;
}


export interface StorageDomainDurability
  extends DurabilityPort,
    CompactionBoundaryStore {
  
  readonly inbox: InboxCheckpointStore;
  
  dispose(): Promise<void>;
}











export function createStorageDomainDurability(
  storageDomain: StorageDomainLike,
): StorageDomainDurability {
  let domainPromise: Promise<DomainLike> | null = null;
  






  let openedDomain: DomainLike | null = null;
  let disposed = false;

  function ensureDomain(): Promise<DomainLike> {
    if (disposed) {
      return Promise.reject(new Error("marker store disposed"));
    }
    if (domainPromise === null) {
      domainPromise = storageDomain.open(markerDomainSpec()).then((domain) => {
        openedDomain = domain;
        return domain;
      });
    }
    return domainPromise;
  }

  function ensureTable(): Promise<KvTableLike<DurableWorkerMarker>> {
    return ensureDomain().then((domain) => domain.table(MARKER_TABLE_NAME));
  }

  function ensureInboxTable(): Promise<KvTableLike<InboxJobCheckpoint>> {
    
    
    
    
    return ensureDomain().then(
      (domain) =>
        domain.table(INBOX_TABLE_NAME) as unknown as KvTableLike<InboxJobCheckpoint>,
    );
  }

  function ensureBoundaryTable(): Promise<KvTableLike<CompactionBoundary>> {
    
    return ensureDomain().then(
      (domain) =>
        domain.table(
          COMPACTION_BOUNDARY_TABLE_NAME,
        ) as unknown as KvTableLike<CompactionBoundary>,
    );
  }

  function ensureDispatcherTable(): Promise<KvTableLike<DurableDispatcherMark>> {
    
    return ensureDomain().then(
      (domain) =>
        domain.table(
          DISPATCHER_SESSION_TABLE_NAME,
        ) as unknown as KvTableLike<DurableDispatcherMark>,
    );
  }

  function ensureWorkerSessionTable(): Promise<KvTableLike<DurableWorkerSession>> {
    
    return ensureDomain().then(
      (domain) =>
        domain.table(
          WORKER_SESSION_TABLE_NAME,
        ) as unknown as KvTableLike<DurableWorkerSession>,
    );
  }

  const inbox: InboxCheckpointStore = {
    async record(entry: InboxJobCheckpoint): Promise<void> {
      const table = await ensureInboxTable();
      await table.put(entry.jobId, entry);
    },

    async get(jobId: string): Promise<InboxJobCheckpoint | undefined> {
      const table = await ensureInboxTable();
      return table.get(jobId);
    },

    async list(): Promise<readonly InboxJobCheckpoint[]> {
      const table = await ensureInboxTable();
      const out: InboxJobCheckpoint[] = [];
      for (const [, entry] of table.entries()) {
        out.push(entry);
      }
      return out;
    },
  };

  return {
    inbox,

    async writeWorkerMarker(marker: DurableWorkerMarker): Promise<void> {
      const table = await ensureTable();
      await table.put(marker.workerId, marker);
    },

    async readWorkerMarkers(
      parentSessionId: string,
    ): Promise<readonly DurableWorkerMarker[]> {
      const table = await ensureTable();
      const out: DurableWorkerMarker[] = [];
      for (const [, marker] of table.entries()) {
        if (marker.parentSessionId === parentSessionId) {
          out.push(marker);
        }
      }
      return out;
    },

    async deleteWorkerMarker(workerId: string): Promise<void> {
      const table = await ensureTable();
      await table.delete(workerId);
    },

    
    
    
    async writeCompactionBoundary(
      boundary: CompactionBoundary,
    ): Promise<void> {
      const table = await ensureBoundaryTable();
      await table.put(boundary.sessionId, boundary);
    },

    async readCompactionBoundary(
      sessionId: string,
    ): Promise<CompactionBoundary | undefined> {
      const table = await ensureBoundaryTable();
      return table.get(sessionId);
    },

    
    
    async writeDispatcherMark(mark: DurableDispatcherMark): Promise<void> {
      const table = await ensureDispatcherTable();
      await table.put(mark.sessionId, mark);
    },

    async readDispatcherMark(
      sessionId: string,
    ): Promise<DurableDispatcherMark | undefined> {
      const table = await ensureDispatcherTable();
      return table.get(sessionId);
    },

    
    
    
    async listDispatcherMarks(): Promise<readonly DurableDispatcherMark[]> {
      const table = await ensureDispatcherTable();
      const out: DurableDispatcherMark[] = [];
      for (const [, mark] of table.entries()) {
        out.push(mark);
      }
      return out;
    },

    
    
    
    
    
    
    peekDispatcherMark(sessionId: string): DurableDispatcherMarkAnswer {
      const domain = openedDomain;
      if (domain === null) {
        return { kind: "unknown" };
      }
      let mark: DurableDispatcherMark | undefined;
      try {
        
        
        const table = domain.table(
          DISPATCHER_SESSION_TABLE_NAME,
        ) as unknown as KvTableLike<DurableDispatcherMark>;
        mark = table.get(sessionId);
      } catch (error) {
        
        
        void error;
        return { kind: "unknown" };
      }
      return mark === undefined
        ? { kind: "not-dispatcher" }
        : { kind: "dispatcher", mark };
    },

    
    
    
    async writeWorkerSession(session: DurableWorkerSession): Promise<void> {
      const table = await ensureWorkerSessionTable();
      await table.put(session.sessionId, session);
    },

    async readWorkerSession(
      workerId: string,
    ): Promise<DurableWorkerSession | undefined> {
      const table = await ensureWorkerSessionTable();
      return table.get(workerId);
    },

    async deleteWorkerSession(workerId: string): Promise<void> {
      const table = await ensureWorkerSessionTable();
      await table.delete(workerId);
    },

    
    
    async listWorkerSessions(): Promise<readonly DurableWorkerSession[]> {
      const table = await ensureWorkerSessionTable();
      const out: DurableWorkerSession[] = [];
      for (const [, session] of table.entries()) {
        out.push(session);
      }
      return out;
    },

    async dispose(): Promise<void> {
      if (disposed) return;
      disposed = true;
      if (domainPromise !== null) {
        const domain = await domainPromise;
        await domain.close();
      }
    },
  };
}
