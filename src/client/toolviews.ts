
































import {
  AWAIT_AGENT_TOOL,
  CHECK_WORKERS_TOOL,
  DELIVER_RESULT_TOOL,
  DISPATCHER_TOOL_NAMES,
  MESSAGE_AGENT_TOOL,
  SEND_PEER_TOOL,
  SPAWN_DISPATCHER_TOOL,
  SPAWN_WORKER_TOOL,
  STEER_WORKER_TOOL,
  STOP_WORKER_TOOL,
} from "../core/policy/prompts.js";
import { LOCALE_NAMESPACE } from "./overlay.js";





export const TOOL_CALL_TOOLVIEW_SLOT = "tool.call.toolview";















export const TOOLVIEW_TOOL_NAMES: readonly string[] = [
  SPAWN_WORKER_TOOL,
  CHECK_WORKERS_TOOL,
  STEER_WORKER_TOOL,
  STOP_WORKER_TOOL,
  DELIVER_RESULT_TOOL,
  MESSAGE_AGENT_TOOL,
  AWAIT_AGENT_TOOL,
  SPAWN_DISPATCHER_TOOL,
  SEND_PEER_TOOL,
];






export const SHIPPED_CLAIMED_TOOLVIEW_KEYS: readonly string[] = [
  "cordis_define",
  "cordis_run",
];


export interface ToolviewRegistrationOptions {
  
  readonly name: string;
  
  readonly key: string;
  
  readonly locale: string;
}


export function toolviewRegistration(
  toolName: string,
): ToolviewRegistrationOptions {
  return {
    name: TOOL_CALL_TOOLVIEW_SLOT,
    key: toolName,
    locale: LOCALE_NAMESPACE,
  };
}


export const TOOLVIEW_FIELD_KEYS = {
  worker: "toolview.field.worker",
  title: "toolview.field.title",
  stream: "toolview.field.stream",
  todo: "toolview.field.todo",
  outcome: "toolview.field.outcome",
  steer: "toolview.field.steer",
  delivered: "toolview.field.delivered",
  attachments: "toolview.field.attachments",
  peer: "toolview.field.peer",
  priority: "toolview.field.priority",
  
  
  agent: "toolview.field.agent",
  status: "toolview.field.status",
  deliveredAs: "toolview.field.delivered-as",
  dispatcher: "toolview.field.dispatcher",
} as const;


export const TOOLVIEW_DEGRADED_KEY = "toolview.degraded";






export interface ToolCallPayload {
  readonly args: unknown;
  readonly result: unknown;
}


export interface ToolviewField {
  readonly labelKey: string;
  readonly value: string;
}








export interface ToolviewStatusRow {
  readonly workerId: string;
  readonly title: string;
  readonly statusLabel: string | null;
  readonly activity: string | null;
}






export type ToolviewModel =
  | { readonly kind: "degraded" }
  | {
      readonly kind: "detail";
      readonly fields: readonly ToolviewField[];
      readonly statusRows: readonly ToolviewStatusRow[];
    };


export const TOOLVIEW_TEXT_CLAMP_CHARS = 160;

const DEGRADED: ToolviewModel = { kind: "degraded" };


function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return null;
  }
  return value as Record<string, unknown>;
}


function asString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}


function asBool(value: unknown): boolean | null {
  return typeof value === "boolean" ? value : null;
}





function clampText(value: unknown): string | null {
  const raw = asString(value);
  if (raw === null) return null;
  const flat = raw.replace(/\s+/g, " ").trim();
  if (flat.length === 0) return null;
  if (flat.length <= TOOLVIEW_TEXT_CLAMP_CHARS) return flat;
  return `${flat.slice(0, TOOLVIEW_TEXT_CLAMP_CHARS)}…`;
}


function outcomeField(
  result: Record<string, unknown> | null,
): ToolviewField | null {
  if (result === null) return null;
  const ok = asBool(result.ok);
  if (ok === null) return null;
  if (ok) return { labelKey: TOOLVIEW_FIELD_KEYS.outcome, value: "ok" };
  const reason = asString(result.reason);
  return {
    labelKey: TOOLVIEW_FIELD_KEYS.outcome,
    value: reason ?? "failed",
  };
}


