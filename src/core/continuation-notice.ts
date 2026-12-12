import type { PolicyLanguage } from "./policy/prompts.js";

/**
 * S3: a continuation replaced the previous run of a stock child while that
 * run's result was still undelivered. The old result is still real finished
 * work the dispatcher has not yet shown the user, so it stays open and
 * deliverable; the durable marker carries it in its `prior` slot. This notice
 * says plainly that it is still owed (the next wake's still-open block names
 * it too). Own small module: the line is appended by the wake composer, never
 * by the policy assembler.
 */
export interface ContinuationNotice {
  readonly workerId: string;
  readonly todoId: string;
  readonly title: string;
  readonly atMs: number;
}

/**
 * S2: a settle cleared a parked correction. The settled report does not
 * contain the correction, so the dispatcher must be told rather than trust
 * its earlier accepted steer as delivered.
 */
export interface SteerDiscardedNotice {
  readonly title: string;
  readonly count: number;
}

export function formatContinuationNotice(
  notice: ContinuationNotice,
  language: PolicyLanguage,
): string {
  if (language === "zh") {
    return `续跑提示：工作单元“${notice.title}”被继续时，上一轮结果仍未交付。该结果仍然欠交付（待办 ${notice.todoId}），并未被取代；请在下次汇报时交付。`;
  }
  return `Continuation notice: worker "${notice.title}" was continued while its previous run's result was still undelivered. That result is still owed (todo ${notice.todoId}) and is not superseded — deliver it in your next report.`;
}

export function formatSteerDiscardedNotice(
  notice: SteerDiscardedNotice,
  language: PolicyLanguage,
): string {
  const count = Math.max(1, notice.count);
  if (language === "zh") {
    return `工作单元“${notice.title}”结束时丢弃了 ${count} 条已暂存的纠正；上面的完成报告不包含该纠正。`;
  }
  const noun = count === 1 ? "correction was" : "corrections were";
  return `${count} parked ${noun} discarded when worker "${notice.title}" finished; the settle report above does not contain ${count === 1 ? "it" : "them"}.`;
}

/** Build the reminder lines for this wake; empty when nothing is pending. */
export function formatContinuationNotices(
  notices: readonly ContinuationNotice[],
  language: PolicyLanguage,
): string[] {
  return notices.map((notice) => formatContinuationNotice(notice, language));
}
