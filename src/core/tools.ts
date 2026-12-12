/**
 * Dispatcher tool surface: the four verbs stock DSH does not cover — user
 * delivery (`deliver_result`), peer-dispatcher messaging (`message_agent`),
 * the profile-wide model-choice switch (`model_choice`, whose four actions
 * live in `src/core/model-choice-action.ts`) and mitosis
 * (`spawn_dispatcher`, the one tool that does NOT go through `Multitask`,
 * because a dispatcher is a peer, not a work stream). Workers,
 * status, steering and stopping are the host's stock `subagent` /
 * `list_agents` / `send_message` / `interrupt_agent` tools, and a stock
 * completion notice — not a wait tool — starts the dispatcher's next turn.
 * The peer inbox, envelope, dedupe, cap, and `Multitask.sendPeer` machinery
 * stay, because `message_agent` rides them.
 * Handlers stay core-side; the adapter registers them on ctx.tools.
 * FakeDshHost stays green — handlers only call existing core methods and the
 * injected host seam.
 */

import type { Multitask } from "./multitask.js";
import { assembleTurnReminder } from "./policy/assembler.js";
import {
  DELIVER_RESULT_TOOL,
  HOST_STOP_TOOL,
  MESSAGE_AGENT_TOOL,
  MODEL_CHOICE_TOOL,
  PLUGIN_STOP_TOOL,
  SPAWN_DISPATCHER_TOOL,
  pluginStopToolDescription,
  toolDescriptionsFor,
  type DispatcherOrigin,
  type PolicyLanguage,
  type StopVerb,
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
  formatDeliverResultCancelled,
  formatDeliverResultCancelledSent,
  formatDeliverResultRecorded,
  formatDeliverResultUnknownTarget,
  formatMessageAgentRateLimited,
  formatMessageAgentRefusal,
  formatMessageAgentSteerNote,
  formatMessageAgentDormantSteerNote,
  formatMessageAgentSteerDroppedNote,
  formatPeerSendAck,
  formatSpawnDispatcherNote,
  formatSpawnDispatcherWarning,
  formatStopWorkerAmbiguous,
  formatStopWorkerSelf,
  formatStopWorkerUnknown,
  type DeliverResultToolResult,
  type MessageAgentToolResult,
  type SpawnDispatcherToolResult,
  type StopWorkerToolResult,
} from "./tool-results.js";
import type {
  DispatcherSpawnFallback,
  DispatcherSpawnOptions,
  DispatcherSpawnResult,
  ModelFallbackNotice,
  ModelOptionPurpose,
  ModelOptionResolution,
  ModelRoute,
} from "./types.js";
import { resolveWorkerAddress } from "./worker-address.js";
import {
  isSummonRouteNotAllowedError,
  summonRouteNotAllowedMessage,
} from "./summon-route-gate.js";

/** Exact refusal for an explicit spawn route while model choice is locked. */
export const SPAWN_MODEL_CHOICE_LOCKED_ERROR =
  `model choice is locked: omit model and worker_model so the summoned team leader and its workers inherit the live route. To unlock first, ${MODEL_CHOICE_UNLOCK_COMMANDS}.`;

/**
 * Distinct failure when the startup model-choice read itself does not settle.
 * This is a wiring/read failure, not evidence of a lock: reporting it as
 * "model choice is locked" would invent a state the gate never read.
 */
export const SPAWN_MODEL_CHOICE_READ_ERROR =
  "cannot read model-choice lock state; retry, or open the 'Choose models' menu in the chat";

/** Structural JSON-Schema-ish parameter node (host-agnostic). */
export interface ToolParameterNode {
  readonly type: string;
  readonly description?: string;
  readonly required?: boolean;
  readonly enum?: readonly string[];
  readonly items?: ToolParameterNode;
  readonly properties?: Readonly<Record<string, ToolParameterNode>>;
  readonly additionalProperties?: boolean;
}

/** One dispatcher tool: name, description, parameters, handler. */
export interface DispatcherToolDef {
  readonly name: string;
  readonly description: string;
  readonly parameters: ToolParameterNode;
  /**
   * `exec` is the host tool-exec context (structural). Only `spawn_dispatcher`
   * reads it — for `exec.signal`, forwarded into the host spawn so a stopped
   * turn cancels the summon. Every other handler ignores the second argument.
   *
   * The adapter (`toRegisterableTool`) forwards the host's second argument
   * (`tool.execute(exec.arguments, exec)`, `dsh-tools/lib/index.js:3406`),
   * so on live hosts `exec.signal` really is the turn's cancellation signal.
   */
  readonly execute: (
    args: Record<string, unknown>,
    exec?: unknown,
  ) => Promise<unknown>;
}

/**
 * Serialize a ToolParameterNode tree into a provider-valid JSON Schema
 * (ticket 45). Authoring keeps the ergonomic per-field `required` boolean;
 * at the serialization boundary it becomes the PARENT object's
 * `required: ["field", ...]` array. A boolean `required` inside a property
 * schema is invalid JSON Schema and the provider's strict function-schema
 * validator rejects the whole request ("false is not of type \"array\""),
 * so `required` never appears on a property node. Optional (or absent)
 * flags are equivalent to being absent from the array; an object with no
 * mandatory fields emits no `required` key at all.
 */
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

/** Optional user-facing send used by deliver_result (wake turns). */
export type DeliverToUserFn = (
  text: string,
  attachmentPaths?: readonly string[],
) => Promise<boolean>;

