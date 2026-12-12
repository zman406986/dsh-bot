/**
 * The queued "your model routes changed" notice, mirrored in process memory
 * for the per-turn reminder (ADR-0038, multi-select — step 3).
 *
 * Why a mirror: the reminder is assembled SYNCHRONOUSLY at a turn boundary
 * (`assembleTurnReminder`), while the notice's durable half lives on the
 * session's `session_model_defaults` row that only reads asynchronously. The
 * adapter keeps this mirror warm at every point it already reads that row
 * (activation, menu GET/POST, spawn-path row reads), so no delivery ever
 * blocks on a store read.
 *
 * What it holds is the NET delta since the agent was last told — see
 * `pendingNoticeAfterWrite` for the math. It is per session and is NEVER
 * inherited by a child session: the child's first reminder states the sets it
 * inherited in full, so there is nothing to announce to it.
 *
 * Cleared only AFTER a turn has been handed the reminder
 * (`acknowledgeSummonRouteNotice`), never at assembly time, so a composition
 * that is built but never delivered does not swallow the notice.
 */
import { rememberAllowedSummonRouteSets } from "./allowed-summons.js";
import {
  normalizeSummonPendingNotice,
  type SummonModelDefaults,
  type SummonModelPendingNotice,
} from "./session-model-defaults.js";

/** The queued delta per session; absence means "nothing to announce". */
const pendingNotices = new Map<string, SummonModelPendingNotice>();

function noticeKey(sessionId: string): string {
  return String(sessionId);
}

/**
 * Warm BOTH reminder mirrors from one durable row read: the allowed sets (the
 * standing list) and the queued notice (the delta). One call, so a warm point
 * can never refresh half of what the reminder reads.
 */
export function rememberSummonRouteRead(
  sessionId: string,
  defaults: SummonModelDefaults,
): void {
  rememberAllowedSummonRouteSets(sessionId, defaults.allowed);
  rememberPendingSummonNotice(sessionId, defaults.pendingNotice);
}

/** Warm (or, with `undefined`, clear) one session's queued notice. */
export function rememberPendingSummonNotice(
  sessionId: string,
  notice: SummonModelPendingNotice | undefined,
): void {
  const normalized = normalizeSummonPendingNotice(notice);
  if (normalized === undefined) {
    pendingNotices.delete(noticeKey(sessionId));
    return;
  }
  pendingNotices.set(noticeKey(sessionId), normalized);
}

/** The queued notice for one session; `undefined` when nothing is pending. */
export function pendingSummonNoticeFor(
  sessionId: string,
): SummonModelPendingNotice | undefined {
  return pendingNotices.get(noticeKey(sessionId));
}

/** Forget one session's queued notice (delivery, disposal, tests). */
export function forgetPendingSummonNotice(sessionId: string): void {
  pendingNotices.delete(noticeKey(sessionId));
}

/** Forget every queued notice (tests only: a cold process). */
export function resetPendingSummonNotices(): void {
  pendingNotices.clear();
}

/**
 * The durable half as seen from a delivery site. Structural, so the core keeps
 * no dependency on the adapter: `CordisDshHost` satisfies it.
 */
export interface SummonNoticeStore {
  /**
   * Clear the durable copy of one session's queued notice. Optional so hosts
   * and test doubles written before step 3 keep working; a host that cannot
   * answer leaves the durable copy in place (a later turn repeats the notice,
   * which is the safe direction).
   */
  clearSummonRouteNotice?(sessionId: string): void | Promise<void>;
}

/**
 * Hand a DELIVERED notice back: the in-memory copy is dropped first (this
 * process must not repeat what the agent just read), then the durable copy is
 * cleared in the background. A failed durable clear — a throw, a rejection, a
 * host without the seam — is NON-FATAL for the turn: the worst case is the
 * same notice once more on a later turn, and a turn must never fail because
 * bookkeeping did.
 */
export function acknowledgeSummonRouteNotice(
  store: SummonNoticeStore,
  sessionId: string,
): void {
  forgetPendingSummonNotice(sessionId);
  try {
    const cleared = store.clearSummonRouteNotice?.(sessionId);
    if (cleared !== undefined) {
      void Promise.resolve(cleared).catch(() => undefined);
    }
  } catch {
    // Non-fatal by design: see the doc above.
  }
}
