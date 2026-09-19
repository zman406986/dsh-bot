import type { WorkerStatus, WorkerSummary } from "./types.js";
import { isTerminalStatus } from "./types.js";
import { ACCESS_CLASSES, type AccessClass, type AccessTicket } from "./access-types.js";
import type { TodoItem } from "./todo-reconciler.js";
import { RECENT_RESULT_EXCERPT_CHARS, clampRecentResultExcerpt } from "./report-clamp.js";



































export const ROSTER_SNAPSHOT_SCHEMA_VERSION = 4;







export const ROSTER_STALE_WINDOW_MS = 60_000;







export const ROSTER_STATUS_KEYS: readonly WorkerStatus[] = [
  "spawned",
  "running",
  "steering",
  "completed",
  "error",
  "aborted",
];

const STATUS_SET: ReadonlySet<string> = new Set(ROSTER_STATUS_KEYS);
const ACCESS_CLASS_SET: ReadonlySet<string> = new Set(ACCESS_CLASSES);


export const ROSTER_SETTINGS_KEY = "roster";



export interface RosterSnapshotBlocked {
  readonly class: AccessClass;
  readonly target: string;
}











export interface RosterSnapshotPendingAsk {
  readonly requestId: string;
  readonly workerId: string;
  readonly class: AccessClass;
  readonly target: string;
  readonly reason: string;
  
  readonly credentialName: string;
  readonly parentSessionId: string;
  readonly createdAtMs: number;
}








export interface RosterSnapshotRecentResult {
  readonly workerId: string;
  readonly title: string;
  readonly text: string;
}






export interface RosterSnapshotWorker {
  
  readonly kind: "worker";
  readonly workerId: string;
  readonly title: string;
  
  readonly status: WorkerStatus;
  
  readonly todoId: string | null;
  
  readonly startedAtMs: number;
  
  readonly toolCallCount: number;
  




  readonly delivered: boolean;
  
  readonly blocked: RosterSnapshotBlocked | null;
}


export interface RosterSnapshot {
  readonly schemaVersion: number;
  
  readonly dispatcherSessionId: string;
  
  readonly publishedAtMs: number;
  readonly workers: readonly RosterSnapshotWorker[];
  





  readonly recentResult: RosterSnapshotRecentResult | null;
  





  readonly pendingAsks: readonly RosterSnapshotPendingAsk[];
}







export interface RosterRecentResultSource {
  
  readonly text: string;
  
  readonly settledAtMs: number;
}







export interface RosterProjectionSources {
  
  readonly pendingAccess?: readonly AccessTicket[];
  
  readonly todos?: readonly TodoItem[];
  




  readonly recentResultOf?: (workerId: string) => RosterRecentResultSource | null;
}








function pickRecentResult(
  workers: readonly RosterSnapshotWorker[],
  recentResultOf: ((workerId: string) => RosterRecentResultSource | null) | undefined,
): RosterSnapshotRecentResult | null {
  if (recentResultOf === undefined) return null;
  let best: RosterSnapshotRecentResult | null = null;
  let bestSettledAtMs = Number.NEGATIVE_INFINITY;
  for (const row of workers) {
    
    
    if (!isTerminalStatus(row.status) || row.delivered) continue;
    const source = recentResultOf(row.workerId);
    if (source === null || source === undefined) continue;
    const text = clampRecentResultExcerpt(source.text);
    if (text === null) continue;
    if (source.settledAtMs >= bestSettledAtMs) {
      best = { workerId: row.workerId, title: row.title, text };
      bestSettledAtMs = source.settledAtMs;
    }
  }
  return best;
}





function projectPendingAsk(ticket: AccessTicket): RosterSnapshotPendingAsk {
  return {
    requestId: ticket.requestId,
    workerId: ticket.workerId,
    class: ticket.body.class,
    target: ticket.body.target,
    reason: ticket.body.reason,
    credentialName: ticket.body.credentialName ?? "",
    parentSessionId: ticket.parentSessionId,
    createdAtMs: ticket.createdAtMs,
  };
}






export function projectRosterSnapshot(
  dispatcherSessionId: string,
  roster: readonly WorkerSummary[],
  publishedAtMs: number,
  sources: RosterProjectionSources = {},
): RosterSnapshot {
  const pendingAccess = sources.pendingAccess ?? [];
  const todos = sources.todos ?? [];
  const pendingAsks = pendingAccess.map(projectPendingAsk);
  const projected: RosterSnapshotWorker[] = roster.map((worker) => {
      
      const ask = pendingAccess.find((ticket) => ticket.workerId === worker.workerId);
      const linkedTodo =
        worker.todoId !== null
          ? todos.find((todo) => todo.id === worker.todoId)
          : undefined;
      return {
        kind: "worker",
        workerId: worker.workerId,
        title: worker.title,
        status: worker.status,
        todoId: worker.todoId,
        startedAtMs: worker.startedAtMs,
        toolCallCount: worker.toolCallCount,
        
        delivered: linkedTodo !== undefined ? linkedTodo.delivered : true,
        blocked:
          ask === undefined
            ? null
            : 
              
              { class: ask.body.class, target: ask.body.target },
      };
    });
    return {
      schemaVersion: ROSTER_SNAPSHOT_SCHEMA_VERSION,
      dispatcherSessionId,
      publishedAtMs,
      workers: projected,
      recentResult: pickRecentResult(projected, sources.recentResultOf),
      pendingAsks,
    };
  }











