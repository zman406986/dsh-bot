





import {
  abortedReportBody,
  clampActivity,
  formatWakeReportBody,
  TOOL_RESULT_SUMMARY_MAX_ROWS,
} from "./report-clamp.js";
import { sanitizeModelOptionValue } from "./model-option-value.js";
import type { WorkerLiveness } from "./liveness.js";
import type { AwaitWorkerOutcome } from "./settle-records.js";
import type {
  ModelFallbackNotice,
  ModelResolutionFailure,
  TerminalWorkerStatus,
  WorkerStatus,
  WorkerSummary,
} from "./types.js";
import type { WorkerStage } from "./worker-stage.js";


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
  





  readonly stage: WorkerStage | null;
}

export type SpawnWorkerToolResult =
  | {
      readonly ok: true;
      readonly worker_id: string;
      readonly stream_key: string;
      readonly title: string;
      
      readonly ack: string;
      




      readonly model_fallbacks?: readonly ModelFallbackNotice[];
    }
  | {
      readonly ok: false;
      readonly reason:
        | "duplicate-stream-key"
        
        | "unknown-todo-id"
        
        | "todo-already-linked";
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
  | {
      readonly ok: true;
      readonly note: string;
      




      readonly worker_id: string;
      readonly title?: string;
      
      readonly dormant?: true;
    }
  | {
      readonly ok: false;
      readonly reason: "unknown-worker" | "not-running";
      readonly detail: string;
    };

export type StopWorkerToolResult =
  | {
      readonly ok: true;
      readonly note: string;
      
      readonly worker_id: string;
      readonly title?: string;
      




      readonly mode: "stopped" | "released-hold";
    }
  | {
      readonly ok: false;
      





      readonly reason: "already-settled" | "hold-release-failed";
      readonly detail: string;
    };
















export type DeliverResultToolResult =
  | {
      readonly ok: true;
      readonly delivered: true;
      
      readonly channel: "send" | "reply";
      readonly todo_completed: string | null;
      
      readonly todo_title?: string;
      



      readonly attachments_not_sent?: number;
      readonly detail?: string;
    }
  | {
      readonly ok: false;
      readonly delivered: false;
      readonly todo_completed: null;
      readonly reason?: "unknown-target" | "send-failed";
      readonly detail?: string;
    };






export function formatDeliverResultRecorded(input: {
  readonly todoId?: string | null;
  readonly todoTitle?: string | null;
  readonly attachmentsNotSent?: number;
}): string {
  const parts = [
    "Result recorded — say it in your reply, which is how the user receives it.",
  ];
  const todoRef =
    typeof input.todoTitle === "string" && input.todoTitle.length > 0
      ? `"${input.todoTitle}"`
      : typeof input.todoId === "string" && input.todoId.length > 0
        ? deliverTodoDisplayRef(input.todoId)
        : null;
  if (todoRef !== null) {
    parts.push(`todo ${todoRef} marked done.`);
  }
  const attachments = input.attachmentsNotSent ?? 0;
  if (attachments > 0) {
    const noun = attachments === 1 ? "attachment path" : "attachment paths";
    const verb = attachments === 1 ? "was" : "were";
    parts.push(
      `${attachments} ${noun} ${verb} not sent — this build has no file channel.`,
    );
  }
  return parts.join(" ");
}


export function deliverTodoDisplayRef(todoId: string): string {
  const stripped = todoId.replace(/^todo[-_]/i, "");
  return stripped.length > 0 ? stripped : todoId;
}






export function formatDeliverResultUnknownTarget(todoId: string): string {
  return `No todo entry "${todoId}" in this session — nothing was delivered and nothing was marked completed.`;
}





export function formatUnknownWorkerDetail(workerId: string): string {
  return `unknown worker: ${workerId}`;
}


















export type SpawnDispatcherToolResult =
  | {
      readonly ok: true;
      readonly dispatcher_id: string;
      readonly title: string;
      
      readonly note: string;
      




      readonly model_fallbacks?: readonly ModelFallbackNotice[];
    }
  | {
      readonly ok: false;
      readonly reason: "invalid-args" | "host-refused";
      readonly detail: string;
    };





function modelFallbackReasonText(reason: ModelResolutionFailure): string {
  switch (reason) {
    case "unknown-model":
      return "not in the model catalog";
    case "ambiguous-model":
      return "it matches more than one provider; use provider/model";
    case "catalog-unavailable":
      return "the model catalog is unavailable";
    case "catalog-error":
      return "the model catalog could not be read";
  }
}













export function formatSpawnDispatcherNote(input: {
  title: string;
  dispatcherId: string;
  
  modelFallbacks?: readonly ModelFallbackNotice[];
}): string {
  const parts = [
    `Summoned "${input.title}" as a peer dispatcher — a team-leader dispatcher with its own workers, ledger, inbox and user, working from the prompt it was given; it does not see this conversation.`,
    "It cannot summon further dispatchers.",
    `Message it with message_agent addressed to ${input.dispatcherId}; its answer arrives later as its own message on a fresh turn. It is a dispatcher in its own chat with its own user and answers that user directly; what it sends you answers what you asked.`,
    "Do not wait on it: a dispatcher is not awaitable (await_agent is workers-only). Tell the user what is underway if they need to know, then end the turn or move to other work.",
  ];
  
  
  
  for (const notice of input.modelFallbacks ?? []) {
    
    
    const requested = sanitizeModelOptionValue(notice.requested);
    parts.push(
      notice.option === "model"
        ? `Leader model "${requested}" was not used (${modelFallbackReasonText(notice.reason)}); the summoned dispatcher uses your route.`
        : `Worker model "${requested}" was not used (${modelFallbackReasonText(notice.reason)}); the summoned dispatcher's workers use its route.`,
    );
  }
  return parts.join(" ");
}









export type MessageAgentToolResult =
  | {
      readonly ok: true;
      readonly target: string;
      
      readonly delivered_as: "steer" | "peer";
      readonly message_id: string;
      




      readonly dormant?: true;
      
      readonly note: string;
    }
  | {
      readonly ok: false;
      readonly reason:
        | "unknown-target"
        | "self-target"
        | "not-running"
        | "inbox-full"
        | "rate-limited"
        | "invalid-envelope";
      readonly detail: string;
    };







export function formatMessageAgentRefusal(input: {
  reason: "unknown-target" | "self-target" | "not-running" | "inbox-full";
  target: string;
}): string {
  switch (input.reason) {
    case "unknown-target":
      return `No agent "${input.target}" — it is not one of your workers and no live dispatcher session carries that id. The message was NOT delivered and was not queued. There is no retry for an agent message.`;
    case "self-target":
      return `"${input.target}" is your own session. Messaging yourself is refused — nothing was sent.`;
    case "not-running":
      return `Worker "${input.target}" is not running (it may already be done). The message was NOT delivered — there is no retry for a finished worker.`;
    case "inbox-full":
      return `"${input.target}" already has a full inbox of undelivered messages. The message was NOT delivered and was not queued.`;
  }
}


export function formatMessageAgentRateLimited(input: {
  limit: number;
  windowSeconds: number;
}): string {
  return (
    `Agent-message rate limit reached: at most ${input.limit} messages per ` +
    `${input.windowSeconds} seconds from this session. Nothing was sent and ` +
    `nothing was queued; batch your next message.`
  );
}






export function formatMessageAgentSteerNote(title: string): string {
  return `Message parked for "${title}". It folds in at the worker's next step boundary and the worker continues from where it is — no restart. If you message this worker again before delivery, only the latest message applies.`;
}








export function formatMessageAgentDormantSteerNote(title: string): string {
  return `Message accepted for dormant worker "${title}". Its session is being resumed; the message is delivered as its next turn. If you message this worker again before it comes back, only the latest message applies.`;
}












export type AwaitAgentToolResult =
  | {
      readonly ok: true;
      readonly status: "settled";
      readonly target: string;
      readonly worker_status: TerminalWorkerStatus;
      readonly result: string;
      readonly settled_at_ms: number;
      readonly waited_ms: number;
      
      readonly summary: string;
    }
  | {
      readonly ok: true;
      readonly status: "still-running" | "gone";
      readonly target: string;
      readonly waited_ms: number;
      readonly summary: string;
    }
  | {
      readonly ok: true;
      readonly status: "released";
      readonly target: string;
      readonly reason: "user-message" | "stopped";
      readonly waited_ms: number;
      readonly summary: string;
    }
  | {
      readonly ok: false;
      readonly reason:
        | "unknown-target"
        | "self-target"
        | "not-awaitable"
        | "too-many-waits"
        | "invalid-timeout";
      readonly detail: string;
    };












function normalizeSettledResult(
  status: TerminalWorkerStatus,
  result: string,
): string {
  return status === "completed"
    ? result
    : formatWakeReportBody(status, result);
}









export function formatAwaitNote(
  target: string,
  outcome:
    | {
        readonly status: "settled";
        readonly workerStatus: TerminalWorkerStatus;
        readonly result: string;
      }
    | { readonly status: "still-running" }
    | { readonly status: "gone" }
    | { readonly status: "released"; readonly reason: "user-message" | "stopped" },
): string {
  switch (outcome.status) {
    case "settled": {
      const body = normalizeSettledResult(outcome.workerStatus, outcome.result);
      
      
      
      
      if (outcome.workerStatus === "aborted") {
        if (body === abortedReportBody()) {
          return [
            `Worker "${target}" settled: aborted.`,
            "It was stopped before it produced a report, so there is no result text to read. That is not a successful finish; decide what the user needs to know.",
          ].join("\n");
        }
        return [
          `Worker "${target}" settled: aborted.`,
          `Result:\n${body}`,
          "That report is partial — the worker was stopped before finishing, so it is not a completed deliverable. Decide what the user needs to know.",
        ].join("\n");
      }
      return [
        `Worker "${target}" settled: ${outcome.workerStatus}.`,
        body.length > 0 ? `Result:\n${body}` : "It produced no report text.",
        outcome.workerStatus === "completed"
          ? "Continue from this result."
          : "That is not a successful finish; decide what the user needs to know.",
      ].join("\n");
    }
    case "still-running":
      return `Worker "${target}" is still running — nothing is lost. Its result will arrive later on its own. Do not wait again in this turn; answer or end the turn.`;
    case "gone":
      return `No result was recorded for "${target}" and that worker is no longer alive, so its outcome is unknown. Do not wait for it again; tell the user plainly if this work mattered.`;
    case "released":
      return outcome.reason === "user-message"
        ? `The wait on "${target}" was released because the user said something — answer them now. The worker was not stopped and keeps running.`
        : `The wait on "${target}" was released (the turn was stopped or the session went inactive). The worker was not stopped: it keeps running and its result still arrives later.`;
  }
}





export function toAwaitAgentToolResult(
  target: string,
  outcome: AwaitWorkerOutcome,
): AwaitAgentToolResult {
  if (!outcome.ok) {
    
    
    
    
    const detail =
      outcome.reason === "not-awaitable"
        ? `"${target}" is a dispatcher session, not a worker. Dispatchers are peers and cannot be awaited. Send it a message with message_agent and end the turn — its answer arrives later on its own.`
        : outcome.detail;
    return { ok: false, reason: outcome.reason, detail };
  }
  switch (outcome.status) {
    case "settled": {
      
      
      
      
      
      const result = normalizeSettledResult(
        outcome.workerStatus,
        outcome.result,
      );
      return {
        ok: true,
        status: "settled",
        target,
        worker_status: outcome.workerStatus,
        result,
        settled_at_ms: outcome.settledAtMs,
        waited_ms: outcome.waitedMs,
        summary: formatAwaitNote(target, {
          status: "settled",
          workerStatus: outcome.workerStatus,
          result: outcome.result,
        }),
      };
    }
    case "still-running":
    case "gone":
      return {
        ok: true,
        status: outcome.status,
        target,
        waited_ms: outcome.waitedMs,
        summary: formatAwaitNote(target, { status: outcome.status }),
      };
    case "released":
      
      
      return {
        ok: true,
        status: "released",
        target,
        reason: outcome.reason,
        waited_ms: outcome.waitedMs,
        summary: formatAwaitNote(target, {
          status: "released",
          reason: outcome.reason,
        }),
      };
  }
}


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
  stage: WorkerStage | null = null,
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
    stage,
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
  
  if (row.stage !== null) parts.push(`stage: ${row.stage}`);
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
  
  modelFallbacks?: readonly ModelFallbackNotice[];
}): string {
  const lines = [
    `Started "${input.title}" in the background (worker ${input.workerId}, stream ${input.streamKey}).`,
    "",
    "It runs on its own. Its final response will arrive here when it finishes — you do not need to wait, poll, or keep this turn open. Answer the user now if they need a reply, then end the turn or move to other work.",
  ];
  
  
  
  const fallbacks = input.modelFallbacks ?? [];
  if (fallbacks.length > 0) {
    lines.push("");
    for (const notice of fallbacks) {
      
      
      const requested = sanitizeModelOptionValue(notice.requested);
      lines.push(
        `Model "${requested}" was not used (${modelFallbackReasonText(notice.reason)}); this worker uses your worker default if one is set, otherwise your route.`,
      );
    }
  }
  lines.push("", "Self-contained prompt sent:", "---", input.prompt, "---");
  return lines.join("\n");
}


export function formatSteerNote(title: string): string {
  return `Correction parked for "${title}". It will fold in at the next step boundary and continue from where it is — no restart. If you send another correction before delivery, only the latest applies.`;
}






export function formatDormantSteerNote(title: string): string {
  return `Correction accepted for dormant worker "${title}". Its session is being resumed; the correction is delivered as its next turn. If you send another correction before it comes back, only the latest applies.`;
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









export function formatStopHoldReleaseFailedNote(workerId: string): string {
  return `Could not release the hold — the store did not confirm. ${workerId} still holds its stream key; nothing was released, so retry when the store responds.`;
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
