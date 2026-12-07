
















import type { Multitask } from "./multitask.js";
import { assembleTurnReminder } from "./policy/assembler.js";
import {
  DELIVER_RESULT_TOOL,
  MESSAGE_AGENT_TOOL,
  MODEL_CHOICE_TOOL,
  SPAWN_DISPATCHER_TOOL,
  toolDescriptionsFor,
  type DispatcherOrigin,
  type PolicyLanguage,
} from "./policy/prompts.js";
import { sanitizeModelOptionValue } from "./model-option-value.js";
import {
  MODEL_CHOICE_ACTIONS,
  MODEL_CHOICE_UNLOCK_COMMANDS,
  modelChoiceUsageText,
  parseModelChoiceAction,
  runModelChoiceAction,
  type ModelChoiceActionDeps,
  type ModelChoiceActionName,
  type ModelChoiceActionRequest,
  type ModelChoiceActionResult,
} from "./model-choice-action.js";
import type { ModelChoiceUpdatedBy } from "./model-choice.js";
import {
  modelRouteGateActive,
  resolveModelRoute,
  type ModelRouteGateSettings,
  type ModelRouteRole,
  valueNotAllowedMessage,
} from "./model-route-gate.js";
import { parseRouteToken } from "./model-choice-routes.js";
import {
  formatDeliverResultRecorded,
  formatDeliverResultUnknownTarget,
  formatMessageAgentRateLimited,
  formatMessageAgentRefusal,
  formatMessageAgentSteerNote,
  formatMessageAgentDormantSteerNote,
  formatPeerSendAck,
  formatSpawnDispatcherNote,
  type DeliverResultToolResult,
  type MessageAgentToolResult,
  type SpawnDispatcherToolResult,
} from "./tool-results.js";
import type {
  DispatcherSpawnOptions,
  DispatcherSpawnResult,
  ModelFallbackNotice,
  ModelOptionPurpose,
  ModelOptionResolution,
  ModelRoute,
} from "./types.js";


export const SPAWN_MODEL_CHOICE_LOCKED_ERROR =
  `model choice is locked: omit model and worker_model so the summoned team leader and its workers inherit the live route. To unlock first, ${MODEL_CHOICE_UNLOCK_COMMANDS}.`;






export const SPAWN_MODEL_CHOICE_READ_ERROR =
  "cannot read model-choice lock state; retry, or run /model-choice status";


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






export type ModelChoiceActionRunner = (
  action: ModelChoiceActionName,
  actor: ModelChoiceUpdatedBy,
  deps: ModelChoiceActionDeps,
  request?: ModelChoiceActionRequest,
) => Promise<ModelChoiceActionResult>;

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
  





  readonly modelChoice?: ModelChoiceActionDeps;
  



  readonly runModelChoice?: ModelChoiceActionRunner;
  




  readonly modelChoiceReady?: () => Promise<void>;
  






  readonly modelRouteGate?: () => ModelRouteGateSettings | undefined;
  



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
    "own route. An explicit model on a worker spawn still wins for that worker.",
};







export const SEND_PEER_TEXT_MAX_CHARS = 8000;






export const PEER_DIRECT_CONVERSATION_ID = "direct";








export const MESSAGE_AGENT_RATE_LIMIT = 8;
export const MESSAGE_AGENT_RATE_WINDOW_MS = 60_000;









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











export const DISPATCHER_WITHHELD_HOST_TOOLS: readonly string[] = [
  "subagent_fork",
];







export const HOST_SPAWN_TOOL_CANDIDATES: readonly string[] = [
  "subagent",
  "subagent_fork",
  "list_subagent_models",
];








export interface ScopedToolListingSurface {
  
  getAll?(scope?: unknown): ReadonlyArray<{ readonly name: string }>;
  
  schemas?(scope?: unknown): ReadonlyArray<{ readonly name: string }>;
}







