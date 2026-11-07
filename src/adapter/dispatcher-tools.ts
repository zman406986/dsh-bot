


















import type { Multitask } from "../core/multitask.js";
import type {
  DispatcherSpawnOptions,
  DispatcherSpawnResult,
  ModelOptionPurpose,
  ModelOptionResolution,
} from "../core/types.js";
import { formatDeliverResultRecorded } from "../core/tool-results.js";
import {
  createDispatcherTools,
  toToolParametersSchema,
  type DeliverToUserFn,
  type DispatcherToolDef,
  type RecentActivityFn,
} from "../core/tools.js";
import type { ToolsLike } from "./cordis-dsh-host.js";
import type {
  DispatcherOrigin,
  PolicyLanguage,
} from "../core/policy/prompts.js";
import {
  AWAIT_AGENT_TOOL,
  CHECK_WORKERS_TOOL,
  DELIVER_RESULT_TOOL,
  MESSAGE_AGENT_TOOL,
  SEND_PEER_TOOL,
  SPAWN_DISPATCHER_TOOL,
  SPAWN_WORKER_TOOL,
  STEER_WORKER_TOOL,
  STOP_WORKER_TOOL,
} from "../core/policy/prompts.js";


export interface RegisterableTool {
  readonly name: string;
  readonly description: string;
  readonly parameters: unknown;
  readonly output: {
    readonly schema: unknown;
    readonly render: (args: unknown, value: unknown) => Array<{
      readonly type: string;
      readonly text?: string;
    }>;
    














    readonly presentationMeta?: (args: unknown, value: unknown) => unknown;
  };
  readonly execute: (args: unknown, exec?: unknown) => Promise<unknown>;
}










export function structuredPresentationMeta(
  _args: unknown,
  value: unknown,
): unknown {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return value;
  }
  const record = { ...(value as Record<string, unknown>) };
  delete record.ack;
  delete record.summary;
  delete record.note;
  return record;
}


export interface ToolviewDisplaySubject {
  readonly kind: "worker" | "dispatcher" | "todo" | "agent";
  readonly id: string;
  readonly title?: string;
}


function displayRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return null;
  }
  return value as Record<string, unknown>;
}


function displayString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}











export function projectDisplaySubject(
  toolName: string,
  args: unknown,
  value: unknown,
  multitask: Multitask,
): ToolviewDisplaySubject | null {
  const argRecord = displayRecord(args);
  const resultRecord = displayRecord(value);
  const workerSubject = (
    id: string | null,
    title?: string | null,
  ): ToolviewDisplaySubject | null => {
    if (id === null) return null;
    const workerTitle = multitask.getWorker(id)?.title ?? title ?? null;
    return withTitle("worker", id, workerTitle);
  };
  switch (toolName) {
    case SPAWN_WORKER_TOOL:
      return workerSubject(
        displayString(resultRecord?.worker_id),
        displayString(resultRecord?.title),
      );
    case CHECK_WORKERS_TOOL:
      return workerSubject(displayString(argRecord?.worker_id));
    case STEER_WORKER_TOOL:
    case STOP_WORKER_TOOL:
      return workerSubject(
        displayString(resultRecord?.worker_id) ??
          displayString(argRecord?.worker_id),
        displayString(resultRecord?.title),
      );
    case DELIVER_RESULT_TOOL: {
      const todoId =
        displayString(resultRecord?.todo_completed) ??
        displayString(argRecord?.todo_id);
      if (todoId === null) return null;
      const title = multitask.todos.get(todoId)?.title ?? null;
      return withTitle("todo", todoId, title);
    }
    case MESSAGE_AGENT_TOOL: {
      const target =
        displayString(resultRecord?.target) ??
        displayString(argRecord?.target);
      if (target === null) return null;
      const worker = multitask.getWorker(target);
      if (worker !== undefined) {
        return withTitle("worker", target, worker.title);
      }
      return withTitle(
        resultRecord?.delivered_as === "peer" ? "dispatcher" : "agent",
        target,
        displayString(resultRecord?.title),
      );
    }
    case AWAIT_AGENT_TOOL:
      return workerSubject(
        displayString(resultRecord?.target) ??
          displayString(argRecord?.target),
      );
    case SPAWN_DISPATCHER_TOOL: {
      const dispatcherId = displayString(resultRecord?.dispatcher_id);
      if (dispatcherId === null) return null;
      return withTitle(
        "dispatcher",
        dispatcherId,
        displayString(resultRecord?.title) ??
          displayString(argRecord?.title),
      );
    }
    case SEND_PEER_TOOL: {
      const target =
        displayString(resultRecord?.to_session) ??
        displayString(argRecord?.to_session);
      return target === null ? null : withTitle("dispatcher", target, null);
    }
    default:
      return null;
  }
}


function withTitle(
  kind: ToolviewDisplaySubject["kind"],
  id: string,
  title: string | null | undefined,
): ToolviewDisplaySubject {
  return typeof title === "string" && title.length > 0
    ? { kind, id, title }
    : { kind, id };
}






export function composePresentationMeta(
  args: unknown,
  value: unknown,
  display: ((args: unknown, value: unknown) => ToolviewDisplaySubject | null) | undefined,
): unknown {
  const meta = structuredPresentationMeta(args, value);
  if (display === undefined) return meta;
  if (
    meta === null ||
    typeof meta !== "object" ||
    Array.isArray(meta)
  ) {
    return meta;
  }
  let subject: ToolviewDisplaySubject | null;
  try {
    subject = display(args, value);
  } catch {
    
    return meta;
  }
  if (subject === null) return meta;
  return { ...(meta as Record<string, unknown>), display: { subject } };
}


