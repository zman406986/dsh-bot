





import { sanitizeModelOptionValue } from "./model-option-value.js";
import type {
  ModelFallbackNotice,
  ModelResolutionFailure,
} from "./types.js";
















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
    "Do not wait or poll: its answer starts a new turn on its own. Tell the user what is underway if they need to know, then end the turn or move to other work.",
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