function detailOrDegraded(
  fields: readonly ToolviewField[],
  statusRows: readonly ToolviewStatusRow[],
): ToolviewModel {
  if (fields.length === 0 && statusRows.length === 0) return DEGRADED;
  return { kind: "detail", fields, statusRows };
}

function describeSpawn(payload: ToolCallPayload): ToolviewModel {
  const args = asRecord(payload.args);
  const result = asRecord(payload.result);
  const fields: ToolviewField[] = [];

  const workerId = asString(result?.worker_id);
  if (workerId !== null) {
    fields.push({ labelKey: TOOLVIEW_FIELD_KEYS.worker, value: workerId });
  }
  const title = asString(result?.title) ?? asString(args?.title);
  if (title !== null) {
    fields.push({ labelKey: TOOLVIEW_FIELD_KEYS.title, value: title });
  }
  const stream = asString(result?.stream_key) ?? asString(args?.stream_key);
  if (stream !== null) {
    fields.push({ labelKey: TOOLVIEW_FIELD_KEYS.stream, value: stream });
  }
  const todo = asString(args?.todo_id);
  if (todo !== null) {
    fields.push({ labelKey: TOOLVIEW_FIELD_KEYS.todo, value: todo });
  }
  const outcome = outcomeField(result);
  if (outcome !== null) fields.push(outcome);

  return detailOrDegraded(fields, []);
}

function describeCheck(payload: ToolCallPayload): ToolviewModel {
  const args = asRecord(payload.args);
  const result = asRecord(payload.result);
  const fields: ToolviewField[] = [];
  const statusRows: ToolviewStatusRow[] = [];

  const target = asString(args?.worker_id);
  if (target !== null) {
    fields.push({ labelKey: TOOLVIEW_FIELD_KEYS.worker, value: target });
  }
  const outcome = outcomeField(result);
  if (outcome !== null) fields.push(outcome);

  
  
  if (result !== null && asBool(result.ok) === true) {
    const rows = result.rows;
    if (!Array.isArray(rows)) return DEGRADED;
    for (const row of rows) {
      const record = asRecord(row);
      if (record === null) continue;
      const rowWorker = asString(record.worker_id);
      if (rowWorker === null) continue;
      statusRows.push({
        workerId: rowWorker,
        title: asString(record.title) ?? rowWorker,
        
        statusLabel: asString(record.status),
        
        
        
        activity: clampText(record.recent_activity),
      });
    }
  }

  return detailOrDegraded(fields, statusRows);
}

function describeSteer(payload: ToolCallPayload): ToolviewModel {
  const args = asRecord(payload.args);
  const result = asRecord(payload.result);
  const fields: ToolviewField[] = [];

  const workerId = asString(args?.worker_id);
  if (workerId !== null) {
    fields.push({ labelKey: TOOLVIEW_FIELD_KEYS.worker, value: workerId });
  }
  const steer = clampText(args?.message);
  if (steer !== null) {
    fields.push({ labelKey: TOOLVIEW_FIELD_KEYS.steer, value: steer });
  }
  const outcome = outcomeField(result);
  if (outcome !== null) fields.push(outcome);

  return detailOrDegraded(fields, []);
}

function describeStop(payload: ToolCallPayload): ToolviewModel {
  const args = asRecord(payload.args);
  const result = asRecord(payload.result);
  const fields: ToolviewField[] = [];

  const workerId = asString(args?.worker_id);
  if (workerId !== null) {
    fields.push({ labelKey: TOOLVIEW_FIELD_KEYS.worker, value: workerId });
  }
  const outcome = outcomeField(result);
  if (outcome !== null) fields.push(outcome);

  return detailOrDegraded(fields, []);
}