export function readScopedToolList(
  tools: ScopedToolListingSurface,
  scope?: unknown,
): ReadonlyArray<{ readonly name: string }> | undefined {
  if (typeof tools.getAll === "function") return tools.getAll(scope);
  if (typeof tools.schemas === "function") return tools.schemas(scope);
  return undefined;
}





export interface DispatcherScopedToolSurface extends ScopedToolListingSurface {
  



  restrict?(filter: {
    readonly allow?: readonly string[];
    readonly deny?: readonly string[];
  }): () => void;
}









export function withheldHostSpawnTools(
  knownToolNames: ReadonlySet<string>,
): string[] {
  return DISPATCHER_WITHHELD_HOST_TOOLS.filter((name) =>
    knownToolNames.has(name),
  );
}






















export function withholdHostSpawnTools(
  surface: DispatcherScopedToolSurface,
  scope?: unknown,
): (() => void) | null {
  if (typeof surface.restrict !== "function") return null;
  
  
  
  
  if (typeof surface.getAll === "function" && typeof surface.schemas !== "function") {
    return surface.restrict({ deny: DISPATCHER_WITHHELD_HOST_TOOLS });
  }
  let known: ReadonlySet<string>;
  try {
    const listed = readScopedToolList(surface, scope);
    if (listed === undefined) return null;
    known = new Set(listed.map((schema) => schema.name));
  } catch {
    
    
    return null;
  }
  const deny = withheldHostSpawnTools(known);
  if (deny.length === 0) return null;
  return surface.restrict({ deny });
}



















export type StaleWorkerHoldReleaseOutcome =
  | { readonly kind: "not-held" }
  | { readonly kind: "released"; readonly streamKey: string }
  | { readonly kind: "hold-release-failed"; readonly detail: string };

