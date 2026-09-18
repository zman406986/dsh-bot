






import type { AccessNotice, AccessRequestNotice } from "../access-types.js";
import { peerTargetLabel, type PeerNotice } from "../peer-types.js";
import { formatWakeReportBody } from "../report-clamp.js";
import type { TodoItem } from "../todo-reconciler.js";
import type { TerminalWorkerStatus } from "../types.js";
import type { SettledWorkerNotice } from "../wake-bus.js";
import {
  ACCESS_SECTION_HEADING,
  buildAccessPolicyBlock,
  buildDispatcherPolicySection,
  buildPeerWakeInstructionsBlock,
  buildStandingRulesBlock,
  buildWakeInstructionsBlock,
  EMPTY_LEDGER_LINE,
  PEER_WAKE_SECTION_HEADINGS,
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
  const base = `- ${todo.id} · ${todo.status} · ${todo.title}`;
  
  
  
  
  if (todo.disposition === null || todo.disposition === "delivered") {
    return base;
  }
  return `${base} (${todo.dispositionReason ?? todo.disposition})`;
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





export function assembleWakeTurn(
  notices: readonly WakeNotice[],
  access?: {
    readonly requests?: readonly AccessRequestNotice[];
    readonly resolved?: readonly AccessNotice[];
  },
): string {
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

  const accessText = assembleAccessSection(
    access?.requests ?? [],
    access?.resolved ?? [],
  );
  if (accessText.length > 0) {
    sections.push("");
    sections.push(accessText);
  }

  sections.push("");
  sections.push(buildWakeInstructionsBlock());
  return sections.join("\n");
}





export function assembleAccessSection(
  requests: readonly AccessRequestNotice[],
  resolved: readonly AccessNotice[],
): string {
  if (requests.length === 0 && resolved.length === 0) return "";
  const lines: string[] = [ACCESS_SECTION_HEADING, ""];
  if (requests.length > 0) {
    lines.push("### Pending asks");
    for (const req of requests) {
      lines.push("");
      lines.push(`- Worker: ${req.workerId} · ${req.title}`);
      lines.push(`  Class: ${req.body.class} · Target: ${req.body.target}`);
      if (req.body.credentialName !== undefined) {
        lines.push(`  Credential name: ${req.body.credentialName}`);
      }
      lines.push(`  Reason: ${req.body.reason}`);
      lines.push(`  Request id: ${req.requestId}`);
    }
  }
  if (resolved.length > 0) {
    if (requests.length > 0) lines.push("");
    lines.push("### Resolved");
    for (const notice of resolved) {
      lines.push("");
      const decision = notice.decision;
      const label =
        decision.kind === "allow"
          ? "allowed"
          : `denied (${decision.reason})`;
      lines.push(
        `- ${notice.title}: ${notice.body.class} "${notice.body.target}" ${label}`,
      );
      if (decision.kind === "deny" && decision.detail.length > 0) {
        lines.push(`  ${decision.detail}`);
      }
      
      
      
      if (
        decision.kind === "allow" &&
        decision.note !== undefined &&
        decision.note.length > 0
      ) {
        lines.push(`  ${decision.note}`);
      }
    }
  }
  lines.push("");
  lines.push(buildAccessPolicyBlock());
  return lines.join("\n");
}






export function assemblePeerWakeTurn(
  notices: readonly PeerNotice[],
): string {
  const sections: string[] = [
    `# ${PEER_WAKE_SECTION_HEADINGS[0]}`,
    "",
    "This turn was opened by the peer inbox. The text below is not from the user.",
    "",
    PEER_WAKE_SECTION_HEADINGS[1],
  ];

  if (notices.length === 0) {
    sections.push("");
    sections.push("(none)");
  } else {
    for (const notice of notices) {
      sections.push("");
      sections.push(`### ${notice.fromName} (${notice.fromAgentId})`);
      sections.push(`- Target: ${peerTargetLabel(notice.to)}`);
      sections.push(`- Conversation: ${notice.conversationId}`);
      sections.push(`- Priority: ${notice.priority ? "yes" : "no"}`);
      sections.push(`- Received: ${notice.createdAtMs}`);
      sections.push(`- Message id: ${notice.messageId}`);
      sections.push("");
      sections.push(notice.text);
    }
  }

  sections.push("");
  sections.push(PEER_WAKE_SECTION_HEADINGS[2]);
  sections.push("");
  sections.push(buildPeerWakeInstructionsBlock());
  return sections.join("\n");
}
