import type { TodoItem } from "../todo-reconciler.js";
import type { PolicyLanguage } from "./prompts.js";

/**
 * The still-open delivery obligations named by a paid delivery-redrive wake
 * that drained with no payload left to present (ticket 197 follow-up).
 *
 * WHY this block exists: a worker result can be shown to the dispatcher while
 * its ledger entry stays open. The turn-end accounting then charges one
 * attempt and arms a payload-free timer redrive. If the dispatcher continues
 * that worker before the redrive drains, the continuation registers a new run,
 * the old todo leaves `landedUndelivered` (that bucket requires a terminal
 * worker), and the wake composes to nothing. The old fallback opened the turn
 * with the settle cue ("Background workers finished..."), a false claim that
 * also spent the paid attempt on nothing. This block names every entry the
 * paid turn must close or deliver, so the turn stays actionable and never
 * claims work finished.
 *
 * Deliberately NOT the "## Re-presented" block: that block asserts a settled
 * worker and a body already shown, and the assembly around it states that
 * workers finished. Here the obligation's worker may be live again, no new
 * result exists, and only the identity plus delivery routing applies.
 */
export const OPEN_OBLIGATIONS_HEADING = "## Still open — not yet delivered";

/** ZH counterpart of {@link OPEN_OBLIGATIONS_HEADING} (ticket 153). */
export const OPEN_OBLIGATIONS_HEADING_ZH = "## 仍未关闭——尚未送达";

/** One-line orientation under the still-open heading. */
export const OPEN_OBLIGATIONS_INTRO =
  "This wake carried no new worker result. The entries below are still open, so none of them may be reported as newly finished. For each one, deliver its result to the user now, or close it silently with a one-line reason. Do not leave it open.";

/** ZH counterpart of {@link OPEN_OBLIGATIONS_INTRO}. */
export const OPEN_OBLIGATIONS_INTRO_ZH =
  "这次唤醒没有带来新的工作者结果。下面这些条目仍然开着，所以它们都不能被当作刚刚结束来报告。对每一项：现在把结果送达给用户，或者用一行理由静默关闭。不要让它一直开着。";

/**
 * The neutral line for a paid redrive turn with nothing left open. It says
 * only that nothing is pending: never that anything finished.
 */
export const OPEN_OBLIGATIONS_NONE =
  "Nothing is pending: no open ledger entry is waiting to be delivered, and no new worker result arrived. Check your ledger and continue the conversation.";

/** ZH counterpart of {@link OPEN_OBLIGATIONS_NONE}. */
export const OPEN_OBLIGATIONS_NONE_ZH =
  "没有待处理的事情：没有开着的账本条目等待送达，也没有新的工作者结果。检查你的账本，继续对话。";

/** The minimum an open entry needs: which ledger row, and its delivery route. */
export interface OpenObligation {
  readonly todoId: string;
  readonly workerId: string | null;
  readonly title: string;
}

/**
 * The entries a paid redrive turn still owes: `in_progress` and not yet
 * delivered. Every other ledger status is either waiting for its own turn,
 * already closed, or tracked by the re-presented block.
 */
export function openObligationsOf(
  todos: readonly TodoItem[],
): OpenObligation[] {
  return todos
    .filter((todo) => todo.status === "in_progress" && !todo.delivered)
    .map((todo) => ({
      todoId: todo.id,
      workerId: todo.workerId,
      title: todo.title,
    }));
}

/**
 * Render the still-open block. Empty string when there is nothing open —
 * the caller renders {@link OPEN_OBLIGATIONS_NONE} instead, so this module
 * never invents a "no obligations" claim on its own.
 */
export function assembleOpenObligationsBlock(
  items: readonly OpenObligation[],
  language: PolicyLanguage = "en",
): string {
  if (items.length === 0) return "";
  const zh = language === "zh";
  const lines: string[] = [
    zh ? OPEN_OBLIGATIONS_HEADING_ZH : OPEN_OBLIGATIONS_HEADING,
    "",
    zh ? OPEN_OBLIGATIONS_INTRO_ZH : OPEN_OBLIGATIONS_INTRO,
  ];
  for (const item of items) {
    lines.push("");
    lines.push(`### ${item.title}`);
    lines.push(`${zh ? "待办" : "Todo"}: ${item.todoId}`);
    if (item.workerId !== null) {
      lines.push(`${zh ? "工作者" : "Worker"}: ${item.workerId}`);
    }
    lines.push(
      zh
        ? `送达请调用 \`deliver_result(todo_id="${item.todoId}")\`；只有这个调用会把它标记为已送达。`
        : `Deliver it with \`deliver_result(todo_id="${item.todoId}")\`; only that marks it delivered.`,
    );
  }
  return lines.join("\n");
}

/** Select the nothing-pending line (fail-closed to EN, ticket 153). */
export function openObligationsNoneLine(
  language: PolicyLanguage = "en",
): string {
  return language === "zh" ? OPEN_OBLIGATIONS_NONE_ZH : OPEN_OBLIGATIONS_NONE;
}
