


































import { readScopedToolList, toToolParametersSchema } from "../core/tools.js";
import type { SubagentListEntryLike } from "./cordis-dsh-host.js";


export const LIST_AGENTS_TOOL_NAME = "list_agents";






export const LIST_AGENTS_DESCRIPTION =
  "List your entire subagent tree: the root agent and all reachable continuable descendants, including yourself. Shared capacity reports running/limit; do not spawn more agents when capacity is limited. Rows carry names, descriptions, and status. A descendant's name is its path from the root, such as reviewer/checker. You can message any other agent in the subagent tree. running means it is working; inactive means no turn is executing; it does not indicate task completion, success, or failure. corrupt, unsupported, or unavailable means this row's own descendants could not be read; the row itself is still a member you can message. While you remain active, you will be notified when a direct child finishes; there is no need to keep checking its status. Use send_message to continue the conversation.";


export const LIST_AGENTS_ROOT_NAME = "lead";
export const LIST_AGENTS_ROOT_DESCRIPTION = "root agent";

const LIST_AGENTS_STATUSES = [
  "running",
  "inactive",
  "corrupt",
  "unsupported",
  "unavailable",
] as const;


export type ListAgentsStatus = (typeof LIST_AGENTS_STATUSES)[number];


export interface ListAgentsProjectedEntry {
  readonly name: string;
  readonly status: ListAgentsStatus;
  readonly description?: string;
}







export interface ListAgentsFenceToolSurface {
  getAll?(scope?: unknown): ReadonlyArray<{ readonly name: string }>;
  schemas?(scope?: unknown): ReadonlyArray<{ readonly name: string }>;
  register(definition: unknown): () => void;
}


export interface ListAgentsFenceAgentStatus {
  readonly status?: string;
}


export interface ListAgentsFenceRoot {
  readonly id: string;
}


export interface ListAgentsFenceCapacity {
  readonly running: number;
  readonly limit: number;
}







export const LIST_AGENTS_UNKNOWN_CAPACITY: ListAgentsFenceCapacity = {
  running: 0,
  limit: 0,
};


const CAPACITY_SEAM = "ctx.subagents.capacityOf";

export interface ListAgentsFenceOptions {
  
  readonly tools: ListAgentsFenceToolSurface;
  
  readonly scope: unknown;
  
  readonly sessionId: string;
  
  readonly agent?: unknown;
  
  readonly agents: {
    get(id: unknown): ListAgentsFenceAgentStatus | undefined;
  };
  
  readonly rootOf?: (caller: unknown) => ListAgentsFenceRoot | undefined;
  
  readonly capacityOf?: (
    caller: unknown,
  ) => ListAgentsFenceCapacity | undefined;
  
  readonly logWarning?: (message: string, error?: unknown) => void;
  
  readonly listDescendants?: (
    rootSessionId: string,
    signal?: AbortSignal,
  ) => Promise<readonly SubagentListEntryLike[]>;
}







function stockOutputSchema(): Record<string, unknown> {
  return {
    type: "object",
    additionalProperties: false,
    properties: {
      running: { type: "integer" },
      limit: { type: "integer" },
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
    required: ["running", "limit", "agents"],
  };
}


function stockParameters(): unknown {
  return toToolParametersSchema({ type: "object", properties: {} });
}


function execSignalOf(exec: unknown): AbortSignal | undefined {
  if (exec === null || typeof exec !== "object") return undefined;
  return (exec as { readonly signal?: AbortSignal }).signal;
}


function execAgentOf(exec: unknown): unknown {
  if (exec === null || typeof exec !== "object") return undefined;
  return (exec as { readonly agent?: unknown }).agent;
}


function statusOf(
  agents: ListAgentsFenceOptions["agents"],
  id: string,
): "running" | "inactive" {
  return agents.get(id)?.status === "running" ? "running" : "inactive";
}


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
    ...(entry.label === undefined ? {} : { description: entry.label }),
  };
}















export function registerListAgentsFence(
  options: ListAgentsFenceOptions,
): (() => void) | null {
  const { tools, agents, sessionId } = options;
  const agent = options.agent;
  const rootOf = options.rootOf;
  const capacityOf = options.capacityOf;
  const listDescendants = options.listDescendants;

  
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
  
  if (agent === undefined) return null;
  if (typeof rootOf !== "function") return null;
  if (typeof listDescendants !== "function") return null;

  
  
  let warnedCapacity = false;
  const warnUnknownCapacity = (reason: string, error?: unknown): void => {
    if (warnedCapacity) return;
    warnedCapacity = true;
    const fallback = LIST_AGENTS_UNKNOWN_CAPACITY;
    options.logWarning?.(
      `list_agents fence: ${CAPACITY_SEAM} ${reason}; ` +
        `reporting unknown capacity (running=${fallback.running}, ` +
        `limit=${fallback.limit})`,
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
        const result = value as {
          readonly running: number;
          readonly limit: number;
          readonly agents: readonly ListAgentsProjectedEntry[];
        };
        const lines = [
          `Subagent capacity: running=${result.running}, limit=${result.limit}`,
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
        capacity = LIST_AGENTS_UNKNOWN_CAPACITY;
        
        
        
        warnUnknownCapacity("returned no value");
      }
      return {
        running: capacity.running,
        limit: capacity.limit,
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
