import type { WorkerStatus, WorkerSummary } from "./types.js";



















export const ROSTER_SNAPSHOT_SCHEMA_VERSION = 1;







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


export const ROSTER_SETTINGS_KEY = "roster";


export interface RosterSnapshotWorker {
  readonly workerId: string;
  readonly title: string;
  
  readonly status: WorkerStatus;
  
  readonly todoId: string | null;
}


export interface RosterSnapshot {
  readonly schemaVersion: number;
  
  readonly dispatcherSessionId: string;
  
  readonly publishedAtMs: number;
  readonly workers: readonly RosterSnapshotWorker[];
}






export function projectRosterSnapshot(
  dispatcherSessionId: string,
  roster: readonly WorkerSummary[],
  publishedAtMs: number,
): RosterSnapshot {
  return {
    schemaVersion: ROSTER_SNAPSHOT_SCHEMA_VERSION,
    dispatcherSessionId,
    publishedAtMs,
    workers: roster.map((worker) => ({
      workerId: worker.workerId,
      title: worker.title,
      status: worker.status,
      todoId: worker.todoId,
    })),
  };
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
    if (typeof row.workerId !== "string") return null;
    if (typeof row.title !== "string") return null;
    if (typeof row.status !== "string" || !STATUS_SET.has(row.status)) {
      return null;
    }
    if (row.todoId !== null && typeof row.todoId !== "string") return null;
    workers.push({
      workerId: row.workerId,
      title: row.title,
      status: row.status as WorkerStatus,
      todoId: row.todoId,
    });
  }
  return {
    schemaVersion: ROSTER_SNAPSHOT_SCHEMA_VERSION,
    dispatcherSessionId: record.dispatcherSessionId,
    publishedAtMs: record.publishedAtMs,
    workers,
  };
}





export function isRosterSnapshotStale(
  snapshot: RosterSnapshot,
  nowMs: number,
  windowMs: number = ROSTER_STALE_WINDOW_MS,
): boolean {
  return nowMs - snapshot.publishedAtMs > windowMs;
}