function describeDeliver(payload: ToolCallPayload): ToolviewModel {
  const args = asRecord(payload.args);
  const result = asRecord(payload.result);
  const fields: ToolviewField[] = [];

  const delivered = asBool(result?.delivered);
  if (delivered !== null) {
    fields.push({
      labelKey: TOOLVIEW_FIELD_KEYS.delivered,
      value: delivered ? "true" : "false",
    });
  }
  const todo =
    asString(result?.todo_completed) ?? asString(args?.todo_id);
  if (todo !== null) {
    fields.push({ labelKey: TOOLVIEW_FIELD_KEYS.todo, value: todo });
  }
  const attachments = args?.attachment_paths;
  if (Array.isArray(attachments)) {
    fields.push({
      labelKey: TOOLVIEW_FIELD_KEYS.attachments,
      value: String(attachments.length),
    });
  }
  const outcome = outcomeField(result);
  if (outcome !== null) fields.push(outcome);

  return detailOrDegraded(fields, []);
}








function describeSendPeer(payload: ToolCallPayload): ToolviewModel {
  const args = asRecord(payload.args);
  const result = asRecord(payload.result);
  const fields: ToolviewField[] = [];

  const toSession = asString(result?.to_session) ?? asString(args?.to_session);
  if (toSession !== null) {
    fields.push({ labelKey: TOOLVIEW_FIELD_KEYS.peer, value: toSession });
  }
  const priority = asBool(args?.priority);
  if (priority !== null) {
    fields.push({
      labelKey: TOOLVIEW_FIELD_KEYS.priority,
      value: priority ? "true" : "false",
    });
  }
  const outcome = outcomeField(result);
  if (outcome !== null) fields.push(outcome);

  return detailOrDegraded(fields, []);
}








function describeMessageAgent(payload: ToolCallPayload): ToolviewModel {
  const args = asRecord(payload.args);
  const result = asRecord(payload.result);
  const fields: ToolviewField[] = [];

  const target = asString(result?.target) ?? asString(args?.target);
  if (target !== null) {
    fields.push({ labelKey: TOOLVIEW_FIELD_KEYS.agent, value: target });
  }
  const deliveredAs = asString(result?.delivered_as);
  if (deliveredAs !== null) {
    fields.push({ labelKey: TOOLVIEW_FIELD_KEYS.deliveredAs, value: deliveredAs });
  }
  const priority = asBool(args?.priority);
  if (priority !== null) {
    fields.push({
      labelKey: TOOLVIEW_FIELD_KEYS.priority,
      value: priority ? "true" : "false",
    });
  }
  const outcome = outcomeField(result);
  if (outcome !== null) fields.push(outcome);

  return detailOrDegraded(fields, []);
}








function describeAwaitAgent(payload: ToolCallPayload): ToolviewModel {
  const args = asRecord(payload.args);
  const result = asRecord(payload.result);
  const fields: ToolviewField[] = [];

  const target = asString(result?.target) ?? asString(args?.target);
  if (target !== null) {
    fields.push({ labelKey: TOOLVIEW_FIELD_KEYS.worker, value: target });
  }
  const status = asString(result?.status);
  if (status !== null) {
    const workerStatus = asString(result?.worker_status);
    const reason = asString(result?.reason);
    const detail =
      status === "settled" && workerStatus !== null
        ? `${status} · ${workerStatus}`
        : status === "released" && reason !== null
          ? `${status} · ${reason}`
          : status;
    fields.push({ labelKey: TOOLVIEW_FIELD_KEYS.status, value: detail });
  }
  if (result !== null && asBool(result.ok) === false) {
    const outcome = outcomeField(result);
    if (outcome !== null) fields.push(outcome);
  }

  return detailOrDegraded(fields, []);
}






function describeSpawnDispatcher(payload: ToolCallPayload): ToolviewModel {
  const args = asRecord(payload.args);
  const result = asRecord(payload.result);
  const fields: ToolviewField[] = [];

  const dispatcherId = asString(result?.dispatcher_id);
  if (dispatcherId !== null) {
    fields.push({
      labelKey: TOOLVIEW_FIELD_KEYS.dispatcher,
      value: dispatcherId,
    });
  }
  const title = clampText(result?.title) ?? clampText(args?.title);
  if (title !== null) {
    fields.push({ labelKey: TOOLVIEW_FIELD_KEYS.title, value: title });
  }
  const outcome = outcomeField(result);
  if (outcome !== null) fields.push(outcome);

  return detailOrDegraded(fields, []);
}