function parsePendingAsks(
  value: unknown,
): readonly RosterSnapshotPendingAsk[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const asks: RosterSnapshotPendingAsk[] = [];
  const seenWorkers = new Set<string>();
  for (const entry of value) {
    if (typeof entry !== "object" || entry === null) return undefined;
    const record = entry as Record<string, unknown>;
    if (
      typeof record.requestId !== "string" ||
      record.requestId.length === 0 ||
      typeof record.workerId !== "string" ||
      record.workerId.length === 0 ||
      typeof record.class !== "string" ||
      !ACCESS_CLASS_SET.has(record.class) ||
      typeof record.target !== "string" ||
      typeof record.reason !== "string" ||
      typeof record.credentialName !== "string" ||
      typeof record.parentSessionId !== "string" ||
      record.parentSessionId.length === 0 ||
      typeof record.createdAtMs !== "number" ||
      !Number.isFinite(record.createdAtMs) ||
      record.createdAtMs < 0
    ) {
      return undefined;
    }
    if (seenWorkers.has(record.workerId)) return undefined;
    seenWorkers.add(record.workerId);
    asks.push({
      requestId: record.requestId,
      workerId: record.workerId,
      class: record.class as AccessClass,
      target: record.target,
      reason: record.reason,
      credentialName: record.credentialName,
      parentSessionId: record.parentSessionId,
      createdAtMs: record.createdAtMs,
    });
  }
  return asks;
}










export function parseRosterSnapshot(value: unknown): RosterSnapshot | null {
  if (typeof value !== "object" || value === null) return null;
  const record = value as Record<string, unknown>;
  if (record.schemaVersion !== ROSTER_SNAPSHOT_SCHEMA_VERSION) return null;
  if (typeof record.dispatcherSessionId !== "string") return null;
  if (
    typeof record.publishedAtMs !== "number" ||
    !Number.isFinite(record.publishedAtMs) ||
    record.publishedAtMs < 0
  ) {
    return null;
  }
  if (!Array.isArray(record.workers)) return null;
  const workers: RosterSnapshotWorker[] = [];
  for (const entry of record.workers) {
    if (typeof entry !== "object" || entry === null) return null;
    const row = entry as Record<string, unknown>;
    if (row.kind !== "worker") return null;
    if (typeof row.workerId !== "string") return null;
    if (typeof row.title !== "string") return null;
    if (typeof row.status !== "string" || !STATUS_SET.has(row.status)) {
      return null;
    }
    if (row.todoId !== null && typeof row.todoId !== "string") return null;
    if (
      typeof row.startedAtMs !== "number" ||
      !Number.isFinite(row.startedAtMs) ||
      row.startedAtMs < 0
    ) {
      return null;
    }
    if (
      typeof row.toolCallCount !== "number" ||
      !Number.isSafeInteger(row.toolCallCount) ||
      row.toolCallCount < 0
    ) {
      return null;
    }
    if (typeof row.delivered !== "boolean") return null;
    const blocked = parseBlocked(row.blocked);
    if (blocked === undefined) return null;
    workers.push({
      kind: "worker",
      workerId: row.workerId,
      title: row.title,
      status: row.status as WorkerStatus,
      todoId: row.todoId,
      startedAtMs: row.startedAtMs,
      toolCallCount: row.toolCallCount,
      delivered: row.delivered,
      blocked,
    });
  }
  const recentResult = parseRecentResult(record.recentResult);
  if (recentResult === undefined) return null;
  const pendingAsks = parsePendingAsks(record.pendingAsks);
  if (pendingAsks === undefined) return null;
  return {
    schemaVersion: ROSTER_SNAPSHOT_SCHEMA_VERSION,
    dispatcherSessionId: record.dispatcherSessionId,
    publishedAtMs: record.publishedAtMs,
    workers,
    recentResult,
    pendingAsks,
  };
}









function parseRecentResult(
  value: unknown,
): RosterSnapshotRecentResult | null | undefined {
  if (value === null) return null;
  if (typeof value !== "object") return undefined;
  const record = value as Record<string, unknown>;
  if (
    typeof record.workerId !== "string" ||
    record.workerId.length === 0 ||
    typeof record.title !== "string"
  ) {
    return undefined;
  }
  if (typeof record.text !== "string" || record.text.length === 0) {
    return undefined;
  }
  if (record.text.length > RECENT_RESULT_EXCERPT_CHARS) return undefined;
  return { workerId: record.workerId, title: record.title, text: record.text };
}







function parseBlocked(value: unknown): RosterSnapshotBlocked | null | undefined {
  if (value === null) return null;
  if (typeof value !== "object") return undefined;
  const record = value as Record<string, unknown>;
  if (
    typeof record.class !== "string" ||
    !ACCESS_CLASS_SET.has(record.class) ||
    typeof record.target !== "string"
  ) {
    return undefined;
  }
  return { class: record.class as AccessClass, target: record.target };
}





export function isRosterSnapshotStale(
  snapshot: RosterSnapshot,
  nowMs: number,
  windowMs: number = ROSTER_STALE_WINDOW_MS,
): boolean {
  return nowMs - snapshot.publishedAtMs > windowMs;
}