/** Optional live activity line for one worker (host jobs / step). */
export type RecentActivityFn = (workerId: string) => string | null;

/**
 * The shared model-choice action, as the agent tool calls it. Injectable so a
 * test can observe exactly what the handler forwards; production omits the
 * seam and uses `runModelChoiceAction`.
 */
export type ModelChoiceActionRunner = (
  action: ModelChoiceActionName,
  actor: ModelChoiceUpdatedBy,
  deps: ModelChoiceActionDeps,
  request?: ModelChoiceActionRequest,
) => Promise<ModelChoiceActionResult>;

export interface DispatcherToolDeps {
  readonly multitask: Multitask;
  /** Dispatcher parent session id. */
  readonly getSessionId: () => string | null;
  /**
   * User-facing send. When omitted, delivery is conversational (ADR-0009):
   * the dispatcher's own reply is the channel, so `deliver_result` marks the
   * todo delivered and returns `channel: "reply"` telling the model to state
   * the result in that reply. It never claims the user already saw it.
   */
  readonly deliverToUser?: DeliverToUserFn;
  /**
   * No dispatcher tool reads this since the roster moved to the stock
   * `list_agents`; kept because `src/plugin.ts` still forwards it through
   * `registerDispatcherTools`.
   */
  readonly recentActivity?: RecentActivityFn;
  /** Same wiring-compatibility status as {@link recentActivity}. */
  readonly lastActivityAtMs?: (workerId: string) => number | null;
  /**
   * Ticket 118 / ADR-0025 mitosis: the host's dispatcher-spawn seam. Only
   * `spawn_dispatcher` reads it; every other handler ignores it.
   *
   * Seam status: chunk 2 (this tool) defines the port; the LIVE wiring is
   * chunk 3's. The plugin must pass
   * `spawnDispatcher: (opts) => host.spawnDispatcher(opts)` into
   * `registerDispatcherTools` (the adapter forwards it). Absent → the tool
   * THROWS, loudly: a registered spawn_dispatcher with no seam would
   * otherwise report a host refusal that never happened. Visibility stays
   * the fence (ADR-0019) — this is not a refusal class.
   */
  readonly spawnDispatcher?: (
    opts: DispatcherSpawnOptions,
  ) => Promise<DispatcherSpawnResult>;
  /**
   * Ticket 285: validate one non-empty model option against the live model
   * catalog. The tool layer trims the value and treats an empty string as
   * omitted; this seam resolves the rest. A `fallback` result means the
   * spawn still runs on the inherited route and the calling model gets a
   * note — never a refusal. A missing resolver for a non-empty value is a
   * wiring bug and the handler throws before any ledger work. A resolver
   * that rejects or returns `absent` for a non-empty value is a
   * catalog-error fallback, not a silent drop.
   */
  readonly resolveModel?: (
    raw: string,
    purpose: ModelOptionPurpose,
  ) => Promise<ModelOptionResolution>;
  /**
   * The profile-wide model-choice seams, shared with the human "Choose
   * models" menu's unlock write. Both dispatcher classes get the `model_choice`
   * tool, so an absent seam is a WIRING bug: the handler throws (like
   * `spawn_dispatcher`) rather than reporting a lock state it cannot read.
   */
  readonly modelChoice?: ModelChoiceActionDeps;
  /**
   * Injectable model-choice action runner (tests/wrappers). Production omits
   * it; the handler then calls the shared `runModelChoiceAction`.
   */
  readonly runModelChoice?: ModelChoiceActionRunner;
  /**
   * Resolve after the startup model-choice read settles. The spawn gate awaits
   * this before judging an explicit model/worker_model, so a cold process never
   * consults the fail-closed initial mirror.
   */
  readonly modelChoiceReady?: () => Promise<void>;
  /**
   * Ticket 116: injectable clock for the message_agent rate budget (tests).
   * Default `Date.now`. The other tools' timestamps are unaffected.
   */
  readonly now?: () => number;
  /**
   * Model-facing language of the tool descriptions (ticket 153). Omitted
   * means EN — the byte-stable text every pre-153 caller produced.
   */
  readonly language?: PolicyLanguage;
  /**
   * Which dispatcher CLASS this surface serves (owner ruling 2026-11-03,
   * ticket 176). Omitted means `user`.
   *
   * `spawned` — a dispatcher another dispatcher summoned — must NOT be able
   * to summon further dispatchers, so `spawn_dispatcher` is not registered at
   * all for that class. Visibility is the fence (ADR-0019): the team leader
   * gets host `UNKNOWN_TOOL`, not a refusal copy. The host refuses the same
   * call as a backstop (`CordisDshHost.spawnDispatcher`).
   */
  readonly origin?: DispatcherOrigin;
  /**
   * ADR-0041: which stop verb this host really offers, resolved once at
   * activation by `resolveStopVerb` from the dispatcher's own scoped surface.
   *
   * Omitted means the stock {@link HOST_STOP_TOOL} — the byte-stable default
   * every pre-ADR-0041 caller produced, and the only name a host with
   * `interrupt: true` carries. When it is {@link PLUGIN_STOP_TOOL} the
   * dispatcher surface ALSO registers that verb (worker scope only).
   */
  readonly stopVerb?: StopVerb;
}

/**
 * Read the turn's abort signal out of the host's tool-exec context,
 * structurally (no host types, same idiom as `resolveExecSessionId` in the
 * adapter). Returns `undefined` when the exec carries no usable signal — the
 * host spawn then simply has no cancellation signal.
 */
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

