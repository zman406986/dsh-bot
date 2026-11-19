import type { TerminalWorkerStatus, WorkerRecord } from "./types.js";


























export const SETTLE_RING_SIZE = 64;


export const AWAIT_DEFAULT_TIMEOUT_MS = 30_000;


export const AWAIT_MAX_TIMEOUT_MS = 120_000;


export const MAX_CONCURRENT_WAITS = 4;







export const AWAIT_INVALID_TIMEOUT_DETAIL =
  "timeout_ms must be a number between 0 and 120000 milliseconds";


export interface SettleRecord {
  readonly workerId: string;
  
  readonly runId?: string;
  readonly status: TerminalWorkerStatus;
  
  readonly resultText: string;
  readonly settledAtMs: number;
}
















export type AwaitWorkerOutcome =
  | {
      readonly ok: true;
      readonly status: "settled";
      readonly workerStatus: TerminalWorkerStatus;
      readonly result: string;
      readonly settledAtMs: number;
      readonly waitedMs: number;
    }
  | { readonly ok: true; readonly status: "still-running"; readonly waitedMs: number }
  | { readonly ok: true; readonly status: "gone"; readonly waitedMs: number }
  | {
      readonly ok: true;
      readonly status: "released";
      readonly reason: AwaitReleasedReason;
      readonly waitedMs: number;
    }
  | { readonly ok: false; readonly reason: AwaitRefusalReason; readonly detail: string };







export type AwaitReleasedReason = "stopped" | "user-message";

export type AwaitRefusalReason =
  | "unknown-target"
  | "self-target"
  | "not-awaitable"
  | "too-many-waits"
  | "invalid-timeout";













export interface AwaitWorkerHooks {}


export type AwaitWorkerRefusal = Extract<AwaitWorkerOutcome, { ok: false }>;


export interface SettleRecordsOptions {
  
  readonly now?: () => number;
  



  readonly schedule?: (fn: () => void, ms: number) => () => void;
  





  readonly isAgentAlive?: (workerId: string) => boolean;
}







export interface SettleRecords {
  





  record(parentSessionId: string, settle: SettleRecord): void;
  
  lookup(parentSessionId: string, workerId: string, runId?: string): SettleRecord | undefined;
  










  wait(
    parentSessionId: string,
    workerId: string,
    timeoutMs: number,
    signal?: AbortSignal,
    runId?: string,
  ): Promise<AwaitWorkerOutcome>;
  








  cancelWaits(sessionId: string): void;
  









  releaseWaits(sessionId: string, reason: AwaitReleasedReason): void;
  
  waiterCount(sessionId: string): number;
}

interface PendingWait {
  readonly parentSessionId: string;
  readonly workerId: string;
  readonly runId?: string;
  readonly finish: (compose: (waitedMs: number) => AwaitWorkerOutcome) => void;
}

function defaultSchedule(fn: () => void, ms: number): () => void {
  const handle = setTimeout(fn, ms);
  return () => clearTimeout(handle);
}

function settledOutcome(settle: SettleRecord, waitedMs: number): AwaitWorkerOutcome {
  return {
    ok: true,
    status: "settled",
    workerStatus: settle.status,
    result: settle.resultText,
    settledAtMs: settle.settledAtMs,
    waitedMs,
  };
}

function refused(
  reason: AwaitRefusalReason,
  detail: string,
): AwaitWorkerRefusal {
  return { ok: false, reason, detail };
}