function renderStructured(_args: unknown, value: unknown): Array<{
  type: string;
  text?: string;
}> {
  if (value === null || value === undefined) {
    return [{ type: "text", text: "" }];
  }
  
  const record = value as Record<string, unknown>;
  if (typeof record.summary === "string") {
    return [{ type: "text", text: record.summary }];
  }
  if (typeof record.ack === "string") {
    return [{ type: "text", text: record.ack }];
  }
  if (typeof record.note === "string") {
    return [{ type: "text", text: record.note }];
  }
  
  
  
  if (typeof record.delivered === "boolean") {
    if (!record.delivered) {
      
      
      
      const prefix =
        record.reason === "no-delivery-channel"
          ? "Not delivered — recorded only for your reply."
          : "Not delivered to the user.";
      return [
        {
          type: "text",
          text: `${prefix}${typeof record.detail === "string" ? ` ${record.detail}` : ""}`,
        },
      ];
    }
    if (record.channel === "reply") {
      
      
      
      return [
        {
          type: "text",
          text: formatDeliverResultRecorded({
            ...(typeof record.todo_completed === "string"
              ? { todoId: record.todo_completed }
              : {}),
            ...(typeof record.todo_title === "string"
              ? { todoTitle: record.todo_title }
              : {}),
            ...(typeof record.attachments_not_sent === "number"
              ? { attachmentsNotSent: record.attachments_not_sent }
              : {}),
          }),
        },
      ];
    }
    const todo =
      typeof record.todo_completed === "string" ? record.todo_completed : "none";
    return [
      {
        type: "text",
        text: `Delivered to the user. Todo completed: ${todo}.`,
      },
    ];
  }
  if (typeof record.detail === "string" && record.ok === false) {
    return [{ type: "text", text: record.detail }];
  }
  return [{ type: "text", text: JSON.stringify(value) }];
}





export function resolveExecSessionId(exec: unknown): string | null {
  const record = exec as {
    agent?: { session?: { id?: unknown } };
    session?: { id?: unknown };
    sessionId?: unknown;
  } | null | undefined;
  if (record == null || typeof record !== "object") return null;
  const raw =
    record.agent?.session?.id ??
    record.session?.id ??
    record.sessionId;
  if (raw === undefined || raw === null) return null;
  return String(raw);
}


export function toRegisterableTool(
  def: DispatcherToolDef,
  executeOverride?: (args: Record<string, unknown>, exec?: unknown) => Promise<unknown>,
  display?: (args: unknown, value: unknown) => ToolviewDisplaySubject | null,
): RegisterableTool {
  return {
    name: def.name,
    description: def.description,
    
    
    
    parameters: toToolParametersSchema(def.parameters),
    output: {
      
      schema: { type: "object" },
      render: renderStructured,
      
      
      
      
      presentationMeta: (args: unknown, value: unknown): unknown =>
        composePresentationMeta(args, value, display),
    },
    execute(args: unknown, exec?: unknown): Promise<unknown> {
      const record =
        args !== null && typeof args === "object"
          ? (args as Record<string, unknown>)
          : {};
      if (executeOverride !== undefined) {
        return executeOverride(record, exec);
      }
      
      
      
      
      
      
      
      
      return def.execute(record, exec);
    },
  };
}

export interface RegisterDispatcherToolsOptions {
  




  readonly ctx: {
    readonly tools?: ToolsLike;
  };
  readonly multitask: Multitask;
  




  readonly getSessionId: () => string | null;
  readonly deliverToUser?: DeliverToUserFn;
  readonly recentActivity?: RecentActivityFn;
  
  readonly lastActivityAtMs?: (workerId: string) => number | null;
  









  readonly spawnDispatcher?: (
    opts: DispatcherSpawnOptions,
  ) => Promise<DispatcherSpawnResult>;
  











  readonly resolveModel?: (
    raw: string,
    purpose: ModelOptionPurpose,
  ) => Promise<ModelOptionResolution>;
  



  readonly language?: PolicyLanguage;
  





  readonly origin?: DispatcherOrigin;
}





export function registerDispatcherTools(
  options: RegisterDispatcherToolsOptions,
): Array<() => void> {
  const tools = options.ctx.tools;
  if (tools === undefined || typeof tools.register !== "function") {
    return [];
  }
  const defs = createDispatcherTools({
    multitask: options.multitask,
    getSessionId: options.getSessionId,
    ...(options.deliverToUser !== undefined
      ? { deliverToUser: options.deliverToUser }
      : {}),
    ...(options.recentActivity !== undefined
      ? { recentActivity: options.recentActivity }
      : {}),
    ...(options.lastActivityAtMs !== undefined
      ? { lastActivityAtMs: options.lastActivityAtMs }
      : {}),
    ...(options.spawnDispatcher !== undefined
      ? { spawnDispatcher: options.spawnDispatcher }
      : {}),
    ...(options.resolveModel !== undefined
      ? { resolveModel: options.resolveModel }
      : {}),
    ...(options.language !== undefined ? { language: options.language } : {}),
    ...(options.origin !== undefined ? { origin: options.origin } : {}),
  });
  const disposers: Array<() => void> = [];
  for (const def of defs) {
    const dispose = tools.register(
      toRegisterableTool(def, undefined, (args, value) =>
        projectDisplaySubject(def.name, args, value, options.multitask),
      ),
    );
    disposers.push(dispose);
  }
  return disposers;
}