interface PartialArgumentsReader {
  keys(): readonly string[];
  text(key: string): string | undefined;
  value(key: string): unknown;
}

function isPartialArguments(value: unknown): value is PartialArgumentsReader {
  const record = asRecord(value);
  return (
    record !== null &&
    typeof record.keys === "function" &&
    typeof record.text === "function" &&
    typeof record.value === "function"
  );
}









function readArguments(args: unknown): Record<string, unknown> | null {
  if (isPartialArguments(args)) {
    const out: Record<string, unknown> = {};
    for (const key of args.keys()) {
      if (typeof key !== "string" || key.length === 0) continue;
      const value = args.value(key);
      if (value !== undefined) {
        out[key] = value;
        continue;
      }
      const text = args.text(key);
      if (typeof text === "string") out[key] = text;
    }
    
    
    
    return Object.keys(out).length === 0 ? null : out;
  }
  return asRecord(args);
}


function parseArgumentsText(raw: unknown): Record<string, unknown> | null {
  if (typeof raw !== "string" || raw.length === 0) return null;
  try {
    return asRecord(JSON.parse(raw) as unknown);
  } catch {
    return null;
  }
}









function readResult(block: Record<string, unknown>): Record<string, unknown> | null {
  const meta = asRecord(block.meta);
  if (meta !== null) return meta;

  const recorded = recordedPayload(block.content);
  if (recorded !== null) return recorded;

  if (block.isError === true) {
    const error = asRecord(block.error);
    const reason = asString(error?.reason) ?? asString(error?.code);
    return reason === null ? { ok: false } : { ok: false, reason };
  }
  return null;
}







function recordedPayload(content: unknown): Record<string, unknown> | null {
  if (!Array.isArray(content)) return null;
  const firstTextRecord = (blocks: readonly unknown[]) => {
    for (const block of blocks) {
      const record = asRecord(block);
      if (record === null || record.type !== "text") continue;
      return parseArgumentsText(record.text);
    }
    return null;
  };
  for (const part of content) {
    const record = asRecord(part);
    if (record === null) continue;
    if (record.type === "tool-result" && Array.isArray(record.content)) {
      const nested = firstTextRecord(record.content);
      if (nested !== null) return nested;
      continue;
    }
    if (record.type === "text") return firstTextRecord([record]);
  }
  return null;
}















export function adaptToolviewProps(props: unknown): ToolCallPayload {
  const record = asRecord(props);
  if (record === null) return { args: null, result: null };
  if (typeof record.phase !== "string") {
    return { args: record.args, result: record.result };
  }

  const block = asRecord(record.block);
  if (block === null) return { args: null, result: null };

  
  
  
  const call = asRecord(block.call);
  const args =
    readArguments(block.args) ??
    parseArgumentsText(block.argsRaw) ??
    parseArgumentsText(call?.argsRaw);

  const result = record.phase === "result" ? readResult(block) : null;
  return { args, result };
}








export function describeToolview(
  toolName: string,
  props: unknown,
): ToolviewModel {
  try {
    const record = asRecord(props);
    if (record === null) return DEGRADED;
    const payload: ToolCallPayload = adaptToolviewProps(record);
    switch (toolName) {
      case SPAWN_WORKER_TOOL:
        return describeSpawn(payload);
      case CHECK_WORKERS_TOOL:
        return describeCheck(payload);
      case STEER_WORKER_TOOL:
        return describeSteer(payload);
      case STOP_WORKER_TOOL:
        return describeStop(payload);
      case DELIVER_RESULT_TOOL:
        return describeDeliver(payload);
      case MESSAGE_AGENT_TOOL:
        return describeMessageAgent(payload);
      case AWAIT_AGENT_TOOL:
        return describeAwaitAgent(payload);
      case SPAWN_DISPATCHER_TOOL:
        return describeSpawnDispatcher(payload);
      case SEND_PEER_TOOL:
        return describeSendPeer(payload);
      default:
        return DEGRADED;
    }
  } catch {
    return DEGRADED;
  }
}


export function isDispatcherToolName(toolName: string): boolean {
  return (DISPATCHER_TOOL_NAMES as readonly string[]).includes(toolName);
}
