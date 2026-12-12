/**
 * Same-name `list_agents` fence (defense-in-depth for the legacy
 * parented-dispatcher shape).
 *
 * Stock 0.2.3 registers `list_agents` GLOBALLY with NO parameters and the
 * result `{ running, limit, agents }`; each agent row is
 * `{ name, status, description? }`, where `name` is the host name/path from
 * the tree root (`lead` for the root). The host's layered registry lets a
 * scoped own-layer tool shadow that global registration, and the disposer
 * restores the stock definition. Nothing global is replaced.
 *
 * A new-style team leader is a TOP-LEVEL session (ADR-0032): `rootOf(caller)`
 * is the caller, so the stock listing is already only its own tree. The fence
 * is a pass-through for that shape. A legacy parented dispatcher is a live
 * subagent child of its summoner, so stock would list the summoner's whole
 * tree, including sibling dispatchers' children. For that shape only, the
 * fence keeps the caller's DIRECT children (the dispatcher's worker set) and
 * drops the root and every other branch. Rows keep the stock names (path from
 * the root) so `send_message({ agent })` still resolves.
 *
 * ADR-0041: each continuable row's `description` also carries the worker's
 * SESSION ID (`Docs · worker <id>`). Stock rows show only the name/path, and
 * a name was not enough to address a running worker before this — the id
 * appeared only on the settle notice, i.e. after the worker was already done.
 * `description` is the one string field the stock result schema allows, so the
 * id rides there rather than inventing a parallel listing.
 *
 * The wrapper registers only when the scoped surface shows stock
 * `list_agents` and the host provides `rootOf` and `listDescendants`. On a
 * stub or pre-0.2.3 host it returns null and the stock definition is
 * untouched. The helper is structural: it imports neither the host package
 * nor its tool runtime.
 *
 * `capacityOf` is display-only: when the host omits it, or it returns no
 * value, the fence keeps the stock wrapper and rows and reports the
 * documented unknown-capacity sentinel plus a warning naming the seam.
 * Failing `list_agents` over missing capacity would withhold the dispatcher's
 * own worker list for an optional display fact. The sentinel is carried in the
 * stock `running`/`limit` fields (the schema shape is unchanged apart from
 * `capacityKnown`) but the rendered line says "unknown": under a description
 * that treats a limited capacity as "do not spawn more", printing
 * `running=0, limit=0` as a FACT would stop a well-behaved leader from
 * delegating on a number the fence never learned.
 */

import { readScopedToolList, toToolParametersSchema } from "../core/tools.js";
import type { SubagentListEntryLike } from "./cordis-dsh-host.js";

/** The stock global tool's name; the shadow must match it exactly. */
export const LIST_AGENTS_TOOL_NAME = "list_agents";

/**
 * Stock description, verbatim (`dsh-tool-subagent-control/lib/index.js:33`).
 * A changed byte here would change the model-facing surface, so it is a
 * constant rather than prose written twice.
 */
export const LIST_AGENTS_DESCRIPTION =
  "List your entire subagent tree: the root agent and all reachable continuable descendants, including yourself. Shared capacity reports running/limit; do not spawn more agents when capacity is limited. Rows carry names, descriptions, and status. A descendant's name is its path from the root, such as reviewer/checker. You can message any other agent in the subagent tree. running means it is working; inactive means no turn is executing; it does not indicate task completion, success, or failure. corrupt, unsupported, or unavailable means this row's own descendants could not be read; the row itself is still a member you can message. While you remain active, you will be notified when a direct child finishes; there is no need to keep checking its status. Use send_message to continue the conversation.";

/** The stock root row's name and description (`ROOT_AGENT_NAME`). */
export const LIST_AGENTS_ROOT_NAME = "lead";
export const LIST_AGENTS_ROOT_DESCRIPTION = "root agent";

const LIST_AGENTS_STATUSES = [
  "running",
  "inactive",
  "corrupt",
  "unsupported",
  "unavailable",
] as const;

/** One stock status value: live turn activity or a branch diagnostic. */
export type ListAgentsStatus = (typeof LIST_AGENTS_STATUSES)[number];