export async function releaseStaleWorkerHold(
  multitask: Pick<
    Multitask,
    "listUnknownStateHolds" | "releaseUnknownStateHoldOutcome"
  >,
  sessionId: string,
  workerId: string,
): Promise<StaleWorkerHoldReleaseOutcome> {
  const hold = multitask
    .listUnknownStateHolds(sessionId)
    .find((held) => held.workerId === workerId);
  if (hold === undefined) return { kind: "not-held" };
  const release = await multitask.releaseUnknownStateHoldOutcome(workerId);
  if (release.ok) return { kind: "released", streamKey: hold.streamKey };
  if (release.reason === "hold-release-failed") {
    return { kind: "hold-release-failed", detail: release.detail };
  }
  
  
  return { kind: "not-held" };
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
      return {
        fallback: {
          option,
          requested: sanitizeModelOptionValue(trimmed),
          reason: "catalog-unavailable",
        },
      };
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
            "Todo entry to mark completed once this result is recorded for the user.",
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
            "Another dispatcher's session id (from a message you received). For one of your own workers use send_message, addressed to its id.",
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
            "Ask for attention now. May interrupt only the peer's background work — never a turn their user is driving. Default false.",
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

  








  const modelChoice: DispatcherToolDef = {
    name: MODEL_CHOICE_TOOL,
    description: descriptions[MODEL_CHOICE_TOOL],
    parameters: {
      type: "object",
      additionalProperties: false,
      properties: {
        action: {
          type: "string",
          required: false,
          enum: MODEL_CHOICE_ACTIONS,
          description:
            'Optional action. "status" (default) reports the profile-wide ' +
            'lock, its durability rule and the exact next step. "list" shows ' +
            "every provider/model route on the active profile and marks the " +
            'inherited route. "unlock" derives every route, writes the DSH ' +
            "profile settings entry the host reads live at every delegation, waits for the " +
            'write, then unlocks. "lock" relocks; the switch is durable ' +
            "profile-wide state. An unknown action changes nothing.",
        },
        routes: {
          type: "array",
          required: false,
          description:
            'Optional explicit route selection, valid only with action "unlock". ' +
            "Each entry names one provider/model pair. Omit the field to unlock " +
            "every route on the profile; an empty array is an explicit empty " +
            "selection, which the action refuses. Routes on status/list/lock " +
            "are a usage error.",
          items: {
            type: "object",
            additionalProperties: false,
            properties: {
              provider: {
                type: "string",
                required: true,
                description: "Provider id for this route.",
              },
              model: {
                type: "string",
                required: true,
                description: "Model id for this route.",
              },
            },
          },
        },
      },
    },
    async execute(
      args: Record<string, unknown>,
    ): Promise<ModelChoiceActionResult> {
      
      
      const action = parseModelChoiceAction(args.action);
      if (action === null) {
        return {
          ok: false,
          action: "status",
          unlocked: deps.modelChoice?.accessor.isUnlocked() ?? false,
          text: modelChoiceUsageText(),
        };
      }
      const seams = deps.modelChoice;
      if (seams === undefined) {
        
        
        throw new Error(
          "model_choice is registered but no model-choice seams are wired",
        );
      }
      const run = deps.runModelChoice ?? runModelChoiceAction;
      const routes = args.routes;
      if (action !== "unlock") {
        
        
        
        if (routes !== undefined) {
          return {
            ok: false,
            action,
            unlocked: seams.accessor.isUnlocked(),
            text: modelChoiceUsageText(),
          };
        }
        return run(action, "dispatcher", seams);
      }
      if (routes === undefined) {
        
        return run(action, "dispatcher", seams);
      }
      if (!Array.isArray(routes)) {
        return {
          ok: false,
          action,
          unlocked: seams.accessor.isUnlocked(),
          text: modelChoiceUsageText(),
        };
      }
      
      
      return run(action, "dispatcher", seams, {
        routes: routes as readonly ModelRoute[],
      });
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
      
      
      
      
      
      
      
      const explicitChoice = [args.model, args.worker_model].some(
        (value) =>
          value !== undefined &&
          value !== null &&
          !(typeof value === "string" && value.trim() === ""),
      );
      
      
      
      
      
      const routeSettings = deps.modelRouteGate?.();
      const settingsOwnRoutes =
        routeSettings !== undefined && modelRouteGateActive(routeSettings);
      if (explicitChoice && settingsOwnRoutes) {
        const allowed = routeSettings.allowedRoutes;
        const named: ReadonlyArray<readonly [ModelRouteRole, unknown]> = [
          ["leader", args.model],
          ["worker", args.worker_model],
        ];
        for (const [role, value] of named) {
          if (
            value === undefined ||
            value === null ||
            (typeof value === "string" && value.trim() === "")
          ) {
            continue;
          }
          const token = typeof value === "string" ? value.trim() : String(value);
          const route = parseRouteToken(token);
          if (route instanceof Error) throw new Error(valueNotAllowedMessage(token, allowed));
          const decision = resolveModelRoute(routeSettings, role, route);
          if (decision.kind === "rejected") throw new Error(decision.message);
        }
      } else if (explicitChoice) {
        try {
          await deps.modelChoiceReady?.();
        } catch (error) {
          
          
          throw new Error(SPAWN_MODEL_CHOICE_READ_ERROR, { cause: error });
        }
        
        
        let unlocked = false;
        try {
          unlocked = deps.modelChoice?.accessor.isUnlocked() === true;
        } catch {
          unlocked = false;
        }
        if (!unlocked) throw new Error(SPAWN_MODEL_CHOICE_LOCKED_ERROR);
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

  
  
  const tools: DispatcherToolDef[] = [deliverResult, messageAgent, modelChoice];
  if (maySummonDispatchers) tools.push(spawnDispatcher);
  return tools;
}







export function buildTurnReminderForSession(
  multitask: Multitask,
  sessionId: string,
): string {
  return assembleTurnReminder(
    multitask.listTodos(sessionId),
    undefined,
    "en",
    "user",
    sessionId,
  );
}
