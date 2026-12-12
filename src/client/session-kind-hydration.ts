/**
 * Startup hydration for the sidebar's durable `sessionKind` projection.
 *
 * The bug: a restored (not opened during this client life) session row gets
 * its list snapshot from the host's *summary* projection cache. That cache
 * may not carry the plugin's `sessionKind` key (sessions older than the
 * projection checkpoint, or a checkpoint row that predates the registered
 * unit), so `SessionSummary.projectionValues.sessionKind` is missing and the
 * glyph cannot resolve. Clicking the row attaches the session and replaces
 * the client's projection store with the host's full sequenced snapshot, at
 * which point the glyph appears — the observed "missing until clicked".
 *
 * The stock client exposes the safe non-open read this module uses:
 * `ISessions.refreshProjections(sessionId)` — "Read projections without
 * opening its conversation"
 * (`dsh-api-session-controller/lib/types/client/sessions/service.d.ts:126-130`).
 * It calls the host's `session.projections` route, which observes the
 * persisted log and seeds the same client projection store the list snapshot
 * is built from (`manager.js` `refreshProjections` → `store.seed` →
 * `markDirty`), so the row re-renders through the glyph's existing
 * `useSessions` selector. No session is opened, no kind is guessed.
 *
 * Policy (deliberately bounded):
 * - rows whose snapshot already carries the `sessionKind` key are trusted and
 *   never fetched (a present `null` is the durable "normal" answer);
 * - missing-kind rows are fetched once; startup failures retry on the same
 *   bounded delays the composer dock uses, then the row stays glyph-free;
 * - a session id is fetched at most once per client lifetime (`settled`), so
 *   re-renders/remounts cannot fan out repeated reads;
 * - at most SESSION_KIND_HYDRATION_CONCURRENCY reads are in flight.
 *
 * If the client has no `sessions` face (offline fakes, a deployment without
 * ui-session), `ensure` is a no-op: the glyph degrades exactly as before.
 */
import type { ClientSessionsLike } from "./context.js";
import { DISPATCHER_PROJECTION_KEY } from "./session-kind.js";

/** Bounded startup retry delays; the dock's restored-surface precedent. */
export const SESSION_KIND_HYDRATION_RETRY_MS = [300, 900, 1800] as const;

/** At most this many `refreshProjections` reads run at once. */
export const SESSION_KIND_HYDRATION_CONCURRENCY = 3;

export interface SessionKindHydrationOptions {
  /** Resolve the client's sessions face lazily (never at module load). */
  readonly resolveSessions: () => ClientSessionsLike | undefined;
  /** In-flight read budget; defaults to {@link SESSION_KIND_HYDRATION_CONCURRENCY}. */
  readonly concurrency?: number;
  /** Retry delays after a rejected read; defaults to {@link SESSION_KIND_HYDRATION_RETRY_MS}. */
  readonly retryDelaysMs?: readonly number[];
  /** Test seam for the retry timer. */
  readonly schedule?: (task: () => void, delayMs: number) => unknown;
  /** Test seam paired with {@link schedule}. */
  readonly cancelSchedule?: (handle: unknown) => void;
}

export interface SessionKindHydrator {
  /** Ask for one session row's durable kind projection, once. Idempotent. */
  ensure(sessionId: string): void;
  /** Drop queued work and timers; in-flight reads are ignored on settle. */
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

  /** The explicit read's outcome; absent in structural fakes = treat as ready. */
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
      // The durable read did not answer inside the bounded window. Keep the
      // row glyph-free rather than guessing a class, and stop retrying for
      // this client lifetime.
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
      // `refreshProjections` folds host business failures into the store's
      // read state instead of rejecting, so an `error`/`migration-required`
      // state gets the same bounded retry as a thrown transport failure. A
      // ready read is authoritative even when the row has no `sessionKind`
      // key: that is the durable "no dispatcher class", and it stays hidden.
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
      // No sessions client on this runtime: hydration is impossible, and the
      // glyph keeps its pre-existing fail-closed posture.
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