export function createSettleRecords(
  options?: SettleRecordsOptions,
): SettleRecords {
  const now = options?.now ?? (() => Date.now());
  const schedule = options?.schedule ?? defaultSchedule;
  const isAgentAlive = options?.isAgentAlive;

  
  const rings = new Map<string, Map<string, SettleRecord>>();
  const waiters = new Map<string, Set<PendingWait>>();

  function lookup(
    parentSessionId: string,
    workerId: string,
    runId?: string,
  ): SettleRecord | undefined {
    const ring = rings.get(parentSessionId);
    if (runId !== undefined) return ring?.get(JSON.stringify([workerId, runId]));
    let latest: SettleRecord | undefined;
    for (const record of ring?.values() ?? []) {
      if (record.workerId === workerId) latest = record;
    }
    return latest;
  }

  function elapsed(startedAtMs: number): number {
    return Math.max(0, now() - startedAtMs);
  }

  




  function releaseAll(sessionId: string, reason: AwaitReleasedReason): void {
    const pending = waiters.get(sessionId);
    if (pending === undefined) return;
    
    for (const waiter of [...pending]) {
      waiter.finish((waitedMs) => ({
        ok: true,
        status: "released",
        reason,
        waitedMs,
      }));
    }
  }

  return {
    record(parentSessionId: string, settle: SettleRecord): void {
      let ring = rings.get(parentSessionId);
      if (ring === undefined) {
        ring = new Map<string, SettleRecord>();
        rings.set(parentSessionId, ring);
      }
      const key = settle.runId === undefined ? settle.workerId : JSON.stringify([settle.workerId, settle.runId]);
      if (settle.runId !== undefined && ring.has(key)) return;
      if (!ring.has(key) && ring.size >= SETTLE_RING_SIZE) {
        
        const oldest = ring.keys().next();
        if (oldest.done !== true) {
          ring.delete(oldest.value);
        }
      }
      ring.set(key, settle);
      
      const pending = waiters.get(parentSessionId);
      if (pending === undefined) return;
      for (const waiter of [...pending]) {
        if (waiter.workerId !== settle.workerId) continue;
        if (waiter.runId !== undefined && waiter.runId !== settle.runId) continue;
        waiter.finish((waitedMs) => settledOutcome(settle, waitedMs));
      }
    },

    lookup,

    wait(
      parentSessionId: string,
      workerId: string,
      timeoutMs: number,
      signal?: AbortSignal,
      runId?: string,
    ): Promise<AwaitWorkerOutcome> {
      const startedAtMs = now();
      
      
      
      const existing = lookup(parentSessionId, workerId, runId);
      if (existing !== undefined) {
        return Promise.resolve(settledOutcome(existing, 0));
      }
      
      if (signal?.aborted === true) {
        return Promise.resolve({
          ok: true,
          status: "released",
          reason: "stopped",
          waitedMs: elapsed(startedAtMs),
        });
      }
      if (timeoutMs <= 0) {
        
        const gone =
          isAgentAlive !== undefined && !isAgentAlive(workerId);
        return Promise.resolve(
          gone
            ? { ok: true, status: "gone", waitedMs: 0 }
            : { ok: true, status: "still-running", waitedMs: 0 },
        );
      }
      if ((waiters.get(parentSessionId)?.size ?? 0) >= MAX_CONCURRENT_WAITS) {
        return Promise.resolve(
          refused(
            "too-many-waits",
            `${MAX_CONCURRENT_WAITS} workers are already being awaited in this session; resolve or cancel one before waiting again`,
          ),
        );
      }
      return new Promise<AwaitWorkerOutcome>((resolve) => {
        let finished = false;
        let cancelTimeout: () => void = () => {};
        const waiter: PendingWait = {
          parentSessionId,
          workerId,
          ...(runId !== undefined ? { runId } : {}),
          finish: (compose) => {
            if (finished) return;
            finished = true;
            
            
            
            cancelTimeout();
            if (signal !== undefined) {
              signal.removeEventListener("abort", onAbort);
            }
            const set = waiters.get(parentSessionId);
            if (set !== undefined) {
              set.delete(waiter);
              if (set.size === 0) waiters.delete(parentSessionId);
            }
            resolve(compose(elapsed(startedAtMs)));
          },
        };
        const onAbort = (): void => {
          waiter.finish((waitedMs) => ({
            ok: true,
            status: "released",
            reason: "stopped",
            waitedMs,
          }));
        };
        cancelTimeout = schedule(() => {
          
          
          const gone = isAgentAlive !== undefined && !isAgentAlive(workerId);
          waiter.finish((waitedMs) =>
            gone
              ? { ok: true, status: "gone", waitedMs }
              : { ok: true, status: "still-running", waitedMs },
          );
        }, timeoutMs);
        if (signal !== undefined) {
          signal.addEventListener("abort", onAbort, { once: true });
        }
        let set = waiters.get(parentSessionId);
        if (set === undefined) {
          set = new Set<PendingWait>();
          waiters.set(parentSessionId, set);
        }
        set.add(waiter);
      });
    },

    cancelWaits(sessionId: string): void {
      releaseAll(sessionId, "stopped");
    },

    releaseWaits(sessionId: string, reason: AwaitReleasedReason): void {
      releaseAll(sessionId, reason);
    },

    waiterCount(sessionId: string): number {
      return waiters.get(sessionId)?.size ?? 0;
    },
  };
}






export function validateAwaitTimeout(
  timeoutMs: number | undefined,
):
  | { readonly ok: true; readonly timeoutMs: number }
  | AwaitWorkerRefusal {
  if (timeoutMs === undefined) {
    return { ok: true, timeoutMs: AWAIT_DEFAULT_TIMEOUT_MS };
  }
  if (
    typeof timeoutMs !== "number" ||
    !Number.isFinite(timeoutMs) ||
    timeoutMs < 0
  ) {
    return refused("invalid-timeout", AWAIT_INVALID_TIMEOUT_DETAIL);
  }
  if (timeoutMs > AWAIT_MAX_TIMEOUT_MS) {
    return refused(
      "invalid-timeout",
      `timeout_ms is capped at ${AWAIT_MAX_TIMEOUT_MS} milliseconds; a longer wait is not a chat turn`,
    );
  }
  return { ok: true, timeoutMs };
}










export function resolveAwaitTarget(args: {
  readonly callerSessionId: string;
  readonly targetId: string;
  readonly getWorker: (workerId: string) => WorkerRecord | undefined;
  readonly isLiveDispatcherSession?: (sessionId: string) => boolean;
}): { readonly kind: "worker" } | { readonly kind: "refused"; readonly outcome: AwaitWorkerRefusal } {
  const { callerSessionId, targetId, getWorker, isLiveDispatcherSession } = args;
  
  
  if (targetId === callerSessionId) {
    return {
      kind: "refused",
      outcome: refused(
        "self-target",
        "the target is the calling dispatcher's own session; dispatchers are never awaitable",
      ),
    };
  }
  const worker = getWorker(targetId);
  if (worker !== undefined) {
    if (worker.parentSessionId === callerSessionId) {
      return { kind: "worker" };
    }
    return {
      kind: "refused",
      outcome: refused(
        "unknown-target",
        `worker "${targetId}" belongs to another dispatcher session; you can only await your own workers`,
      ),
    };
  }
  if (isLiveDispatcherSession?.(targetId) === true) {
    return {
      kind: "refused",
      outcome: refused(
        "not-awaitable",
        `"${targetId}" is a dispatcher session; dispatchers are peers and cannot be awaited — message it instead`,
      ),
    };
  }
  return {
    kind: "refused",
    outcome: refused(
      "unknown-target",
      `no worker "${targetId}" in this session and no live dispatcher session under that id`,
    ),
  };
}
