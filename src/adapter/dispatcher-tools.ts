


















import type { Multitask } from "../core/multitask.js";
import type {
  DispatcherSpawnOptions,
  DispatcherSpawnResult,
} from "../core/types.js";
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
  if (typeof record.detail === "string" && record.ok === false) {
    return [{ type: "text", text: record.detail }];
  }
  if (typeof record.delivered === "boolean") {
    const todo =
      typeof record.todo_completed === "string" ? record.todo_completed : "none";
    return [
      {
        type: "text",
        text: record.delivered
          ? `Delivered to the user. Todo completed: ${todo}.`
          : `Not delivered.${typeof record.detail === "string" ? ` ${record.detail}` : ""}`,
      },
    ];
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
): RegisterableTool {
  return {
    name: def.name,
    description: def.description,
    
    
    
    parameters: toToolParametersSchema(def.parameters),
    output: {
      
      schema: { type: "object" },
      render: renderStructured,
      
      
      presentationMeta: structuredPresentationMeta,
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
    ...(options.language !== undefined ? { language: options.language } : {}),
    ...(options.origin !== undefined ? { origin: options.origin } : {}),
  });
  const disposers: Array<() => void> = [];
  for (const def of defs) {
    const dispose = tools.register(toRegisterableTool(def));
    disposers.push(dispose);
  }
  return disposers;
}