/**
 * Ticket 285: optional model choices on `spawn_dispatcher`. The value is
 * validated by the wired resolver against the live catalog; a rejected value
 * falls back with a note and never refuses the spawn. Omission means the
 * human's per-chat route for that class wins, and only with no human choice
 * does the summon inherit the caller's route (round C finding 2). An explicit
 * route outside the human's allowed set is REFUSED before any child exists.
 * The per-field `required` stays false so the serialized parent-level
 * `required` array is unchanged.
 */
const SPAWN_DISPATCHER_MODEL_PARAM: ToolParameterNode = {
  type: "string",
  required: false,
  description:
    "Optional model for the summoned team leader. Use provider/model-id. A " +
    "bare model id is accepted when it is unique, or when it is shared but " +
    "owned by your provider; otherwise it is ambiguous and falls back. Omit " +
    "to use the route the human has chosen for this chat for that class (the " +
    "human's choice wins over your current route); with no human choice the " +
    "leader inherits your current route. A route this chat's model menu does " +
    "not allow is refused.",
};

const SPAWN_DISPATCHER_WORKER_MODEL_PARAM: ToolParameterNode = {
  type: "string",
  required: false,
  description:
    "Optional default model for every worker this team leader later spawns. " +
    "Use provider/model-id. Omit to use the route the human has chosen for " +
    "this chat for that class (the human's choice wins over your current " +
    "route); with no human choice the workers inherit the team leader's own " +
    "route. A route this chat's model menu does not allow is refused. An " +
    "explicit model on a worker spawn still wins for that worker.",
};

/**
 * Ticket 70 §2: inline ceiling on one peer message's text (U-F — refuse
 * inline, never spill; the reference clamps peer text to 8000 chars,
 * `docs/research/reference-behavior-notes.md:156`). Adapted bound, same
 * number: an over-max text refuses the send before it is accepted.
 */
export const SEND_PEER_TEXT_MAX_CHARS = 8000;

/**
 * Ticket 70 §3: the fenced, default-minted conversation slot. The tool
 * never takes one from the model — threading is U-B-excluded — so every
 * tool-borne peer message carries this constant opaquely.
 */
export const PEER_DIRECT_CONVERSATION_ID = "direct";

/**
 * Ticket 116: the shared agent-message budget — 8 accepted messages per
 * SENDER session per rolling 60 s, counted on accept; refusals do not count.
 * `message_agent` draws on it via {@link createAgentMessageBudget}, keyed by
 * the sending dispatcher's own session id. The inbox cap (64 undelivered) is
 * the second, independent bound.
 */
export const MESSAGE_AGENT_RATE_LIMIT = 8;
export const MESSAGE_AGENT_RATE_WINDOW_MS = 60_000;

/**
 * The one agent-message rate-budget mechanism (ticket 116).
 * Counting happens ONLY on accept: a caller checks {@link hasCapacity}
 * before sending and calls {@link record} only after the send was accepted —
 * a refusal therefore never consumes budget. Keys are sender identities
 * (the dispatcher session id); each key holds its own rolling window of
 * accepted-at timestamps.
 */
export interface AgentMessageBudget {
  /** Whether one more accept fits `senderId`'s rolling window at `atMs`. */
  hasCapacity(senderId: string, atMs: number): boolean;
  /** Count one ACCEPTED message at `atMs`. Never call for a refusal. */
  record(senderId: string, atMs: number): void;
}

/** Build the shared agent-message rate budget (8 per rolling 60 s). */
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

/**
 * Ticket 179, narrowed by the stock-subagent refactor: the ONLY host verb a
 * dispatcher surface withholds is `subagent_fork`.
 *
 * Fork is the one stock spawn a dispatcher must not use: a forked child
 * inherits its parent's context, and workers are required to start blank
 * (ADR-0003). Plain `subagent` is now the supported way to start a worker, and
 * `list_agents` / `send_message` / `interrupt_agent` / `list_subagent_models`
 * stay visible.
 */
export const DISPATCHER_WITHHELD_HOST_TOOLS: readonly string[] = [
  "subagent_fork",
];

/**
 * The worker barrier's candidate list: every host spawn verb a WORKER may
 * never reach. Separate from {@link DISPATCHER_WITHHELD_HOST_TOOLS} — the
 * worker barrier keeps denying `subagent` and `list_subagent_models` while
 * the dispatcher surface now allows them.
 */
export const HOST_SPAWN_TOOL_CANDIDATES: readonly string[] = [
  "subagent",
  "subagent_fork",
  "list_subagent_models",
];

/**
 * The scoped tool listing both host eras expose, structurally.
 *
 * 0.2.3 replaced the executor with a root registry: `getAll(scope)` answers
 * the selected root's entries and `schemas()` is gone. The pre-0.2.3 shape is
 * kept as a fallback for stub contexts and older hosts.
 */
export interface ScopedToolListingSurface {
  /** 0.2.3+ root registry: the entries this scope selects. */
  getAll?(scope?: unknown): ReadonlyArray<{ readonly name: string }>;
  /** Pre-0.2.3 registries; removed in 0.2.3. */
  schemas?(scope?: unknown): ReadonlyArray<{ readonly name: string }>;
}

