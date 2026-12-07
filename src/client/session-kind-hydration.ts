

































import type { ClientSessionsLike } from "./context.js";
import { DISPATCHER_PROJECTION_KEY } from "./session-kind.js";


export const SESSION_KIND_HYDRATION_RETRY_MS = [300, 900, 1800] as const;


export const SESSION_KIND_HYDRATION_CONCURRENCY = 3;

export interface SessionKindHydrationOptions {
  
  readonly resolveSessions: () => ClientSessionsLike | undefined;
  
  readonly concurrency?: number;
  
  readonly retryDelaysMs?: readonly number[];
  
  readonly schedule?: (task: () => void, delayMs: number) => unknown;
  
  readonly cancelSchedule?: (handle: unknown) => void;
}

export interface SessionKindHydrator {
  
  ensure(sessionId: string): void;
  
  dispose(): void;
}

function hasSessionKind(row: unknown): boolean {
  if (typeof row !== "object" || row === null) return false;
  const values = (row as { readonly projectionValues?: unknown }).projectionValues;
  return (
    typeof values === "object" &&
    values !== null &&
    Object.prototype.hasOwnProperty.call(values, DISPATCHER_PROJECTION_KEY)
  );
}

export function createSessionKindHydrator(
  options: SessionKindHydrationOptions,
): SessionKindHydrator {
  const concurrency = Math.max(
    1,
    Math.trunc(options.concurrency ?? SESSION_KIND_HYDRATION_CONCURRENCY),
  );
  const retryDelays = options.retryDelaysMs ?? SESSION_KIND_HYDRATION_RETRY_MS;
  const schedule =
    options.schedule ??
    ((task: () => void, delayMs: number): unknown => setTimeout(task, delayMs));
  const cancelSchedule =
    options.cancelSchedule ??
    ((handle: unknown): void =>
      clearTimeout(handle as ReturnType<typeof setTimeout>));

  const settled = new Set<string>();
  const queued: string[] = [];
  const queuedIds = new Set<string>();
  const pendingIds = new Set<string>();
  const failures = new Map<string, number>();
  const timers = new Set<unknown>();
  let active = 0;
  let disposed = false;

  const sessionsNow = (): ClientSessionsLike | undefined => {
    try {
      return options.resolveSessions();
    } catch {
      return undefined;
    }
  };

  const snapshotOf = (sessions: ClientSessionsLike) => {
    try {
      return sessions.list.getSnapshot();
    } catch {
      return undefined;
    }
  };

  const kindKnown = (sessionId: string): boolean => {
    const sessions = sessionsNow();
    if (sessions === undefined) return false;
    const snapshot = snapshotOf(sessions);
    return hasSessionKind(snapshot?.byId?.[sessionId]);
  };

  
  const readState = (sessionId: string): string | undefined => {
    const sessions = sessionsNow();
    if (sessions === undefined) return undefined;
    const snapshot = snapshotOf(sessions);
    return snapshot?.projectionsBySession?.[sessionId]?.state;
  };

  const settle = (sessionId: string): void => {
    settled.add(sessionId);
    failures.delete(sessionId);
  };

  const dropQueue = (): void => {
    queued.length = 0;
    queuedIds.clear();
  };

  const retryLater = (sessionId: string): void => {
    const failed = failures.get(sessionId) ?? 0;
    if (failed >= retryDelays.length) {
      
      
      
      settle(sessionId);
      return;
    }
    const delay = retryDelays[failed] ?? 0;
    failures.set(sessionId, failed + 1);
    const handle = schedule(() => {
      timers.delete(handle);
      if (disposed || settled.has(sessionId)) return;
      queuedIds.add(sessionId);
      queued.push(sessionId);
      pump();
    }, delay);
    timers.add(handle);
  };

  const complete = (sessionId: string): void => {
    pendingIds.delete(sessionId);
    active -= 1;
    if (!disposed) {
      
      
      
      
      
      const state = readState(sessionId);
      if (state === "error" || state === "migration-required") {
        retryLater(sessionId);
      } else {
        settle(sessionId);
      }
    }
    pump();
  };

  const fail = (sessionId: string): void => {
    pendingIds.delete(sessionId);
    active -= 1;
    if (!disposed) retryLater(sessionId);
    pump();
  };

  function pump(): void {
    if (disposed) return;
    const sessions = sessionsNow();
    const refresh = sessions?.refreshProjections;
    if (sessions === undefined || typeof refresh !== "function") {
      
      
      dropQueue();
      return;
    }
    while (active < concurrency && queued.length > 0) {
      const sessionId = queued.shift()!;
      queuedIds.delete(sessionId);
      if (settled.has(sessionId)) continue;
      pendingIds.add(sessionId);
      active += 1;
      Promise.resolve()
        .then(() => refresh.call(sessions, sessionId))
        .then(
          () => complete(sessionId),
          () => fail(sessionId),
        );
    }
  }

  const ensure = (sessionId: string): void => {
    if (disposed || sessionId.length === 0) return;
    if (
      settled.has(sessionId) ||
      queuedIds.has(sessionId) ||
      pendingIds.has(sessionId)
    )
      return;
    if (kindKnown(sessionId)) {
      settle(sessionId);
      return;
    }
    const sessions = sessionsNow();
    if (sessions === undefined || typeof sessions.refreshProjections !== "function")
      return;
    queuedIds.add(sessionId);
    queued.push(sessionId);
    pump();
  };

  return {
    ensure,
    dispose(): void {
      disposed = true;
      dropQueue();
      pendingIds.clear();
      for (const handle of timers) cancelSchedule(handle);
      timers.clear();
    },
  };
}