/** One model-facing row, exactly as stock 0.2.3 serializes it. */
export interface ListAgentsProjectedEntry {
  readonly name: string;
  readonly status: ListAgentsStatus;
  readonly description?: string;
}

/**
 * The scoped surface this helper registers on. Structural `ToolsLike`: the
 * helper only reads one scope's listing (0.2.3 `getAll(scope)`, older
 * `schemas(scope)`) to prove the stock name is visible, and calls
 * `register(def)`.
 */
export interface ListAgentsFenceToolSurface {
  getAll?(scope?: unknown): ReadonlyArray<{ readonly name: string }>;
  schemas?(scope?: unknown): ReadonlyArray<{ readonly name: string }>;
  register(definition: unknown): () => void;
}

/** One live-agent view: only the turn status the stock statusOf reads. */
export interface ListAgentsFenceAgentStatus {
  readonly status?: string;
}

/** The host tree-root view (`ctx.subagents.rootOf`). */
export interface ListAgentsFenceRoot {
  readonly id: string;
}

/** The host tree capacity (`ctx.subagents.capacityOf`). */
export interface ListAgentsFenceCapacity {
  readonly running: number;
  readonly limit: number;
}

/**
 * Reported when `ctx.subagents.capacityOf` is absent, returns no value, or
 * fails. `0/0` is the raw sentinel the stock fields carry (rows still show the
 * known agents), but the rendered line says "unknown": the pool capacity is a
 * host-global fact the fence cannot derive from rows, and printing `0/0` as a
 * fact would read as "no capacity left". See the header comment.
 */
export const LIST_AGENTS_UNKNOWN_CAPACITY: ListAgentsFenceCapacity = {
  running: 0,
  limit: 0,
};

/**
 * The `list_agents` payload: stock's shape plus the flag that says whether
 * `running`/`limit` are host facts or the unknown sentinel. Kept in the payload
 * (not only in the renderer) so the renderer can tell the two apart after the
 * runtime snapshots the value to lossless JSON.
 */
export interface ListAgentsFenceResult extends ListAgentsFenceCapacity {
  /** False when `running`/`limit` are the unknown sentinel, not facts. */
  readonly capacityKnown: boolean;
  readonly agents: readonly ListAgentsProjectedEntry[];
}

/** Names the optional host seam in the degraded-capacity warning. */
const CAPACITY_SEAM = "ctx.subagents.capacityOf";

export interface ListAgentsFenceOptions {
  /** The activated dispatcher's own scoped tool surface. */
  readonly tools: ListAgentsFenceToolSurface;
  /** The agent whose scope is read by `tools.schemas(scope)`. */
  readonly scope: unknown;
  /** The dispatcher session id; the caller whose children are listed. */
  readonly sessionId: string;
  /** The exact live caller Agent, passed to `rootOf`/`capacityOf`. */
  readonly agent?: unknown;
  /** Live agent registry (`ctx.agents`). */
  readonly agents: {
    get(id: unknown): ListAgentsFenceAgentStatus | undefined;
  };
  /** Host seam `ctx.subagents.rootOf`, bound to its service. */
  readonly rootOf?: (caller: unknown) => ListAgentsFenceRoot | undefined;
  /** Host seam `ctx.subagents.capacityOf`, bound to its service. */
  readonly capacityOf?: (
    caller: unknown,
  ) => ListAgentsFenceCapacity | undefined;
  /** Best-effort warning sink for a degraded optional seam. */
  readonly logWarning?: (message: string, error?: unknown) => void;
  /** Host seam `ctx.subagents.listDescendants`, bound to its service. */
  readonly listDescendants?: (
    rootSessionId: string,
    signal?: AbortSignal,
  ) => Promise<readonly SubagentListEntryLike[]>;
}

/**
 * The stock output schema, already compiled to the raw supported JSON-Schema
 * subset. Source: `dsh-tool-subagent-control/src/list-agents.ts:60-80`
 * (author form uses per-property `required: true`; `defineTool` emits the
 * parent `required` arrays reproduced here).
 */
