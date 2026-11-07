













import type { Multitask } from "./multitask.js";
import {
  deriveWorkerLiveness,
  type WorkerLiveness,
} from "./liveness.js";
import { deriveWorkerStage, type WorkerStage } from "./worker-stage.js";
import {
  assembleTurnReminder,
} from "./policy/assembler.js";
import {
  CHECK_WORKERS_TOOL,
  DELIVER_RESULT_TOOL,
  MESSAGE_AGENT_TOOL,
  SPAWN_WORKER_TOOL,
  STEER_WORKER_TOOL,
  STOP_WORKER_TOOL,
  AWAIT_AGENT_TOOL,
  SPAWN_DISPATCHER_TOOL,
  TOOL_DESCRIPTIONS,
  toolDescriptionsFor,
  type DispatcherOrigin,
  type PolicyLanguage,
} from "./policy/prompts.js";
import { AWAIT_INVALID_TIMEOUT_DETAIL } from "./settle-records.js";
import { sanitizeModelOptionValue } from "./model-option-value.js";
import {
  isWorkerReplyStatus,
  workerReplySenderLabel,
  type PeerEnvelope,
  type PeerSendAck,
  type WorkerReplyOrigin,
  type WorkerReplyStatus,
} from "./peer-types.js";
import {
  formatCheckSummary,
  formatDeliverResultRecorded,
  formatDeliverResultUnknownTarget,
  formatMessageAgentRateLimited,
  formatMessageAgentRefusal,
  formatMessageAgentSteerNote,
  formatMessageAgentDormantSteerNote,
  formatDormantSteerNote,
  formatPeerSendAck,
  formatSpawnAck,
  formatSpawnDispatcherNote,
  formatStopHoldReleaseFailedNote,
  formatUnknownWorkerDetail,
  formatSteerNote,
  formatStopNote,
  formatStopUnknownStateNote,
  toAwaitAgentToolResult,
  toCheckRow,
  type AwaitAgentToolResult,
  type CheckWorkersToolResult,
  type DeliverResultToolResult,
  type MessageAgentToolResult,
  type SpawnDispatcherToolResult,
  type SpawnWorkerToolResult,
  type SteerWorkerToolResult,
  type StopWorkerToolResult,
  type WorkerCheckRow,
} from "./tool-results.js";
import type {
  DispatcherSpawnOptions,
  DispatcherSpawnResult,
  ModelFallbackNotice,
  ModelOptionPurpose,
  ModelOptionResolution,
  ModelRoute,
  SpawnResult,
  WorkerSummary,
} from "./types.js";


export interface ToolParameterNode {
  readonly type: string;
  readonly description?: string;
  readonly required?: boolean;
  readonly enum?: readonly string[];
  readonly items?: ToolParameterNode;
  readonly properties?: Readonly<Record<string, ToolParameterNode>>;
  readonly additionalProperties?: boolean;
}


export interface DispatcherToolDef {
  readonly name: string;
  readonly description: string;
  readonly parameters: ToolParameterNode;
  








  readonly execute: (
    args: Record<string, unknown>,
    exec?: unknown,
  ) => Promise<unknown>;
}












export function toToolParametersSchema(
  node: ToolParameterNode,
): Record<string, unknown> {
  const schema: Record<string, unknown> = { type: node.type };
  if (node.description !== undefined) {
    schema.description = node.description;
  }
  if (node.enum !== undefined) {
    schema.enum = [...node.enum];
  }
  if (node.additionalProperties !== undefined) {
    schema.additionalProperties = node.additionalProperties;
  }
  if (node.items !== undefined) {
    schema.items = toToolParametersSchema(node.items);
  }
  if (node.properties !== undefined) {
    const properties: Record<string, unknown> = {};
    const required: string[] = [];
    for (const [name, child] of Object.entries(node.properties)) {
      properties[name] = toToolParametersSchema(child);
      if (child.required === true) required.push(name);
    }
    schema.properties = properties;
    if (required.length > 0) schema.required = required;
  }
  return schema;
}


export type DeliverToUserFn = (
  text: string,
  attachmentPaths?: readonly string[],
) => Promise<boolean>;


export type RecentActivityFn = (workerId: string) => string | null;

export interface DispatcherToolDeps {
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
  



  readonly now?: () => number;
  



  readonly language?: PolicyLanguage;
  










  readonly origin?: DispatcherOrigin;
}







export function readExecSignal(exec: unknown): AbortSignal | undefined {
  if (exec === null || typeof exec !== "object") return undefined;
  const raw = (exec as { signal?: unknown }).signal;
  if (raw === null || typeof raw !== "object") return undefined;
  const candidate = raw as { aborted?: unknown; addEventListener?: unknown };
  if (
    typeof candidate.aborted !== "boolean" ||
    typeof candidate.addEventListener !== "function"
  ) {
    return undefined;
  }
  return raw as AbortSignal;
}

function requireString(args: Record<string, unknown>, key: string): string {
  const value = args[key];
  if (typeof value !== "string" || value.length === 0) {
    throw new Error(`${key} is required and must be a non-empty string`);
  }
  return value;
}

function optionalString(
  args: Record<string, unknown>,
  key: string,
): string | undefined {
  const value = args[key];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") {
    throw new Error(`${key} must be a string when provided`);
  }
  return value;
}

