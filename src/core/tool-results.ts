





import {
  clampActivity,
  TOOL_RESULT_SUMMARY_MAX_ROWS,
} from "./report-clamp.js";
import type { WorkerLiveness } from "./liveness.js";
import type { WorkerStatus, WorkerSummary } from "./types.js";


export interface WorkerCheckRow {
  readonly worker_id: string;
  readonly stream_key: string;
  readonly title: string;
  readonly status: WorkerStatus;
  readonly elapsed_ms: number;
  readonly tool_call_count: number;
  readonly transcript_ref: string | null;
  readonly todo_id: string | null;
  
  readonly recent_activity: string | null;
  






  readonly liveness: WorkerLiveness | null;
}

export type SpawnWorkerToolResult =
  | {
      readonly ok: true;
      readonly worker_id: string;
      readonly stream_key: string;
      readonly title: string;
      








      readonly gated?: true;
      
      readonly ack: string;
    }
  | {
      readonly ok: false;
      readonly reason: "duplicate-stream-key" | "auto-review-refused";
      readonly detail: string;
    };

export type CheckWorkersToolResult =
  | {
      readonly ok: true;
      readonly rows: readonly WorkerCheckRow[];
      
      readonly summary: string;
    }
  | {
      readonly ok: false;
      readonly reason: "unknown-worker";
      readonly detail: string;
    };

export type SteerWorkerToolResult =
  | { readonly ok: true; readonly note: string }
  | {
      readonly ok: false;
      readonly reason: "unknown-worker" | "not-running";
      readonly detail: string;
    };

export type StopWorkerToolResult =
  | { readonly ok: true; readonly note: string }
  | {
      readonly ok: false;
      readonly reason: "already-settled";
      readonly detail: string;
    };

export type DeliverResultToolResult = {
  readonly ok: boolean;
  readonly delivered: boolean;
  readonly todo_completed: string | null;
  readonly detail?: string;
};










export type SendPeerToolResult =
  | {
      readonly ok: true;
      readonly message_id: string;
      readonly to_session: string;
      
      readonly summary: string;
    }
  | {
      readonly ok: false;
      readonly reason:
        | "invalid-envelope"
        | "unknown-target"
        | "inbox-full"
        | "message-id-reuse"
        | "self-target";
      readonly detail: string;
    };


export function formatElapsedMs(elapsedMs: number): string {
  const totalSeconds = Math.max(0, Math.floor(elapsedMs / 1000));
  if (totalSeconds < 60) return `${totalSeconds}s`;
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (minutes < 60) return seconds === 0 ? `${minutes}m` : `${minutes}m${seconds}s`;
  const hours = Math.floor(minutes / 60);
  const remMinutes = minutes % 60;
  return remMinutes === 0 ? `${hours}h` : `${hours}h${remMinutes}m`;
}


export function toCheckRow(
  summary: WorkerSummary,
  recentActivity: string | null = null,
  liveness: WorkerLiveness | null = null,
): WorkerCheckRow {
  return {
    worker_id: summary.workerId,
    stream_key: summary.streamKey,
    title: summary.title,
    status: summary.status,
    elapsed_ms: summary.elapsedMs,
    tool_call_count: summary.toolCallCount,
    transcript_ref: summary.transcriptRef,
    todo_id: summary.todoId,
    recent_activity: clampActivity(recentActivity),
    liveness,
  };
}







export function formatCheckRowLine(row: WorkerCheckRow): string {
  const parts = [
    row.status,
    JSON.stringify(row.title),
    formatElapsedMs(row.elapsed_ms),
    `${row.tool_call_count} tool call${row.tool_call_count === 1 ? "" : "s"}`,
  ];
  if (row.todo_id !== null) parts.push(`todo ${row.todo_id}`);
  parts.push(
    row.transcript_ref !== null
      ? `transcript: ${row.transcript_ref}`
      : "transcript: (none)",
  );
  
  if (row.liveness !== null) parts.push(`liveness: ${row.liveness}`);
  let line = parts.join(" · ");
  if (row.recent_activity !== null) {
    line += `\n  activity: ${row.recent_activity}`;
  }
  return line;
}


export function formatCheckSummary(
  rows: readonly WorkerCheckRow[],
  maxRows: number = TOOL_RESULT_SUMMARY_MAX_ROWS,
): string {
  if (rows.length === 0) {
    return "No workers on the roster for this session.";
  }
  const shown = rows.slice(0, maxRows);
  const lines = shown.map(formatCheckRowLine);
  if (rows.length > maxRows) {
    lines.push(`… and ${rows.length - maxRows} more.`);
  }
  return lines.join("\n");
}


export function formatSpawnAck(input: {
  title: string;
  workerId: string;
  streamKey: string;
  prompt: string;
}): string {
  return [
    `Started "${input.title}" in the background (worker ${input.workerId}, stream ${input.streamKey}).`,
    "",
    "It runs on its own. Its final response will arrive here when it finishes — you do not need to wait, poll, or keep this turn open. Answer the user now if they need a reply, then end the turn or move to other work.",
    "",
    "Self-contained prompt sent:",
    "---",
    input.prompt,
    "---",
  ].join("\n");
}


export function formatSteerNote(title: string): string {
  return `Correction parked for "${title}". It will fold in at the next step boundary and continue from where it is — no restart. If you send another correction before delivery, only the latest applies.`;
}


export function formatStopNote(): string {
  return "Stopped. Nothing further will arrive from this worker. Any correction parked for it is dropped. Tell the user only if the work was visible and they need to know it was cancelled.";
}









export function formatStopUnknownStateNote(
  workerId: string,
  streamKey: string,
): string {
  return `Released the stream held by ${workerId}. That worker was never reachable — its state has been unknown since the restart and nothing was interrupted, so if it survived it is still running. Stream "${streamKey}" can be dispatched onto again, but only do that if you know that worker is gone; otherwise use a new stream key. Any result the old worker produces is dropped, and the user has not been told anything.`;
}





export function formatPeerSendAck(input: {
  toSession: string;
  messageId: string;
  priority: boolean;
}): string {
  const priorityLine = input.priority
    ? "Priority was requested: it jumps the peer's queue and may interrupt their background work — never a turn their user is driving."
    : "It waits in their normal lane, behind whatever their user is driving.";
  return [
    `Accepted for peer session ${input.toSession} (message ${input.messageId}).`,
    "Their next turn will see it. This send carries no reply and waits for nothing — if the peer responds, it arrives later as its own message on a fresh turn. Do not wait, poll, or keep this turn open for it.",
    priorityLine,
  ].join("\n");
}






export function formatPeerSendRefusal(
  reason: Exclude<
    Extract<SendPeerToolResult, { ok: false }>["reason"],
    "invalid-envelope"
  >,
  toSession: string,
): string {
  switch (reason) {
    case "unknown-target":
      return `No live dispatcher session "${toSession}". The message was NOT delivered and was not queued — if the user needs to know, tell them the send failed. There is no retry for a peer send.`;
    case "self-target":
      return `Session "${toSession}" is your own session. Sending a peer message to yourself is refused — nothing was sent.`;
    case "inbox-full":
      return `Peer session "${toSession}" has a full inbox of undelivered messages. The message was NOT delivered and was not queued.`;
    case "message-id-reuse":
      return "That message id was already accepted from you with a different payload. Nothing was sent.";
  }
}