/**
 * Read one scope's tool listing on whichever API the host exposes.
 *
 * Returns `undefined` when the surface has neither reader, so callers can
 * keep "unreadable" distinct from "nothing there" (an empty array).
 */
export function readScopedToolList(
  tools: ScopedToolListingSurface,
  scope?: unknown,
): ReadonlyArray<{ readonly name: string }> | undefined {
  if (typeof tools.getAll === "function") return tools.getAll(scope);
  if (typeof tools.schemas === "function") return tools.schemas(scope);
  return undefined;
}

/**
 * The one method this module needs from a dispatcher's scoped tool surface
 * (the host's `agent.ctx.tools`). Structural.
 */
export interface DispatcherScopedToolSurface extends ScopedToolListingSurface {
  /**
   * Resolve ONE name through this scope's restriction. Absent on stub
   * contexts; the listing reader above is the fallback.
   */
  get?(name: string, scope?: unknown): unknown;
  /**
   * Restrict inherited tools for this scope; returns the disposer that lifts
   * the restriction. Absent on stub contexts.
   */
  restrict?(filter: {
    readonly allow?: readonly string[];
    readonly deny?: readonly string[];
  }): () => void;
}

/**
 * Does ONE scope's live surface offer `name`? (ADR-0041)
 *
 * `tools.get(name, scope)` is the cheapest correct probe and the only one
 * that answers the same question the model's own prompt sees: it resolves
 * THROUGH a scope restriction (see {@link withholdHostSpawnTools}), so a
 * verb that is registered globally but restricted away for this agent reads
 * as absent. Stub surfaces without `get` fall back to the listing read.
 *
 * Fail-safe is `false`: an unreadable surface means "do not assume it is
 * there", so {@link resolveStopVerb} can tell "probed and absent" from
 * "could not probe".
 */
export function hostOffersTool(
  surface: DispatcherScopedToolSurface,
  scope: unknown,
  name: string,
): boolean {
  try {
    if (typeof surface.get === "function") {
      return surface.get(name, scope) !== undefined;
    }
    const listed = readScopedToolList(surface, scope);
    if (listed === undefined) return false;
    return listed.some((entry) => entry.name === name);
  } catch {
    return false;
  }
}

/**
 * Which stop verb this dispatcher's host really offers (ADR-0041).
 *
 * Probed ONCE per activation from the dispatcher's own scoped surface, then
 * stored: the policy bytes, the registered surface and the copy all read the
 * same answer, so the model is never told about a verb it cannot call.
 *
 * A surface that cannot be read at all — no tool ctx, no `get`, no listing —
 * answers the STOCK name, not the fallback: an unreadable surface cannot
 * prove absence, and the stock name is DSH's own default. Absence is only
 * ever concluded from a surface that actually answered. Every live DSH
 * exposes one of the readers, so the shipped profile (which withholds the
 * verb) is always detected; a stub that answers nothing keeps the byte-stable
 * pre-ADR-0041 text.
 */
export function resolveStopVerb(
  surface: DispatcherScopedToolSurface | undefined,
  scope: unknown,
): StopVerb {
  if (surface === undefined) return HOST_STOP_TOOL;
  const readable =
    typeof surface.get === "function" ||
    typeof surface.getAll === "function" ||
    typeof surface.schemas === "function";
  if (!readable) return HOST_STOP_TOOL;
  return hostOffersTool(surface, scope, HOST_STOP_TOOL)
    ? HOST_STOP_TOOL
    : PLUGIN_STOP_TOOL;
}

/**
 * The dispatcher withhold list: candidates that are ACTUALLY on this surface.
 *
 * Same rule as the worker barrier (`src/worker/tool-barrier.ts:1-7`): the host
 * throws on a restriction naming a tool it does not know, so never hand it a
 * hard-coded list. A preset-free session (`minimal`) carries none of these and
 * the answer is empty.
 */
export function withheldHostSpawnTools(
  knownToolNames: ReadonlySet<string>,
): string[] {
  return DISPATCHER_WITHHELD_HOST_TOOLS.filter((name) =>
    knownToolNames.has(name),
  );
}

/**
 * Ticket 179: take the host's raw FORK verb off ONE dispatcher's surface.
 *
 * Why a restriction and not "build fewer definitions" (ticket 176's mechanism
 * for `spawn_dispatcher`): these verbs are registered by a preset ANCESTOR
 * layer, not by us, so not registering them is not an option. `restrict`
 * filters what a scope inherits and never what it registers itself
 * (`dsh-tools/lib/index.js:3040-3072`), which is exactly the split needed —
 * the preset's fork verb disappears, our three tools and stock `subagent`
 * stay.
 *
 * Two host behaviours follow for free, which is why no copy moves:
 * `tools.get(name, scope)` resolves through the restriction, so
 * `dsh-tool-subagent`'s own prompt section and depth reminder hide themselves
 * (`if (visible[0] !== toolName) return ""`), and the model is never told
 * about a verb it cannot call.
 *
 * Returns the exact disposer, or `null` when nothing was applied: no
 * `restrict` on the surface (stub hosts), no `schemas` answer, or an empty
 * intersection — the host rejects an empty filter outright.
 */