function optionalStringArray(
  args: Record<string, unknown>,
  key: string,
): string[] | undefined {
  const value = args[key];
  if (value === undefined || value === null) return undefined;
  if (!Array.isArray(value)) {
    throw new Error(`${key} must be an array of strings when provided`);
  }
  return value.map((item, index) => {
    if (typeof item !== "string") {
      throw new Error(`${key}[${index}] must be a string`);
    }
    return item;
  });
}

const STREAM_KEY_PARAM: ToolParameterNode = {
  type: "string",
  required: true,
  description:
    "Stable id for the logical stream. One live worker per key. Reuse the todo id when a todo exists.",
};

const TITLE_PARAM: ToolParameterNode = {
  type: "string",
  required: true,
  description: "Short human title (3–8 words). Shown on wake and in check.",
};

const PROMPT_PARAM: ToolParameterNode = {
  type: "string",
  required: true,
  description:
    "Self-contained work instruction: goal, constraints, relevant context, success criteria, report format. The worker does not see this chat.",
};








const SPAWN_WORKER_MODEL_PARAM: ToolParameterNode = {
  type: "string",
  required: false,
  description:
    "Optional model for this worker. Use provider/model-id (for example " +
    '"deepseek/deepseek-reasoner"). A bare model id is accepted when it is ' +
    "unique, or when it is shared but owned by your provider; otherwise it " +
    "is ambiguous and falls back. Omit to inherit your default worker route.",
};

const SPAWN_DISPATCHER_MODEL_PARAM: ToolParameterNode = {
  type: "string",
  required: false,
  description:
    "Optional model for the summoned team leader. Use provider/model-id. A " +
    "bare model id is accepted when it is unique, or when it is shared but " +
    "owned by your provider; otherwise it is ambiguous and falls back. Omit " +
    "to inherit your current route.",
};

const SPAWN_DISPATCHER_WORKER_MODEL_PARAM: ToolParameterNode = {
  type: "string",
  required: false,
  description:
    "Optional default model for every worker this team leader later spawns. " +
    "Use provider/model-id. Omit to let workers inherit the team leader's " +
    "own route. An explicit model on spawn_worker still wins for that worker.",
};

const WORKER_ID_PARAM: ToolParameterNode = {
  type: "string",
  required: true,
  description: "Target worker id.",
};







export const SEND_PEER_TEXT_MAX_CHARS = 8000;






export const PEER_DIRECT_CONVERSATION_ID = "direct";











export const REPLY_TO_DISPATCHER_TOOL = "reply_to_dispatcher";










export const WORKER_REPLY_TEXT_MAX_CHARS = SEND_PEER_TEXT_MAX_CHARS;


export const WORKER_REPLY_STATUSES: readonly WorkerReplyStatus[] = [
  "progress",
  "blocked",
  "note",
];









export const MESSAGE_AGENT_RATE_LIMIT = 8;
export const MESSAGE_AGENT_RATE_WINDOW_MS = 60_000;






export const WORKER_REPLY_RATE_LIMIT = MESSAGE_AGENT_RATE_LIMIT;
export const WORKER_REPLY_RATE_WINDOW_MS = MESSAGE_AGENT_RATE_WINDOW_MS;









export interface AgentMessageBudget {
  
  hasCapacity(senderId: string, atMs: number): boolean;
  
  record(senderId: string, atMs: number): void;
}


export function createAgentMessageBudget(): AgentMessageBudget {
  const acceptedAt = new Map<string, number[]>();
  return {
    hasCapacity(senderId: string, atMs: number): boolean {
      const recent = (acceptedAt.get(senderId) ?? []).filter(
        (accepted) => atMs - accepted < MESSAGE_AGENT_RATE_WINDOW_MS,
      );
      acceptedAt.set(senderId, recent);
      return recent.length < MESSAGE_AGENT_RATE_LIMIT;
    },
    record(senderId: string, atMs: number): void {
      const recent = acceptedAt.get(senderId) ?? [];
      recent.push(atMs);
      acceptedAt.set(senderId, recent);
    },
  };
}


export const REPLY_TO_DISPATCHER_TOOL_DESCRIPTION = [
  "Report something to the dispatcher that spawned you without ending your turn.",
  "Use it when the parent should know about a finding, a changed assumption, or a blocker before you finish.",
  "It reaches only your parent dispatcher — never the user and never another worker.",
  "It does not finish the task: keep working, and still end with your final answer.",
  "text is capped at 8000 characters; status is one of progress, blocked, note.",
].join(" ");


export interface WorkerToolDef {
  readonly name: string;
  readonly description: string;
  readonly parameters: ToolParameterNode;
  readonly execute: (
    args: Record<string, unknown>,
    exec?: unknown,
  ) => Promise<unknown>;
}


export interface WorkerReplyToolResult {
  readonly ok: boolean;
  readonly summary: string;
  readonly message_id?: string;
  readonly status?: WorkerReplyStatus;
}

export interface WorkerReplyToolDeps {
  




  readonly multitask: Pick<Multitask, "getWorker" | "sendPeer">;
  




  readonly resolveWorkerId: (exec: unknown) => string | null;
  