function stockOutputSchema(): Record<string, unknown> {
  return {
    type: "object",
    additionalProperties: false,
    properties: {
      running: { type: "integer" },
      limit: { type: "integer" },
      // Extension over stock: true when running/limit are host facts, false
      // when they are the unknown sentinel. `running`/`limit` stay in the
      // shape (and required) so a caller reading them sees no missing field.
      capacityKnown: { type: "boolean" },
      agents: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          properties: {
            name: { type: "string" },
            status: { type: "string", enum: [...LIST_AGENTS_STATUSES] },
            description: { type: "string" },
          },
          required: ["name", "status"],
        },
      },
    },
    required: ["running", "limit", "capacityKnown", "agents"],
  };
}

/** The stock no-parameter schema (`defineTool({ parameters: {} })`). */
function stockParameters(): unknown {
  return toToolParametersSchema({ type: "object", properties: {} });
}

/** The dispatched turn's cancellation signal, when the host supplied one. */
function execSignalOf(exec: unknown): AbortSignal | undefined {
  if (exec === null || typeof exec !== "object") return undefined;
  return (exec as { readonly signal?: AbortSignal }).signal;
}

/** The executing caller (stock reads `exec.agent`), when the host supplied one. */
function execAgentOf(exec: unknown): unknown {
  if (exec === null || typeof exec !== "object") return undefined;
  return (exec as { readonly agent?: unknown }).agent;
}

/** Stock `statusOf`: turn activity only, never whether the child is loaded. */
function statusOf(
  agents: ListAgentsFenceOptions["agents"],
  id: string,
): "running" | "inactive" {
  return agents.get(id)?.status === "running" ? "running" : "inactive";
}

/** Normalize a diagnostic reason to the stock status enum. */
function diagnosticStatus(reason: string | undefined): ListAgentsStatus {
  if (
    reason === "corrupt" ||
    reason === "unsupported" ||
    reason === "unavailable"
  ) {
    return reason;
  }
  return "unavailable";
}

/**
 * Stock `project`: diagnostic first (its name/status), then drop every
 * non-continuable entry, then the continuable child with its live status.
 * `description` is the creation label and is omitted when the host has none.
 */
function project(
  agents: ListAgentsFenceOptions["agents"],
  entry: SubagentListEntryLike,
): ListAgentsProjectedEntry | undefined {
  const name = entry.path ?? entry.id;
  if (entry.kind === "diagnostic") {
    return { name, status: diagnosticStatus(entry.reason) };
  }
  if (entry.mode !== "continuable") return undefined;
  return {
    name,
    status: statusOf(agents, entry.id),
    // ADR-0041: the row carries the SESSION ID too. Stock rows only show the
    // name/path, and a name is not an address the stop verb could resolve
    // before the worker settled — so the dispatcher could not stop a running
    // worker it had just spawned. `description` is the one string field the
    // stock schema allows, so the id rides there, in plain words.
    description:
      entry.label === undefined
        ? `worker ${entry.id}`
        : `${entry.label} · worker ${entry.id}`,
  };
}

/**
 * Install the same-name `list_agents` shadow on ONE dispatcher's scoped
 * surface.
 *
 * The gate is the whole safety property: a surface that cannot be read, does
 * not show stock `list_agents`, or lacks the agent/root/listing seams returns
 * `null` and nothing is registered. `capacityOf` is deliberately not a gate:
 * it is display-only, so when it is absent the wrapper still registers and
 * reports the unknown-capacity sentinel with a warning instead of disabling
 * the fence (and the dispatcher's worker list) over an optional fact.
 *
 * @returns the exact disposer (restores the stock definition), or `null`
 * when the surface does not qualify.
 */