export function withholdHostSpawnTools(
  surface: DispatcherScopedToolSurface,
  scope?: unknown,
): (() => void) | null {
  if (typeof surface.restrict !== "function") return null;
  // 0.2.3: `restrict({ deny })` accepts names nothing offers yet, and a PTC
  // root lists only `run_code` — never its bindings — so an intersection
  // would miss the host verbs entirely. Withhold by NAME on a root registry;
  // the fork verb cannot come back until the restriction is lifted.
  if (typeof surface.getAll === "function" && typeof surface.schemas !== "function") {
    return surface.restrict({ deny: DISPATCHER_WITHHELD_HOST_TOOLS });
  }
  let known: ReadonlySet<string>;
  try {
    const listed = readScopedToolList(surface, scope);
    if (listed === undefined) return null;
    known = new Set(listed.map((schema) => schema.name));
  } catch {
    // A surface that cannot be read is not proof a verb is there; refuse to
    // guess a deny list, exactly like `globalToolNames`.
    return null;
  }
  const deny = withheldHostSpawnTools(known);
  if (deny.length === 0) return null;
  return surface.restrict({ deny });
}

/**
 * Ticket 59 / register B-1: release the stream a crash-time worker still
 * holds, dropping its durable marker with it.
 *
 * This is the non-tool half of the retired worker-stop command, and it must
 * stay callable: after a restart a worker that was live is not on the roster,
 * yet its stream key is still held, and `interrupt_agent` has no live child to
 * target. The plugin's restart sweep is the intended caller (next lane); it
 * passes its own dispatcher session id so one session can never release
 * another's stream. A structured outcome instead of model-facing copy keeps
 * this usable outside a tool call.
 *
 * `releaseUnknownStateHoldOutcome` drops the durable marker, so a released
 * hold cannot come back on the next activation. When the store refuses that
 * drop, the hold (and its key) stays in place and `kind:
 * "hold-release-failed"` says so. `kind: "not-held"` covers both "this id
 * never held a stream" and a concurrent release.
 */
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
  // `not-held`: the hold disappeared between the listing and the release.
  // Nothing was released by this call.
  return { kind: "not-held" };
}

/**
 * Create the dispatcher tool definitions bound to a Multitask core — the
 * three-tool shape stock DSH does not cover: `deliver_result`,
 * `message_agent` and `spawn_dispatcher`. Pure enough for unit tests: no
 * ctx, no host types.
 *
 * Ticket 176: `deps.origin` selects the CLASS. The user-started chief of staff
 * gets all three; a spawned team leader gets two and NO `spawn_dispatcher`
 * (owner ruling 2026-11-03 — a summoned dispatcher may not summon further
 * dispatchers). Omitted means `user`.
 */