  readonly newMessageId?: () => string;
  readonly now?: () => number;
}








export function createWorkerReplyTool(
  deps: WorkerReplyToolDeps,
): WorkerToolDef {
  const now = deps.now ?? (() => Date.now());
  const newMessageId =
    deps.newMessageId ?? (() => `worker-reply-${crypto.randomUUID()}`);
  





  const budget = createAgentMessageBudget();

  function refuse(summary: string): WorkerReplyToolResult {
    return { ok: false, summary };
  }

  return {
    name: REPLY_TO_DISPATCHER_TOOL,
    description: REPLY_TO_DISPATCHER_TOOL_DESCRIPTION,
    parameters: {
      type: "object",
      additionalProperties: false,
      properties: {
        text: {
          type: "string",
          required: true,
          description:
            "The update itself. Short and concrete: what changed, what you found, or what blocks you.",
        },
        status: {
          type: "string",
          required: false,
          enum: [...WORKER_REPLY_STATUSES],
          description:
            "Optional status word: progress, blocked, or note. It is metadata, not a completion signal.",
        },
      },
    },

    async execute(
      args: Record<string, unknown>,
      exec?: unknown,
    ): Promise<WorkerReplyToolResult> {
      const workerId = deps.resolveWorkerId(exec);
      if (workerId === null) {
        return refuse(
          "reply_to_dispatcher is only available to workers; no reply was sent.",
        );
      }
      const record = deps.multitask.getWorker(workerId);
      if (record === undefined) {
        return refuse(
          "reply_to_dispatcher is only available to workers; no reply was sent.",
        );
      }

      const textRaw = args.text;
      if (typeof textRaw !== "string") {
        return refuse("text is required and must be a non-empty string.");
      }
      const text = textRaw.trim();
      if (text.length === 0) {
        return refuse("text is required and must be a non-empty string.");
      }
      if (text.length > WORKER_REPLY_TEXT_MAX_CHARS) {
        return refuse(
          `text is ${text.length} characters; a mid-task reply is capped at ` +
            `${WORKER_REPLY_TEXT_MAX_CHARS} — shorten it and try again.`,
        );
      }

      const statusRaw = args.status;
      let status: WorkerReplyStatus | undefined;
      if (statusRaw !== undefined && statusRaw !== null) {
        if (!isWorkerReplyStatus(statusRaw)) {
          return refuse(
            `status must be one of ${WORKER_REPLY_STATUSES.join(", ")} when provided.`,
          );
        }
        status = statusRaw;
      }

      const at = now();
      if (!budget.hasCapacity(workerId, at)) {
        return refuse(
          `rate limit reached: at most ${WORKER_REPLY_RATE_LIMIT} replies per ` +
            `${WORKER_REPLY_RATE_WINDOW_MS / 1000} seconds. Nothing was sent; ` +
            `batch your next update.`,
        );
      }

      const origin: WorkerReplyOrigin = {
        kind: "worker-reply",
        workerId,
        ...(status !== undefined ? { status } : {}),
      };
      const envelope: PeerEnvelope = {
        messageId: newMessageId(),
        fromAgentId: workerId,
        fromName: workerReplySenderLabel(record.title, status),
        to: { kind: "agent", agentId: record.parentSessionId },
        conversationId: PEER_DIRECT_CONVERSATION_ID,
        text,
        
        
        priority: false,
        createdAtMs: at,
        origin,
      };

      const ack: PeerSendAck = deps.multitask.sendPeer(
        record.parentSessionId,
        envelope,
      );
      if (!ack.ok) {
        return refuse(
          `the reply was not delivered (${ack.reason}): ${ack.detail}`,
        );
      }

      budget.record(workerId, at);
      return {
        ok: true,
        message_id: ack.messageId,
        ...(status !== undefined ? { status } : {}),
        summary:
          "Reply sent to your dispatcher. Keep working — this did not end your turn; " +
          "your final answer is still required.",
      };
    },
  };
}







export interface RegisterableWorkerTool {
  readonly name: string;
  readonly description: string;
  readonly parameters: unknown;
  readonly output: {
    readonly schema: unknown;
    readonly render: (
      args: unknown,
      value: unknown,
    ) => Array<{ readonly type: string; readonly text?: string }>;
  };
  readonly execute: (args: unknown, exec?: unknown) => Promise<unknown>;
}


export function toRegisterableWorkerTool(
  def: WorkerToolDef,
): RegisterableWorkerTool {
  return {
    name: def.name,
    description: def.description,
    
    
    parameters: toToolParametersSchema(def.parameters),
    output: {
      schema: { type: "object" },
      render: (_args, value) => {
        const record = value as { summary?: unknown } | null | undefined;
        return [
          {
            type: "text",
            text:
              record != null && typeof record.summary === "string"
                ? record.summary
                : "",
          },
        ];
      },
    },
    execute(args: unknown, exec?: unknown): Promise<unknown> {
      const record =
        args !== null && typeof args === "object"
          ? (args as Record<string, unknown>)
          : {};
      return def.execute(record, exec);
    },
  };
}


export interface WorkerToolSurface {
  register(definition: unknown): () => void;
}






export function createWorkerLocalToolDefs(
  deps: WorkerReplyToolDeps,
): readonly RegisterableWorkerTool[] {
  return [toRegisterableWorkerTool(createWorkerReplyTool(deps))];
}








