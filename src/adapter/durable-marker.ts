import type {
  CompactionBoundary,
  CompactionBoundaryStore,
  DurableDispatcherMark,
  DurableDispatcherMarkAnswer,
  DurableWorkerMarker,
  DurableWorkerSession,
  DurabilityPort,
} from "../core/durability.js";
import {
  modelChoiceRowKey,
  parseModelChoiceState,
  type ModelChoiceRowStore,
  type ModelChoiceState,
} from "../core/model-choice.js";
import {
  parseSummonModelDefaultsRow,
  type SummonModelDefaults,
} from "../core/session-model-defaults.js";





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




















export const MODEL_CHOICE_TABLE_NAME = "model_choice";














export const SESSION_MODEL_DEFAULTS_TABLE_NAME = "session_model_defaults";






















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






const WORKER_STATUSES: readonly string[] = [
  "spawned",
  "running",
  "steering",
  "completed",
  "error",
  "aborted",
];

function parseWorkerMarker(value: unknown): DurableWorkerMarker {
  if (typeof value !== "object" || value === null) {
    throw new Error("worker marker must be an object");
  }
  const m = value as Record<string, unknown>;
  if (m.runId !== undefined && (typeof m.runId !== "string" || m.runId.length === 0)) {
    throw new Error("worker marker.runId must be a non-empty string");
  }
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
  
  
  
  if (typeof m.status !== "string" || !WORKER_STATUSES.includes(m.status)) {
    throw new Error("worker marker.status must be a known worker status");
  }
  if (m.transcriptRef !== null && typeof m.transcriptRef !== "string") {
    throw new Error("worker marker.transcriptRef must be string or null");
  }
  if (m.todoId !== null && typeof m.todoId !== "string") {
    throw new Error("worker marker.todoId must be string or null");
  }
  
  
  if (
    m.redriveAttempts !== undefined &&
    (typeof m.redriveAttempts !== "number" ||
      !Number.isFinite(m.redriveAttempts))
  ) {
    throw new Error("worker marker.redriveAttempts must be a finite number");
  }
  
  
  
  if (m.external !== undefined) {
    const external = m.external;
    if (typeof external !== "object" || external === null) {
      throw new Error("worker marker.external must be an object");
    }
    const e = external as Record<string, unknown>;
    if (e.kind !== "inbox") {
      throw new Error("worker marker.external.kind must be 'inbox'");
    }
    if (typeof e.jobId !== "string" || e.jobId.length === 0) {
      throw new Error(
        "worker marker.external.jobId must be a non-empty string",
      );
    }
    if (typeof e.jobDir !== "string" || e.jobDir.length === 0) {
      throw new Error(
        "worker marker.external.jobDir must be a non-empty string",
      );
    }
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
  
  
  
  
  const clearedSeqs = b.clearedSeqs as readonly number[];
  const replacementSeqs = b.replacementSeqs as readonly number[];
  if (clearedSeqs.length !== replacementSeqs.length) {
    throw new Error(
      "compaction boundary.clearedSeqs and replacementSeqs must have equal length",
    );
  }
  if (replacementSeqs.length === 0) {
    throw new Error("compaction boundary.replacementSeqs must not be empty");
  }
  if (b.boundarySeq !== replacementSeqs[replacementSeqs.length - 1]) {
    throw new Error(
      "compaction boundary.boundarySeq must be the last replacement seq",
    );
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
  if (m.workerModel !== undefined) {
    const route = m.workerModel;
    
    
    const plainObject =
      typeof route === "object" && route !== null && !Array.isArray(route);
    const w = (plainObject ? route : {}) as Record<string, unknown>;
    const malformed =
      !plainObject ||
      typeof w.provider !== "string" ||
      w.provider.length === 0 ||
      typeof w.model !== "string" ||
      w.model.length === 0;
    if (malformed) {
      
      
      
      try {
        console.warn(
          `[multitask-dispatcher] dispatcher mark for ${m.sessionId} carried a malformed workerModel; the default was dropped.`,
        );
      } catch {
        
      }
      const { workerModel: _dropped, ...rest } = m;
      return rest as unknown as DurableDispatcherMark;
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
  if (s.runId !== undefined && (typeof s.runId !== "string" || s.runId.length === 0)) {
    throw new Error("worker session.runId must be a non-empty string");
  }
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










function parseModelChoice(value: unknown): ModelChoiceState {
  return parseModelChoiceState(value);
}

const modelChoiceValueSchema = {
  parse: parseModelChoice,
};

const sessionModelDefaultsValueSchema = {
  parse: parseSummonModelDefaultsRow,
};


export function markerDomainSpec(): unknown {
  return {
    name: MARKER_DOMAIN_NAME,
    version: DOMAIN_VERSION,
    
    
    
    
    
    layout: "per-record",
    compatibleVersions: DOMAIN_LEGACY_VERSIONS,
    
    
    
    
    
    
    
    
    
    
    
    
    
    
    
    
    
    
    invalidRecords: "backup-and-skip",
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
      [MODEL_CHOICE_TABLE_NAME]: {
        valueSchema: modelChoiceValueSchema,
      },
      [SESSION_MODEL_DEFAULTS_TABLE_NAME]: {
        valueSchema: sessionModelDefaultsValueSchema,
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
  
  readonly modelChoice: ModelChoiceRowStore;
  
  dispose(): Promise<void>;
}








const DOMAIN_OPEN_RETRY_BASE_MS = 100;
const DOMAIN_OPEN_RETRY_MAX_MS = 30_000;


export type ActiveProfileSource = "profile-context" | "argv" | "fallback";


export interface ActiveProfileName {
  readonly name: string;
  readonly source: ActiveProfileSource;
}

function profileContextName(value: unknown): string | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const name = (value as { name?: unknown }).name;
  return typeof name === "string" && name.trim().length > 0
    ? name.trim()
    : undefined;
}







function profileFromArgv(args: readonly string[]): string | undefined {
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === undefined) continue;
    if (arg.startsWith("--profile=")) {
      const candidate = arg.slice("--profile=".length).trim();
      if (candidate.length > 0) return candidate;
    }
    if (arg === "--profile") {
      const candidate = args[index + 1]?.trim();
      if (candidate !== undefined && candidate.length > 0 && !candidate.startsWith("-")) {
        return candidate;
      }
    }
  }
  const positional = args[0]?.trim();
  if (
    positional !== undefined &&
    positional.length > 0 &&
    !positional.startsWith("-") &&
    positional !== "plugin"
  ) {
    return positional;
  }
  return undefined;
}








export function resolveActiveProfileName(
  profileContext: unknown,
  args: readonly string[] = process.argv.slice(2),
): ActiveProfileName {
  const fromContext = profileContextName(profileContext);
  if (fromContext !== undefined) {
    return { name: fromContext, source: "profile-context" };
  }
  const fromArgv = profileFromArgv(args);
  if (fromArgv !== undefined) {
    return { name: fromArgv, source: "argv" };
  }
  return { name: "unknown", source: "fallback" };
}


export interface StorageDomainDurabilityOptions {
  



  readonly modelChoiceProfile?: string;
}













export function createStorageDomainDurability(
  storageDomain: StorageDomainLike,
  options: StorageDomainDurabilityOptions = {},
): StorageDomainDurability {
  const profileName = options.modelChoiceProfile?.trim();
  const modelChoiceKey = modelChoiceRowKey(
    profileName !== undefined && profileName.length > 0 ? profileName : "unknown",
  );
  let domainPromise: Promise<DomainLike> | null = null;
  






  let openedDomain: DomainLike | null = null;
  let disposed = false;
  






  let openFailures = 0;
  let retryOpenAtMs = 0;
  let lastOpenError: unknown = null;
  
  let inFlight = 0;
  let idleWaiters: Array<() => void> = [];
  let disposePromise: Promise<void> | null = null;

  function finishOperation(): void {
    inFlight -= 1;
    if (inFlight > 0) return;
    const waiters = idleWaiters;
    idleWaiters = [];
    for (const resolve of waiters) resolve();
  }

  async function trackOperation<T>(operation: () => Promise<T>): Promise<T> {
    inFlight += 1;
    try {
      return await operation();
    } finally {
      finishOperation();
    }
  }

  function whenIdle(): Promise<void> {
    if (inFlight === 0) return Promise.resolve();
    return new Promise((resolve) => {
      idleWaiters.push(resolve);
    });
  }

  function openDomain(): Promise<DomainLike> {
    
    
    const attempt = Promise.resolve()
      .then(() => storageDomain.open(markerDomainSpec()))
      .then(
        (domain) => {
          openedDomain = domain;
          openFailures = 0;
          retryOpenAtMs = 0;
          lastOpenError = null;
          return domain;
        },
        (error: unknown) => {
          openFailures += 1;
          const backoffMs = Math.min(
            DOMAIN_OPEN_RETRY_BASE_MS * 2 ** Math.min(openFailures - 1, 20),
            DOMAIN_OPEN_RETRY_MAX_MS,
          );
          retryOpenAtMs = Date.now() + backoffMs;
          lastOpenError = error;
          
          
          domainPromise = null;
          throw error;
        },
      );
    domainPromise = attempt;
    return attempt;
  }

  function ensureDomain(): Promise<DomainLike> {
    if (disposed) {
      return Promise.reject(new Error("marker store disposed"));
    }
    if (domainPromise !== null) return domainPromise;
    if (openFailures > 0 && Date.now() < retryOpenAtMs) {
      
      
      return Promise.reject(
        lastOpenError instanceof Error
          ? lastOpenError
          : new Error("marker store open failed; retry is backing off"),
      );
    }
    return openDomain();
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

  function ensureSessionModelDefaultsTable(): Promise<
    KvTableLike<SummonModelDefaults>
  > {
    
    return ensureDomain().then(
      (domain) =>
        domain.table(
          SESSION_MODEL_DEFAULTS_TABLE_NAME,
        ) as unknown as KvTableLike<SummonModelDefaults>,
    );
  }

  function ensureModelChoiceTable(): Promise<KvTableLike<ModelChoiceState>> {
    
    
    return ensureDomain().then(
      (domain) =>
        domain.table(MODEL_CHOICE_TABLE_NAME) as unknown as KvTableLike<ModelChoiceState>,
    );
  }

  const inbox: InboxCheckpointStore = {
    async record(entry: InboxJobCheckpoint): Promise<void> {
      return trackOperation(async () => {
        const table = await ensureInboxTable();
        await table.put(entry.jobId, entry);
      });
    },

    async get(jobId: string): Promise<InboxJobCheckpoint | undefined> {
      return trackOperation(async () => {
        const table = await ensureInboxTable();
        return table.get(jobId);
      });
    },

    async list(): Promise<readonly InboxJobCheckpoint[]> {
      return trackOperation(async () => {
        const table = await ensureInboxTable();
        const out: InboxJobCheckpoint[] = [];
        for (const [, entry] of table.entries()) {
          out.push(entry);
        }
        return out;
      });
    },
  };

  const modelChoice: ModelChoiceRowStore = {
    key: modelChoiceKey,

    async read(): Promise<ModelChoiceState | undefined> {
      return trackOperation(async () => {
        const table = await ensureModelChoiceTable();
        return table.get(modelChoiceKey);
      });
    },

    async write(state: ModelChoiceState): Promise<void> {
      return trackOperation(async () => {
        const table = await ensureModelChoiceTable();
        
        
        await table.put(modelChoiceKey, state);
      });
    },
  };

  return {
    inbox,
    modelChoice,

    async writeWorkerMarker(marker: DurableWorkerMarker): Promise<void> {
      return trackOperation(async () => {
        const table = await ensureTable();
        await table.put(marker.workerId, marker);
      });
    },

    async readWorkerMarkers(
      parentSessionId: string,
    ): Promise<readonly DurableWorkerMarker[]> {
      return trackOperation(async () => {
        const table = await ensureTable();
        const out: DurableWorkerMarker[] = [];
        for (const [, marker] of table.entries()) {
          if (marker.parentSessionId === parentSessionId) {
            out.push(marker);
          }
        }
        return out;
      });
    },

    
    
    
    
    async listWorkerMarkers(): Promise<readonly DurableWorkerMarker[]> {
      return trackOperation(async () => {
        const table = await ensureTable();
        const out: DurableWorkerMarker[] = [];
        for (const [, marker] of table.entries()) {
          out.push(marker);
        }
        return out;
      });
    },

    async deleteWorkerMarker(workerId: string): Promise<void> {
      return trackOperation(async () => {
        const table = await ensureTable();
        await table.delete(workerId);
      });
    },

    
    
    
    async writeCompactionBoundary(
      boundary: CompactionBoundary,
    ): Promise<void> {
      return trackOperation(async () => {
        const table = await ensureBoundaryTable();
        await table.put(boundary.sessionId, boundary);
      });
    },

    async readCompactionBoundary(
      sessionId: string,
    ): Promise<CompactionBoundary | undefined> {
      return trackOperation(async () => {
        const table = await ensureBoundaryTable();
        return table.get(sessionId);
      });
    },

    
    
    async writeDispatcherMark(mark: DurableDispatcherMark): Promise<void> {
      return trackOperation(async () => {
        const table = await ensureDispatcherTable();
        await table.put(mark.sessionId, mark);
      });
    },

    async readDispatcherMark(
      sessionId: string,
    ): Promise<DurableDispatcherMark | undefined> {
      return trackOperation(async () => {
        const table = await ensureDispatcherTable();
        return table.get(sessionId);
      });
    },

    
    
    
    async listDispatcherMarks(): Promise<readonly DurableDispatcherMark[]> {
      return trackOperation(async () => {
        const table = await ensureDispatcherTable();
        const out: DurableDispatcherMark[] = [];
        for (const [, mark] of table.entries()) {
          out.push(mark);
        }
        return out;
      });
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
      return trackOperation(async () => {
        const table = await ensureWorkerSessionTable();
        await table.put(session.sessionId, session);
      });
    },

    async readWorkerSession(
      workerId: string,
    ): Promise<DurableWorkerSession | undefined> {
      return trackOperation(async () => {
        const table = await ensureWorkerSessionTable();
        return table.get(workerId);
      });
    },

    async deleteWorkerSession(workerId: string): Promise<void> {
      return trackOperation(async () => {
        const table = await ensureWorkerSessionTable();
        await table.delete(workerId);
      });
    },

    
    
    async listWorkerSessions(): Promise<readonly DurableWorkerSession[]> {
      return trackOperation(async () => {
        const table = await ensureWorkerSessionTable();
        const out: DurableWorkerSession[] = [];
        for (const [, session] of table.entries()) {
          out.push(session);
        }
        return out;
      });
    },

    
    
    async readSessionModelDefaults(
      sessionId: string,
    ): Promise<SummonModelDefaults | undefined> {
      return trackOperation(async () => {
        const table = await ensureSessionModelDefaultsTable();
        return table.get(sessionId);
      });
    },

    async writeSessionModelDefaults(
      sessionId: string,
      defaults: SummonModelDefaults,
    ): Promise<void> {
      return trackOperation(async () => {
        const table = await ensureSessionModelDefaultsTable();
        await table.put(sessionId, defaults);
      });
    },

    dispose(): Promise<void> {
      
      
      if (disposePromise === null) {
        disposePromise = closeDomain();
      }
      return disposePromise;
    },
  };

  async function closeDomain(): Promise<void> {
    disposed = true;
    
    
    openedDomain = null;
    try {
      
      
      
      await whenIdle();
      if (domainPromise !== null) {
        const domain = await domainPromise;
        await domain.close();
      }
    } catch (error) {
      
      
      
      try {
        console.warn(
          "[multitask-dispatcher] marker store dispose failed:",
          error,
        );
      } catch {
        
      }
    } finally {
      domainPromise = null;
    }
  }
}