export function createDispatcherTools(
  deps: DispatcherToolDeps,
): DispatcherToolDef[] {
  const { multitask, getSessionId } = deps;
  const nowMs = deps.now ?? (() => Date.now());
  /** Ticket 153: the selected description face; EN unless exactly "zh". */
  /** ADR-0041: the stop verb this host offers; the stock name unless probed. */
  const stopVerb: StopVerb = deps.stopVerb ?? HOST_STOP_TOOL;
  const descriptions = toolDescriptionsFor(deps.language ?? "en", stopVerb);
  /**
   * Ticket 176 (owner ruling 2026-11-03): a SPAWNED dispatcher — a team leader
   * another dispatcher summoned — may not summon further dispatchers. The
   * fence is the tool surface itself (ADR-0019), so the definition is never
   * built for that class and the model never sees the name. The host refuses
   * the same call as a backstop for any other route to `spawnDispatcher`.
   */
  const maySummonDispatchers = (deps.origin ?? "user") !== "spawned";
  /**
   * Ticket 116: this registration's draw on the shared agent-message
   * budget, keyed by the sender's own session id (the registration closure
   * IS the session). Both message_agent branches count here; refusals do
   * not.
   */
  const budget = createAgentMessageBudget();

  function requireSessionId(): string {
    const sessionId = getSessionId();
    if (sessionId === null) {
      throw new Error("no dispatcher session bound");
    }
    return sessionId;
  }

  /**
   * Ticket 285: normalize one optional model argument. Absent, empty, and
   * whitespace-only values all mean "not provided" (no resolver call, no
   * note). A non-empty value with no wired resolver is a WIRING bug, but it
   * is not a reason to refuse an otherwise valid spawn: the option is
   * reported as a `catalog-unavailable` fallback (the spawn continues on the
   * inherited route) instead of failing closed. The fallback note is the
   * warning; the model choice is never dropped silently.
   *
   * The seam is total in the other direction: a resolver that rejects, or
   * one that breaks its contract by answering `absent` for a non-empty
   * value, becomes a catalog-error fallback. The spawn proceeds and the
   * caller gets a model_fallbacks note — a model choice is never silently
   * dropped.
   */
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
    // A wired resolver answering absent (or any other unexpected arm) for a
    // non-empty value is a contract violation, not "not provided". Never drop
    // the choice silently.
    return {
      fallback: {
        option,
        requested: sanitizeModelOptionValue(trimmed),
        reason: "catalog-error",
      },
    };
  }

  // Workers, status, steering and stopping are the host's stock `subagent`,
  // `list_agents`, `send_message` and `interrupt_agent` tools. Nothing on this
  // surface creates a child, steers it, stops it, or waits for it.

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

      // Ledger fence (same silent shape as `message_agent`): a todo owned by
      // another dispatcher must read exactly like a typo, and must never be
      // marked delivered by this session. Checked before any send so a foreign
      // id cannot close another session's obligation.
      let todoTitle: string | undefined;
      let cancelledTodo = false;
      if (todoId !== undefined) {
        const entry = multitask.todos.get(todoId);
        if (entry === undefined || entry.sessionId !== sessionId) {
          // S3: cancellation prunes the row (dsh has no cancelled status), so
          // consult the core's tombstone before fencing. A cancelled todo is
          // not a typo and is not a send failure: nothing is open.
          const cancelled = multitask.cancelledTodoOf(todoId);
          if (cancelled === undefined || cancelled.sessionId !== sessionId) {
            return {
              ok: false,
              delivered: false,
              todo_completed: null,
              reason: "unknown-target",
              detail: formatDeliverResultUnknownTarget(todoId),
            };
          }
          cancelledTodo = true;
          todoTitle = cancelled.title;
        } else {
          todoTitle = entry.title;
          cancelledTodo = entry.status === "cancelled";
        }
      }

      // ADR-0009: delivery is conversational. The shipped plugin wires no
      // separate user-facing send, so the dispatcher's own reply IS the
      // channel: the obligation closes here (markDelivered, which also fires
      // the inbox `replied` hook), and the result tells the model to state it
      // in that reply. It never claims the user has already seen it.
      if (deps.deliverToUser === undefined) {
        let todoCompleted: string | null = null;
        if (todoId !== undefined && !cancelledTodo) {
          // Ticket 113: the delivered text rides to the core so an
          // inbox-origin item's reply writer can land it in the job dir
          // (reply.md) — the dispatcher's reply is the channel.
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
          detail:
            cancelledTodo && todoId !== undefined
              ? formatDeliverResultCancelled(todoId)
              : formatDeliverResultRecorded({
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
      if (todoId !== undefined && !cancelledTodo) {
        // Ticket 113: the delivered text rides to the core so an inbox-origin
        // item's reply writer can land it in the job dir (reply.md).
        const marked = multitask.markDelivered(todoId, text);
        todoCompleted = marked ? todoId : null;
        if (!marked) {
          detail = `todo ${todoId} could not be marked delivered`;
        }
      } else if (todoId !== undefined) {
        detail = formatDeliverResultCancelledSent(todoId);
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

  /**
   * The peer-dispatcher messaging verb. Its model-facing job is the peer lane
   * (`multitask.sendPeer`), whose own fences produce `self-target` /
   * `unknown-target` / `inbox-full`; `priority` may reclaim a non-user turn
   * and never interrupts a user turn.
   *
   * The worker-id branch is retained for compatibility: a worker id owned by
   * THIS session still rides the EXISTING steer path
   * (`multitask.steerWorker`: single-slot last-wins park, interrupt, wrapped
   * send at the next step boundary) — no second queue. Policy points the model
   * at the stock `send_message` for workers.
   *
   * A worker id owned by ANOTHER session refuses `unknown-target` — this
   * session cannot see that worker, and the refusal must not leak that it
   * exists. Sender identity is the registration closure's session id; there
   * is no `from` argument. Every accepted send draws on the shared
   * agent-message budget, checked BEFORE any accept and counted only after
   * one (refusals never consume budget).
   */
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
        // Ticket 116 reuses the peer lane's inline text cap (U-F): refuse
        // inline, name the bound, deliver nothing, queue nothing.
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

      /**
       * Ticket 142 (owner ruling 2026-10-22 — children half): an id with no
       * roster record that carries our own durable worker row is a DORMANT
       * worker of this session, not an unknown peer. It routes to the steer
       * branch (the same `steerWorker` call) so the wake path can resume it.
       * The session fence is the same rule the roster branch uses: another
       * session's worker must refuse `unknown-target` without leaking that it
       * exists.
       */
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

      // The budget gates acceptance: past the limit nothing may be parked or
      // appended, so this check precedes both sends. Identity fences above
      // run first so a wrong-target refusal never reads as a rate refusal.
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
        // Worker target: the existing steer path, unchanged — a dormant
        // worker is accepted there through the durable mark (ticket 142).
        const result = await multitask.steerWorker(target, text);
        if (!result.ok) {
          // steerWorker refuses not-running for terminal or never-started
          // workers. unknown-worker here can only be a concurrent removal —
          // not-running is the honest mapping either way, and nothing was
          // parked or interrupted.
          return {
            ok: false,
            reason: "not-running",
            detail: formatMessageAgentRefusal({
              reason: "not-running",
              target,
            }),
          };
        }
        if (result.dropped === true) {
          // S2: the steer was parked and then discarded by the terminal race.
          // The dispatcher must not believe its text reached the worker.
          return {
            ok: false,
            reason: "not-running",
            detail: formatMessageAgentSteerDroppedNote(
              workerRecord?.title ?? target,
            ),
          };
        }
        budget.record(senderSessionId, at);
        return {
          ok: true,
          target,
          delivered_as: "steer",
          message_id: messageId,
          ...(result.dormant === true ? { dormant: true as const } : {}),
          // Ticket 142: a dormant worker gets honest copy — its session is
          // being resumed and the text arrives as its next message, so the
          // "next step boundary" promise a live steer makes would be false.
          note:
            result.dormant === true
              ? formatMessageAgentDormantSteerNote(workerRecord?.title ?? target)
              : formatMessageAgentSteerNote(workerRecord?.title ?? target),
        };
      }

      // Dispatcher target: the existing peer inbox and wake lane.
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
        // Fresh-minted uuid: message-id-reuse cannot occur; if it somehow
        // did, the envelope itself is the problem — invalid-envelope.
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

  /**
   * The profile-wide model-choice switch. ONE shared implementation behind
   * the human "Choose models" menu's unlock write
   * (`src/core/model-choice-action.ts`): the tool differs only in its actor
   * (`"dispatcher"`) and its parameter shape.
   *
   * Registered for BOTH dispatcher classes. A summoned team leader must be
   * able to see the lock and relock it too; only the summon verb is withheld
   * from that class.
   */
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
      // The host validates the enum first, but a JS caller can still pass
      // anything; an unknown action is a refusal, never a default unlock.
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
        // Same rule as spawn_dispatcher's missing seam: a wiring bug, never a
        // fake lock state.
        throw new Error(
          "model_choice is registered but no model-choice seams are wired",
        );
      }
      const run = deps.runModelChoice ?? runModelChoiceAction;
      const routes = args.routes;
      if (action !== "unlock") {
        // Routes are only meaningful for unlock. Refuse a supplied list
        // (even an empty one) rather than silently ignoring it; ONLY omission
        // is silent.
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
        // Omitted means all mode; the action derives every route.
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
      // Pass the list through verbatim, empty array included: only OMISSION
      // means all mode. The action owns per-route validation and dedupe.
      return run(action, "dispatcher", seams, {
        routes: routes as readonly ModelRoute[],
      });
    },
  };

  /**
   * Ticket 118 / ADR-0025 mitosis: `spawn_dispatcher`.
   *
   * Visibility is the fence (ADR-0019): it is registered on the dispatcher
   * surface only, so workers never see it and no extra execute-time gate is
   * needed. The parent is the REGISTRATION CLOSURE's session id — there is no
   * parent argument on the wire.
   *
   * It is NOT routed through `Multitask.spawnWorker`: a dispatcher is not a
   * work stream. Nothing here touches the worker roster, the stream-key
   * reservation, the todo ledger, the steer queue, or the durability marker
   * store. The handler calls the host's `spawnDispatcher` seam and reports
   * the child session id.
   *
   * Refusals are limited to what is real (ADR-0025 forbids any cap of ours):
   * - `invalid-args` — an empty/whitespace-only title or prompt. Nothing was
   *   attempted and no host call happened.
   * - `host-refused` — the host's own spawn error, passed through verbatim in
   *   `detail`; nothing is reclassified, re-worded, or capped here. ADR-0032
   *   makes the summon a top-level `ctx.agents.create` session, so the
   *   subagent runtime's `ACTIVATION_LIMIT_REACHED` live-child pool and its
   *   `maxDepth` refusal cannot arise on this path. What the host can still
   *   refuse is its own state: no bound parent for the summoning session, and
   *   ticket 176's one-level rule (a dispatched team leader cannot summon).
   */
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
      // Input refusals are tool results, not throws: the model gets a clean
      // "nothing was attempted" answer for an empty title or prompt.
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
        // A missing seam is a WIRING bug, not a spawn refusal: reporting a
        // host refusal would claim an attempt that never happened. Chunk 3
        // wires this from `CordisDshHost.spawnDispatcher`.
        throw new Error(
          "spawn_dispatcher is registered but no dispatcher-spawn seam is wired",
        );
      }
      // Profile-wide model-choice gate: an explicit leader route or stored
      // worker default is delegated selection, so it is refused while locked.
      // Same accessor the stock bridge reads, and the same startup-readiness
      // wait, so a cold mirror cannot falsely refuse (or falsely allow).
      // PRESENCE, not string-ness: any supplied non-null value is an explicit
      // choice, so a malformed one is refused while locked instead of slipping
      // past the gate. Blank strings keep meaning "omitted".
      const explicitChoice = [args.model, args.worker_model].some(
        (value) =>
          value !== undefined &&
          value !== null &&
          !(typeof value === "string" && value.trim() === ""),
      );
      if (explicitChoice) {
        try {
          await deps.modelChoiceReady?.();
        } catch (error) {
          // The readiness read failed; the lock state was never observed.
          // Fail closed, but say exactly that instead of claiming a lock.
          throw new Error(SPAWN_MODEL_CHOICE_READ_ERROR, { cause: error });
        }
        // Same fail-closed rule as the bridge: an absent or throwing accessor
        // is locked, never silently unlocked.
        let unlocked = false;
        try {
          unlocked = deps.modelChoice?.accessor.isUnlocked() === true;
        } catch {
          unlocked = false;
        }
        if (!unlocked) throw new Error(SPAWN_MODEL_CHOICE_LOCKED_ERROR);
      }
      // Ticket 285: both optional model values are resolved before the
      // host call. A fallback is a note on a successful spawn, never a
      // refusal: the child starts on today's inherited route.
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
      /** Host-reported handoff failure for a child that WAS created. */
      let hostWarning: string | undefined;
      /** Finding 3: host notes for routes that could not be applied. */
      let hostFallbacks: readonly DispatcherSpawnFallback[] | undefined;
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
        hostWarning = result.warning;
        hostFallbacks = result.modelFallbacks;
      } catch (error) {
        // Finding 1: the host refused an explicit route OUTSIDE the human's
        // allowed set before creating anything. That is the caller's mistake,
        // not a host failure: name the route, list the allowed ones, and let
        // the model retry without it — never report a silent substitution.
        if (isSummonRouteNotAllowedError(error)) {
          return {
            ok: false,
            reason: "route-not-allowed",
            detail: summonRouteNotAllowedMessage(
              error.option,
              error.requested,
              error.allowed,
              deps.language ?? "en",
            ),
          };
        }
        // Honest surfacing: the host's own text, unchanged. No refusal class
        // is invented and no cap is applied; a host error means the child
        // was not started.
        return {
          ok: false,
          reason: "host-refused",
          detail: `the host refused the dispatcher spawn: ${
            error instanceof Error ? error.message : String(error)
          }`,
        };
      }

      // Item 4: the host returns the id even when the child's first turn was
      // never queued, because the session exists. That is not a refusal, but
      // it is not success either — the dispatcher is live and taskless — so
      // the failure travels as a warning sentence the leader reads in THIS
      // result, in the chat's copy language.
      const neverStarted =
        hostWarning !== undefined && hostWarning.trim() !== "";
      const warning = neverStarted
        ? formatSpawnDispatcherWarning(dispatcherId, deps.language ?? "en")
        : undefined;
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
          ...(hostFallbacks !== undefined ? { hostFallbacks } : {}),
          ...(neverStarted ? { createdButNeverStarted: true } : {}),
          ...(deps.language === undefined ? {} : { language: deps.language }),
        }),
        ...(warning === undefined ? {} : { warning }),
        ...(modelNotices.length > 0
          ? { model_fallbacks: modelNotices }
          : {}),
      };
    },
  };

  /**
   * ADR-0041: the dispatcher's own stop verb, registered ONLY on a host that
   * does not register {@link HOST_STOP_TOOL}.
   *
   * It exists because the shipped dsh-base profile mounts
   * `@deepseek-ai/dsh-tool-subagent-control` with `interrupt: false`, which
   * unregisters the stock verb while leaving the harness interrupt SERVICE
   * (`ctx.subagents.interrupt`) available. The service is reached exactly as
   * the stock verb reaches it — through the host's `interruptWorker` seam —
   * so this adds no new plumbing; what it adds is the plugin's own
   * bookkeeping, which the stock verb has no idea about: a stopped worker is
   * `aborted` at once, its parked steer is dropped, its ledger entry is
   * cancelled, and it can never wake or report again. The stock verb only
   * cancels the child's turn, so the worker would still settle and still
   * wake the dispatcher.
   *
   * Scope is the caller's own roster: `listWorkers(sessionId)` is keyed by
   * parent session, so a peer dispatcher id or another chat's worker can
   * never be reached. Both refusals deliberately read like a typo (the same
   * silent shape `deliver_result` uses for a foreign ledger id), and the
   * host re-checks ancestry underneath anyway.
   */
  const stopWorker: DispatcherToolDef = {
    name: PLUGIN_STOP_TOOL,
    description: pluginStopToolDescription(deps.language ?? "en"),
    parameters: {
      type: "object",
      additionalProperties: false,
      properties: {
        worker: {
          type: "string",
          required: true,
          description:
            "A worker this dispatcher started. Give its session id, or its name (the stock name list_agents and send_message use, e.g. agent-2), or its title when only one live worker has it. Its id is on the \"Worker:\" line of its notices and beside its name in list_agents.",
        },
      },
    },
    async execute(args): Promise<StopWorkerToolResult> {
      const sessionId = requireSessionId();
      const address = requireString(args, "worker").trim();
      if (address === sessionId) {
        return {
          ok: false,
          reason: "unknown-worker",
          detail: formatStopWorkerSelf(),
        };
      }
      // Identity fence: only a worker whose parent is THIS session. A peer
      // dispatcher, another chat's worker and a typo all take this branch,
      // and all read identically. ADR-0041: the address is resolved against
      // that same roster, so the name/title forms cannot reach past it.
      const resolution = resolveWorkerAddress(
        multitask.listWorkers(sessionId),
        address,
      );
      if (resolution.kind === "ambiguous") {
        return {
          ok: false,
          reason: "ambiguous-worker",
          detail: formatStopWorkerAmbiguous(address, resolution.labels),
        };
      }
      if (resolution.kind === "absent") {
        return {
          ok: false,
          reason: "unknown-worker",
          detail: formatStopWorkerUnknown(address),
        };
      }
      const workerId = resolution.workerId;
      // The core owns the stop (status, steer, ledger, wake identity); a
      // host interrupt failure cannot undo it and is logged there.
      const outcome = await multitask.abortWorker(workerId);
      if (!outcome.ok) {
        return {
          ok: false,
          reason: outcome.reason,
          detail: outcome.detail,
        };
      }
      return { ok: true, worker: workerId };
    },
  };

  // Ticket 176: the spawned class stops here. Both classes get the same kept
  // tools — including `model_choice` — and only the summon verb is withheld.
  const tools: DispatcherToolDef[] = [deliverResult, messageAgent, modelChoice];
  if (maySummonDispatchers) tools.push(spawnDispatcher);
  // ADR-0041: the conditional stop verb comes last on the surface.
  if (stopVerb === PLUGIN_STOP_TOOL) tools.push(stopWorker);
  return tools;
}

/**
 * Per-turn reminder text for this session's ledger.
 * Convenience for adapter middleware. Shares the process-wide per-session
 * delta store, so the first call in a session renders the full ledger and
 * later calls render the compact delta.
 */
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
    undefined,
    undefined,
    undefined,
    // Ticket 296: a correction whose bounded retries were exhausted must not
    // read as delivered just because the tool said it was accepted.
    multitask.undeliveredSteerCorrections(sessionId),
  );
}