export function registerWorkerLocalTools(
  surface: WorkerToolSurface,
  deps: WorkerReplyToolDeps,
): Array<() => void> {
  return [surface.register(toRegisterableWorkerTool(createWorkerReplyTool(deps)))];
}


















export const HOST_SPAWN_TOOL_CANDIDATES: readonly string[] = [
  "subagent",
  "subagent_fork",
  "list_subagent_models",
];





export interface DispatcherScopedToolSurface {
  
  schemas(scope?: unknown): ReadonlyArray<{ readonly name: string }>;
  



  restrict?(filter: {
    readonly allow?: readonly string[];
    readonly deny?: readonly string[];
  }): () => void;
}









export function withheldHostSpawnTools(
  knownToolNames: ReadonlySet<string>,
): string[] {
  return HOST_SPAWN_TOOL_CANDIDATES.filter((name) =>
    knownToolNames.has(name),
  );
}





















export function withholdHostSpawnTools(
  surface: DispatcherScopedToolSurface,
  scope?: unknown,
): (() => void) | null {
  if (typeof surface.restrict !== "function") return null;
  let known: ReadonlySet<string>;
  try {
    known = new Set(surface.schemas(scope).map((schema) => schema.name));
  } catch {
    
    
    return null;
  }
  const deny = withheldHostSpawnTools(known);
  if (deny.length === 0) return null;
  return surface.restrict({ deny });
}













