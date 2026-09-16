






import { formatWakeReportBody } from "../report-clamp.js";
import type { TodoItem } from "../todo-reconciler.js";
import type { TerminalWorkerStatus } from "../types.js";
import type { SettledWorkerNotice } from "../wake-bus.js";
import {
  buildDispatcherPolicySection,
  buildStandingRulesBlock,
  buildWakeInstructionsBlock,
  EMPTY_LEDGER_LINE,
} from "./prompts.js";





export interface WakeNotice {
  readonly workerId: string;
  readonly title: string;
  readonly status: TerminalWorkerStatus;
  readonly report: string;
  readonly transcriptRef: string | null;
}


export function assembleSessionPolicy(enabled: boolean): string {
  if (!enabled) return "";
  return buildDispatcherPolicySection();
}


export function formatLedgerLine(todo: TodoItem): string {
  return `- ${todo.id} · ${todo.status} · ${todo.title}`;
}





export function assembleTurnReminder(todos: readonly TodoItem[]): string {
  const ledgerLines =
    todos.length === 0
      ? [`- ${EMPTY_LEDGER_LINE}`]
      : todos.map(formatLedgerLine);
  return [
    "## Ledger",
    ...ledgerLines,
    "",
    buildStandingRulesBlock(),
  ].join("\n");
}


export function noticeFromSettled(
  notice: SettledWorkerNotice,
  transcriptRef: string | null = null,
): WakeNotice {
  return {
    workerId: notice.workerId,
    title: notice.title,
    status: notice.status,
    report: notice.resultText,
    transcriptRef,
  };
}





export function assembleWakeTurn(notices: readonly WakeNotice[]): string {
  const sections: string[] = [
    "# Background work landed",
    "",
    "One or more of your workers has finished. Details are below.",
    "",
    "## Settled workers",
  ];

  if (notices.length === 0) {
    sections.push("(none)");
  } else {
    for (const notice of notices) {
      sections.push("");
      sections.push(`### ${notice.title} — ${notice.status}`);
      sections.push(`Worker: ${notice.workerId}`);
      sections.push(
        notice.transcriptRef !== null
          ? `Transcript: ${notice.transcriptRef}`
          : "Transcript: (none)",
      );
      sections.push("");
      sections.push(
        formatWakeReportBody(notice.status, notice.report, notice.transcriptRef),
      );
    }
  }

  sections.push("");
  sections.push(buildWakeInstructionsBlock());
  return sections.join("\n");
}