export function registerListAgentsFence(
  options: ListAgentsFenceOptions,
): (() => void) | null {
  const { tools, agents, sessionId } = options;
  const agent = options.agent;
  const rootOf = options.rootOf;
  const capacityOf = options.capacityOf;
  const listDescendants = options.listDescendants;

  // A surface you cannot read is not proof the stock tool is visible.
  let stockVisible = false;
  try {
    const listed = readScopedToolList(tools, options.scope);
    stockVisible =
      listed !== undefined &&
      listed.some((schema) => schema.name === LIST_AGENTS_TOOL_NAME);
  } catch {
    return null;
  }
  if (!stockVisible) return null;
  // Without these seams the wrapper could not reproduce the 0.2.3 answer.
  if (agent === undefined) return null;
  if (typeof rootOf !== "function") return null;
  if (typeof listDescendants !== "function") return null;

  // Warn once per registration, not once per list: the missing seam cannot
  // start existing later, and a degraded display fact should not spam logs.
  let warnedCapacity = false;
  const warnUnknownCapacity = (reason: string, error?: unknown): void => {
    if (warnedCapacity) return;
    warnedCapacity = true;
    options.logWarning?.(
      `list_agents fence: ${CAPACITY_SEAM} ${reason}; reporting "Subagent capacity: unknown" instead of a running/limit pair`,
      error,
    );
  };
  if (typeof capacityOf !== "function") {
    warnUnknownCapacity("is unavailable on this host");
  }

  return tools.register({
    name: LIST_AGENTS_TOOL_NAME,
    description: LIST_AGENTS_DESCRIPTION,
    parameters: stockParameters(),
    isConcurrencySafe: () => true,
    output: {
      schema: stockOutputSchema(),
      render(_args: unknown, value: unknown): Array<{ type: string; text: string }> {
        const result = value as ListAgentsFenceResult;
        const lines = [
          // Item 5: an unknown capacity is rendered as unknown. `running=0,
          // limit=0` was a false fact under a description that says "do not
          // spawn more agents when capacity is limited".
          result.capacityKnown === false
            ? "Subagent capacity: unknown"
            : `Subagent capacity: running=${result.running}, limit=${result.limit}`,
          ...result.agents.map(
            (entry) =>
              `${entry.name} [${entry.status}]${
                entry.description === undefined
                  ? ""
                  : ` — ${entry.description}`
              }`,
          ),
        ];
        return [{ type: "text", text: lines.join("\n") }];
      },
    },
    async execute(_args: unknown, exec?: unknown): Promise<unknown> {
      const caller = execAgentOf(exec) ?? agent;
      const root = rootOf(caller);
      if (root === undefined) {
        throw new Error(
          "list_agents could not resolve the caller's subagent tree root",
        );
      }
      const entries = await listDescendants(root.id, execSignalOf(exec));
      // New-style top-level leader: rootOf(caller) === caller, so the stock
      // listing (root row plus every descendant) IS its own tree. Legacy
      // parented dispatcher: keep only the caller's direct children, so the
      // summoner root and sibling branches never leak.
      const callerIsRoot = root.id === sessionId;
      const visible =
        callerIsRoot
          ? entries
          : entries.filter((entry) => entry.parentId === sessionId);
      let capacity: ListAgentsFenceCapacity | undefined;
      if (typeof capacityOf === "function") {
        try {
          capacity = capacityOf(caller);
        } catch (error) {
          warnUnknownCapacity("failed", error);
        }
      }
      if (capacity === undefined) {
        // A seam that exists but answered nothing is also a missing value; the
        // registration-time branch already warned when the seam itself was
        // absent, and this call is a no-op in that case.
        warnUnknownCapacity("returned no value");
      }
      const capacityKnown = capacity !== undefined;
      const reported = capacity ?? LIST_AGENTS_UNKNOWN_CAPACITY;
      return {
        running: reported.running,
        limit: reported.limit,
        capacityKnown,
        agents: [
          ...(callerIsRoot
            ? [
                {
                  name: LIST_AGENTS_ROOT_NAME,
                  status: statusOf(agents, root.id),
                  description: LIST_AGENTS_ROOT_DESCRIPTION,
                },
              ]
            : []),
          ...visible
            .map((entry) => project(agents, entry))
            .filter(
              (entry): entry is ListAgentsProjectedEntry =>
                entry !== undefined,
            ),
        ],
      };
    },
  });
}