export function createDispatcherTools(
  deps: DispatcherToolDeps,
): DispatcherToolDef[] {
  const { multitask, getSessionId } = deps;
  const nowMs = deps.now ?? (() => Date.now());
  
  const descriptions = toolDescriptionsFor(deps.language ?? "en");
  






  const maySummonDispatchers = (deps.origin ?? "user") !== "spawned";
  





  const budget = createAgentMessageBudget();

  function requireSessionId(): string {
    const sessionId = getSessionId();
    if (sessionId === null) {
      throw new Error("no dispatcher session bound");
    }
    return sessionId;
  }

  






  function pruneIfUnlinked(createdTodoId: string | null): void {
    if (createdTodoId === null) return;
    const entry = multitask.todos.get(createdTodoId);
    if (entry === undefined) return;
    if (entry.workerId !== null) return;
    multitask.todos.prune(createdTodoId);
  }

  













  async function resolveModelArg(
    value: string | undefined,
    option: "model" | "worker_model",
    purpose: ModelOptionPurpose,
  ): Promise<{
    route?: ModelRoute;
    fallback?: ModelFallbackNotice;
  }> {
    if (value === undefined) return {};
    const trimmed = value.trim();
    if (trimmed === "") return {};
    const resolve = deps.resolveModel;
    if (resolve === undefined) {
      throw new Error(
        "a model option was provided but no model resolver is wired (host wiring bug)",
      );
    }
    let result: ModelOptionResolution | undefined;
    try {
      result = await resolve(trimmed, purpose);
    } catch {
      result = undefined;
    }
    if (result?.kind === "resolved") return { route: result.route };
    if (result?.kind === "fallback") {
      const requested =
        typeof result.requested === "string" ? result.requested : trimmed;
      return {
        fallback: {
          option,
          requested: sanitizeModelOptionValue(requested),
          reason: result.reason,
        },
      };
    }
    
    
    
    return {
      fallback: {
        option,
        requested: sanitizeModelOptionValue(trimmed),
        reason: "catalog-error",
      },
    };
  }

  const spawnWorker: DispatcherToolDef = {
    name: SPAWN_WORKER_TOOL,
    description: descriptions[SPAWN_WORKER_TOOL],
    parameters: {
      type: "object",
      additionalProperties: false,
      properties: {
        stream_key: STREAM_KEY_PARAM,
        title: TITLE_PARAM,
        prompt: PROMPT_PARAM,
        model: SPAWN_WORKER_MODEL_PARAM,
        todo_id: {
          type: "string",
          required: false,
          description:
            "Links an existing todo entry; an unknown id is refused. " +
            "When omitted, the spawn creates the entry from the title.",
        },
      },
    },
    async execute(args): Promise<SpawnWorkerToolResult> {
      const parentSessionId = requireSessionId();
      const streamKey = requireString(args, "stream_key");
      const title = requireString(args, "title");
      const prompt = requireString(args, "prompt");
      const todoId = optionalString(args, "todo_id");
      
      
      
      const resolvedModel = await resolveModelArg(
        optionalString(args, "model"),
        "model",
        "worker",
      );

      
      
      
      
      
      if (todoId !== undefined) {
        const existing = multitask.todos.get(todoId);
        if (existing === undefined || existing.sessionId !== parentSessionId) {
          return {
            ok: false,
            reason: "unknown-todo-id",
            detail:
              `todo entry "${todoId}" does not exist in this session; omit ` +
              `todo_id to let the spawn create the entry, or pass an existing id`,
          };
        }
        if (existing.workerId !== null) {
          return {
            ok: false,
            reason: "todo-already-linked",
            detail:
              `todo entry "${todoId}" is already linked to worker ` +
              `${existing.workerId}; steer that worker or omit todo_id for a ` +
              `new entry`,
          };
        }
      }

      
      
      
      
      
      
      let createdTodoId: string | null = null;
      if (todoId === undefined) {
        createdTodoId = multitask.createTodo({
          sessionId: parentSessionId,
          title,
          streamKey,
        }).id;
      }
      const linkedTodoId = todoId ?? createdTodoId ?? undefined;
      const request = {
        parentSessionId,
        streamKey,
        title,
        prompt,
        ...(linkedTodoId !== undefined ? { todoId: linkedTodoId } : {}),
        ...(resolvedModel.route !== undefined
          ? { model: resolvedModel.route }
          : {}),
      };
      let result: SpawnResult;
      try {
        result = await multitask.spawnWorker(request);
      } catch (error) {
        
        
        
        
        
        
        
        pruneIfUnlinked(createdTodoId);
        throw error;
      }
      if (!result.ok) {
        pruneIfUnlinked(createdTodoId);
        return {
          ok: false,
          reason: "duplicate-stream-key",
          detail: result.detail,
        };
      }
      return {
        ok: true,
        worker_id: result.workerId,
        stream_key: streamKey,
        title,
        ack: formatSpawnAck({
          title,
          workerId: result.workerId,
          streamKey,
          prompt,
          ...(resolvedModel.fallback !== undefined
            ? { modelFallbacks: [resolvedModel.fallback] }
            : {}),
        }),
        ...(resolvedModel.fallback !== undefined
          ? { model_fallbacks: [resolvedModel.fallback] }
          : {}),
      };
    },
  };

  const checkWorkers: DispatcherToolDef = {
    name: CHECK_WORKERS_TOOL,
    description: descriptions[CHECK_WORKERS_TOOL],
    parameters: {
      type: "object",
      additionalProperties: false,
      properties: {
        worker_id: {
          type: "string",
          required: false,
          description:
            "When set, return one worker; when omitted, return the roster.",
        },
      },
    },
    async execute(args): Promise<CheckWorkersToolResult> {
      const parentSessionId = requireSessionId();
      const workerId = optionalString(args, "worker_id");
      const activity = deps.recentActivity;
      const lastActivityAtMs = deps.lastActivityAtMs;
      





      const livenessOf = (summary: WorkerSummary): WorkerLiveness | null => {
        if (lastActivityAtMs === undefined) return null;
        return deriveWorkerLiveness(
          {
            status: summary.status,
            startedAtMs: summary.startedAtMs,
            toolCallCount: summary.toolCallCount,
            lastActivityAtMs: lastActivityAtMs(summary.workerId) ?? null,
          },
          Date.now(),
        );
      };
      





      const todosById = new Map(
        multitask.listTodos(parentSessionId).map((t) => [t.id, t]),
      );
      const stageOf = (summary: WorkerSummary): WorkerStage =>
        deriveWorkerStage({
          status: summary.status,
          linkedTodo:
            summary.todoId !== null ? todosById.get(summary.todoId) : undefined,
        });

      if (workerId !== undefined) {
        const record = multitask.getWorker(workerId);
        if (
          record === undefined ||
          record.parentSessionId !== parentSessionId
        ) {
          return {
            ok: false,
            reason: "unknown-worker",
            detail: formatUnknownWorkerDetail(workerId),
          };
        }
        const summaries = multitask.listWorkers(parentSessionId);
        const summary = summaries.find((row) => row.workerId === workerId);
        if (summary === undefined) {
          return {
            ok: false,
            reason: "unknown-worker",
            detail: formatUnknownWorkerDetail(workerId),
          };
        }
        const row = toCheckRow(
          summary,
          activity?.(workerId) ?? null,
          livenessOf(summary),
          stageOf(summary),
        );
        return {
          ok: true,
          rows: [row],
          summary: formatCheckSummary([row]),
        };
      }

      const summaries = multitask.listWorkers(parentSessionId);
      const rows: WorkerCheckRow[] = summaries.map((summary) =>
        toCheckRow(
          summary,
          activity?.(summary.workerId) ?? null,
          livenessOf(summary),
          stageOf(summary),
        ),
      );
      return {
        ok: true,
        rows,
        summary: formatCheckSummary(rows),
      };
    },
  };

  const steerWorker: DispatcherToolDef = {
    name: STEER_WORKER_TOOL,
    description: descriptions[STEER_WORKER_TOOL],
    parameters: {
      type: "object",
      additionalProperties: false,
      properties: {
        worker_id: WORKER_ID_PARAM,
        message: {
          type: "string",
          required: true,
          description: "The correction itself, not a meta-sentence.",
        },
      },
    },
    async execute(args): Promise<SteerWorkerToolResult> {
      const sessionId = requireSessionId();
      const workerId = requireString(args, "worker_id");
      const message = requireString(args, "message");
      
      
      
      
      const owner =
        multitask.getWorker(workerId)?.parentSessionId ??
        multitask.durableWorkerParent(workerId);
      if (owner !== undefined && owner !== sessionId) {
        return {
          ok: false,
          reason: "unknown-worker",
          detail: formatUnknownWorkerDetail(workerId),
        };
      }
      const result = await multitask.steerWorker(workerId, message);
      if (!result.ok) {
        return {
          ok: false,
          reason: result.reason,
          detail: result.detail,
        };
      }
      const record = multitask.getWorker(workerId);
      const title = record?.title ?? workerId;
      return {
        ok: true,
        worker_id: workerId,
        ...(record !== undefined ? { title: record.title } : {}),
        ...(result.dormant === true ? { dormant: true as const } : {}),
        
        
        note:
          result.dormant === true
            ? formatDormantSteerNote(title)
            : formatSteerNote(title),
      };
    },
  };

  const stopWorker: DispatcherToolDef = {
    name: STOP_WORKER_TOOL,
    description: descriptions[STOP_WORKER_TOOL],
    parameters: {
      type: "object",
      additionalProperties: false,
      properties: {
        worker_id: WORKER_ID_PARAM,
      },
    },
    async execute(args): Promise<StopWorkerToolResult> {
      const sessionId = requireSessionId();
      const workerId = requireString(args, "worker_id");
      const record = multitask.getWorker(workerId);
      
      
      
      if (record !== undefined && record.parentSessionId !== sessionId) {
        return {
          ok: false,
          reason: "already-settled",
          detail: formatUnknownWorkerDetail(workerId),
        };
      }
      if (record === undefined) {
        
        
        
        
        
        const hold = multitask
          .listUnknownStateHolds(sessionId)
          .find((held) => held.workerId === workerId);
        if (hold !== undefined) {
          
          
          
          
          const release =
            await multitask.releaseUnknownStateHoldOutcome(workerId);
          if (release.ok) {
            return {
              ok: true,
              worker_id: workerId,
              mode: "released-hold",
              note: formatStopUnknownStateNote(workerId, hold.streamKey),
            };
          }
          if (release.reason === "hold-release-failed") {
            return {
              ok: false,
              reason: "hold-release-failed",
              detail: formatStopHoldReleaseFailedNote(workerId),
            };
          }
          
          
          
        }
        
        
        return {
          ok: false,
          reason: "already-settled",
          detail: formatUnknownWorkerDetail(workerId),
        };
      }
      const result = await multitask.abortWorker(workerId);
      if (!result.ok) {
        return {
          ok: false,
          reason: "already-settled",
          detail: result.detail,
        };
      }
      return {
        ok: true,
        worker_id: workerId,
        title: record.title,
        mode: "stopped",
        note: formatStopNote(),
      };
    },
  };

  const deliverResult: DispatcherToolDef = {
    name: DELIVER_RESULT_TOOL,
    description: descriptions[DELIVER_RESULT_TOOL],
    parameters: {
      type: "object",
      additionalProperties: false,
      properties: {
        text: {
          type: "string",
          required: true,
          description:
            "What the user sees. Start with the specific outcome.",
        },
        todo_id: {
          type: "string",
          required: false,
          description:
            "Ledger entry to mark completed once this result is recorded for the user.",
        },
        attachment_paths: {
          type: "array",
          required: false,
          description:
            "Optional local paths the dispatcher chooses to attach. Never auto-attached from a worker report.",
          items: { type: "string" },
        },
      },
    },
    async execute(args): Promise<DeliverResultToolResult> {
      const sessionId = requireSessionId();
      const text = requireString(args, "text");
      const todoId = optionalString(args, "todo_id");
      const attachmentPaths = optionalStringArray(args, "attachment_paths");

      
      
      
      
      let todoTitle: string | undefined;
      if (todoId !== undefined) {
        const entry = multitask.todos.get(todoId);
        if (entry === undefined || entry.sessionId !== sessionId) {
          return {
            ok: false,
            delivered: false,
            todo_completed: null,
            reason: "unknown-target",
            detail: formatDeliverResultUnknownTarget(todoId),
          };
        }
        todoTitle = entry.title;
      }

      
      
      
      
      
      if (deps.deliverToUser === undefined) {
        let todoCompleted: string | null = null;
        if (todoId !== undefined) {
          
          
          
          const marked = multitask.markDelivered(todoId, text);
          if (!marked) {
            return {
              ok: false,
              delivered: false,
              todo_completed: null,
              reason: "send-failed",
              detail: `todo ${todoId} could not be marked delivered, so the obligation is still open; state the result in your reply anyway.`,
            };
          }
          todoCompleted = todoId;
        }
        const attachmentsNotSent =
          attachmentPaths === undefined ? 0 : attachmentPaths.length;
        return {
          ok: true,
          delivered: true,
          channel: "reply",
          todo_completed: todoCompleted,
          ...(todoTitle !== undefined ? { todo_title: todoTitle } : {}),
          ...(attachmentsNotSent > 0
            ? { attachments_not_sent: attachmentsNotSent }
            : {}),
          detail: formatDeliverResultRecorded({
            ...(todoCompleted !== null ? { todoId: todoCompleted } : {}),
            ...(todoTitle !== undefined ? { todoTitle } : {}),
            ...(attachmentsNotSent > 0 ? { attachmentsNotSent } : {}),
          }),
        };
      }

      let delivered = false;
      let detail: string | undefined;
      try {
        delivered = await deps.deliverToUser(
          text,
          attachmentPaths === undefined ? undefined : attachmentPaths,
        );
      } catch (error) {
        delivered = false;
        detail = error instanceof Error ? error.message : String(error);
      }

      if (!delivered) {
        return {
          ok: false,
          delivered: false,
          todo_completed: null,
          reason: "send-failed",
          ...(detail !== undefined ? { detail } : {}),
        };
      }

      let todoCompleted: string | null = null;
      if (todoId !== undefined) {
        
        
        const marked = multitask.markDelivered(todoId, text);
        todoCompleted = marked ? todoId : null;
        if (!marked) {
          detail = `todo ${todoId} could not be marked delivered`;
        }
      }

      return {
        ok: true,
        delivered: true,
        channel: "send",
        todo_completed: todoCompleted,
        ...(todoTitle !== undefined ? { todo_title: todoTitle } : {}),
        ...(detail !== undefined ? { detail } : {}),
      };
    },
  };

  
















  const messageAgent: DispatcherToolDef = {
    name: MESSAGE_AGENT_TOOL,
    description: descriptions[MESSAGE_AGENT_TOOL],
    parameters: {
      type: "object",
      additionalProperties: false,
      properties: {
        target: {
          type: "string",
          required: true,
          description:
            "Who the message is for: one of YOUR worker ids (from a spawn ack) or another dispatcher's session id (from a message you received).",
        },
        text: {
          type: "string",
          required: true,
          description:
            "The message itself. Self-contained — the target does not see this conversation.",
        },
        priority: {
          type: "boolean",
          required: false,
          description:
            "Dispatcher targets only: ask for attention now. May interrupt only the peer's background work — never a turn their user is driving. Ignored for worker targets (a worker message always folds in at the next step boundary). Default false.",
        },
      },
    },
    async execute(args): Promise<MessageAgentToolResult> {
      const senderSessionId = requireSessionId();
      const target = requireString(args, "target");
      const text = requireString(args, "text");
      const priority = args.priority === undefined ? false : args.priority;
      if (typeof priority !== "boolean") {
        return {
          ok: false,
          reason: "invalid-envelope",
          detail: "priority must be a boolean when provided",
        };
      }
      if (text.length > SEND_PEER_TEXT_MAX_CHARS) {
        
        
        return {
          ok: false,
          reason: "invalid-envelope",
          detail: `text is ${text.length} characters; an agent message is capped at ${SEND_PEER_TEXT_MAX_CHARS} — send a shorter message`,
        };
      }

      const workerRecord = multitask.getWorker(target);
      if (
        workerRecord !== undefined &&
        workerRecord.parentSessionId !== senderSessionId
      ) {
        return {
          ok: false,
          reason: "unknown-target",
          detail: formatMessageAgentRefusal({
            reason: "unknown-target",
            target,
          }),
        };
      }

      








      const durableParent =
        workerRecord === undefined
          ? multitask.durableWorkerParent(target)
          : undefined;
      if (durableParent !== undefined && durableParent !== senderSessionId) {
        return {
          ok: false,
          reason: "unknown-target",
          detail: formatMessageAgentRefusal({
            reason: "unknown-target",
            target,
          }),
        };
      }

      
      
      
      const at = nowMs();
      if (!budget.hasCapacity(senderSessionId, at)) {
        return {
          ok: false,
          reason: "rate-limited",
          detail: formatMessageAgentRateLimited({
            limit: MESSAGE_AGENT_RATE_LIMIT,
            windowSeconds: MESSAGE_AGENT_RATE_WINDOW_MS / 1000,
          }),
        };
      }

      const messageId = `agent-${crypto.randomUUID()}`;

      if (workerRecord !== undefined || durableParent !== undefined) {
        
        
        const result = await multitask.steerWorker(target, text);
        if (!result.ok) {
          
          
          
          
          return {
            ok: false,
            reason: "not-running",
            detail: formatMessageAgentRefusal({
              reason: "not-running",
              target,
            }),
          };
        }
        budget.record(senderSessionId, at);
        return {
          ok: true,
          target,
          delivered_as: "steer",
          message_id: messageId,
          ...(result.dormant === true ? { dormant: true as const } : {}),
          
          
          
          note:
            result.dormant === true
              ? formatMessageAgentDormantSteerNote(workerRecord?.title ?? target)
              : formatMessageAgentSteerNote(workerRecord?.title ?? target),
        };
      }

      
      const ack = multitask.sendPeer(target, {
        messageId,
        fromAgentId: senderSessionId,
        fromName: senderSessionId,
        to: { kind: "agent", agentId: target },
        conversationId: PEER_DIRECT_CONVERSATION_ID,
        text,
        priority,
        createdAtMs: at,
      });
      if (!ack.ok) {
        
        
        if (
          ack.reason === "invalid-envelope" ||
          ack.reason === "message-id-reuse"
        ) {
          return { ok: false, reason: "invalid-envelope", detail: ack.detail };
        }
        return {
          ok: false,
          reason: ack.reason,
          detail: formatMessageAgentRefusal({ reason: ack.reason, target }),
        };
      }
      budget.record(senderSessionId, at);
      return {
        ok: true,
        target,
        delivered_as: "peer",
        message_id: ack.messageId,
        note: formatPeerSendAck({
          toSession: target,
          messageId: ack.messageId,
          priority,
        }),
      };
    },
  };

  























  const awaitAgent: DispatcherToolDef = {
    name: AWAIT_AGENT_TOOL,
    description: descriptions[AWAIT_AGENT_TOOL],
    parameters: {
      type: "object",
      additionalProperties: false,
      properties: {
        target: {
          type: "string",
          required: true,
          description:
            "Worker id to wait for. One of YOUR workers only — a dispatcher session is not awaitable.",
        },
        timeout_ms: {
          type: "number",
          required: false,
          description:
            "Max wait, 0–120000 ms. 0 returns the current state immediately. Default 30000.",
        },
      },
    },
    async execute(args, exec): Promise<AwaitAgentToolResult> {
      const target = requireString(args, "target");
      
      
      
      
      const timeoutRaw = args.timeout_ms;
      if (
        timeoutRaw !== undefined &&
        typeof timeoutRaw !== "number"
      ) {
        return {
          ok: false,
          reason: "invalid-timeout",
          detail: AWAIT_INVALID_TIMEOUT_DETAIL,
        };
      }
      const sessionId = requireSessionId();
      const outcome = await multitask.awaitWorker(
        sessionId,
        target,
        typeof timeoutRaw === "number" ? timeoutRaw : undefined,
        readExecSignal(exec),
      );
      return toAwaitAgentToolResult(target, outcome);
    },
  };

  
























  const spawnDispatcher: DispatcherToolDef = {
    name: SPAWN_DISPATCHER_TOOL,
    description: descriptions[SPAWN_DISPATCHER_TOOL],
    parameters: {
      type: "object",
      additionalProperties: false,
      properties: {
        title: {
          type: "string",
          required: true,
          description:
            "Short human title for the summoned dispatcher (3–8 words). The host shows it on the child session.",
        },
        prompt: {
          type: "string",
          required: true,
          description:
            "Problem and outcome handoff: what to own, what done looks like, and what to report back. Self-contained — the new dispatcher does not see this conversation.",
        },
        model: SPAWN_DISPATCHER_MODEL_PARAM,
        worker_model: SPAWN_DISPATCHER_WORKER_MODEL_PARAM,
      },
    },
    async execute(
      args: Record<string, unknown>,
      exec?: unknown,
    ): Promise<SpawnDispatcherToolResult> {
      
      
      const titleRaw = args.title;
      if (typeof titleRaw !== "string" || titleRaw.trim().length === 0) {
        return {
          ok: false,
          reason: "invalid-args",
          detail: "title is required and must be a non-empty string.",
        };
      }
      const promptRaw = args.prompt;
      if (typeof promptRaw !== "string" || promptRaw.trim().length === 0) {
        return {
          ok: false,
          reason: "invalid-args",
          detail: "prompt is required and must be a non-empty string.",
        };
      }
      const title = titleRaw.trim();
      const prompt = promptRaw.trim();
      const parentSessionId = requireSessionId();

      const seam = deps.spawnDispatcher;
      if (seam === undefined) {
        
        
        
        throw new Error(
          "spawn_dispatcher is registered but no dispatcher-spawn seam is wired",
        );
      }
      
      
      
      const resolvedLeader = await resolveModelArg(
        optionalString(args, "model"),
        "model",
        "leader",
      );
      const resolvedWorkerDefault = await resolveModelArg(
        optionalString(args, "worker_model"),
        "worker_model",
        "worker-default",
      );
      const modelNotices: ModelFallbackNotice[] = [];
      if (resolvedLeader.fallback !== undefined) {
        modelNotices.push(resolvedLeader.fallback);
      }
      if (resolvedWorkerDefault.fallback !== undefined) {
        modelNotices.push(resolvedWorkerDefault.fallback);
      }
      const signal = readExecSignal(exec);
      let dispatcherId: string;
      try {
        const result = await seam({
          parentSessionId,
          title,
          prompt,
          ...(resolvedLeader.route !== undefined
            ? { model: resolvedLeader.route }
            : {}),
          ...(resolvedWorkerDefault.route !== undefined
            ? { workerModel: resolvedWorkerDefault.route }
            : {}),
          ...(signal !== undefined ? { signal } : {}),
        });
        dispatcherId = result.dispatcherId;
      } catch (error) {
        
        
        
        return {
          ok: false,
          reason: "host-refused",
          detail: `the host refused the dispatcher spawn: ${
            error instanceof Error ? error.message : String(error)
          }`,
        };
      }

      return {
        ok: true,
        dispatcher_id: dispatcherId,
        title,
        note: formatSpawnDispatcherNote({
          title,
          dispatcherId,
          ...(modelNotices.length > 0
            ? { modelFallbacks: modelNotices }
            : {}),
        }),
        ...(modelNotices.length > 0
          ? { model_fallbacks: modelNotices }
          : {}),
      };
    },
  };

  
  
  const tools: DispatcherToolDef[] = [
    spawnWorker,
    checkWorkers,
    steerWorker,
    stopWorker,
    deliverResult,
    messageAgent,
    awaitAgent,
  ];
  if (maySummonDispatchers) tools.push(spawnDispatcher);
  return tools;
}





export function buildTurnReminderForSession(
  multitask: Multitask,
  sessionId: string,
): string {
  return assembleTurnReminder(multitask.listTodos(sessionId));
}
