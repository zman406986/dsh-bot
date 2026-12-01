

























import { readScopedToolList, toToolParametersSchema } from "../core/tools.js";
import type { SubagentListEntryLike } from "./cordis-dsh-host.js";


export const LIST_AGENTS_TOOL_NAME = "list_agents";






export const LIST_AGENTS_DESCRIPTION =
  "List subagents you started, with their ids, labels, and status. running means it is working; inactive means it is not currently working. You will be notified when a subagent finishes; there is no need to keep checking its status. Use send_message to continue the conversation.";


export const LIST_AGENTS_SCOPE_DESCRIPTION =
  "children (default) lists direct children, which accept send_message in any status. descendants lists the whole tree below you with each entry's parent session id and depth; entries deeper than 1 accept only interrupt_agent.";


export const LIST_AGENTS_EMPTY_TEXT = "(no subagents)";


export type ListAgentsProjectedEntry =
  | {
      readonly kind: "child";
      readonly id: string;
      readonly label: string | undefined;
      readonly status: "running" | "inactive";
      readonly parent?: string;
      readonly depth?: number;
    }
  | {
      readonly kind: "diagnostic";
      readonly id: string;
      readonly reason: string | undefined;
      readonly parent?: string;
      readonly depth?: number;
    };







export interface ListAgentsFenceToolSurface {
  getAll?(scope?: unknown): ReadonlyArray<{ readonly name: string }>;
  schemas?(scope?: unknown): ReadonlyArray<{ readonly name: string }>;
  register(definition: unknown): () => void;
}


export interface ListAgentsFenceAgentStatus {
  readonly status?: string;
}

export interface ListAgentsFenceOptions {
  
  readonly tools: ListAgentsFenceToolSurface;
  
  readonly scope: unknown;
  
  readonly sessionId: string;
  
  readonly agents: {
    get(id: unknown): ListAgentsFenceAgentStatus | undefined;
  };
  
  readonly listChildren?: (
    parentSessionId: string,
    signal?: AbortSignal,
  ) => Promise<readonly SubagentListEntryLike[]>;
  
  readonly listDescendants?: (
    rootSessionId: string,
    signal?: AbortSignal,
  ) => Promise<readonly SubagentListEntryLike[]>;
}


function stockOutputSchema(): Record<string, unknown> {
  return {
    type: "array",
    items: {
      oneOf: [
        {
          type: "object",
          additionalProperties: false,
          properties: {
            kind: { type: "string", enum: ["child"] },
            id: { type: "string" },
            label: { type: "string" },
            status: { type: "string", enum: ["running", "inactive"] },
            parent: { type: "string" },
            depth: { type: "number" },
          },
          required: ["kind", "id", "label", "status"],
        },
        {
          type: "object",
          additionalProperties: false,
          properties: {
            kind: { type: "string", enum: ["diagnostic"] },
            id: { type: "string" },
            reason: {
              type: "string",
              enum: ["corrupt", "unsupported", "unavailable"],
            },
            parent: { type: "string" },
            depth: { type: "number" },
          },
          required: ["kind", "id", "reason"],
        },
      ],
    },
  };
}


function stockParameters(): unknown {
  return toToolParametersSchema({
    type: "object",
    properties: {
      scope: {
        type: "string",
        enum: ["children", "descendants"],
        description: LIST_AGENTS_SCOPE_DESCRIPTION,
      },
    },
  });
}


function renderScopeOf(args: unknown): "children" | "descendants" {
  if (args !== null && typeof args === "object") {
    if ((args as { readonly scope?: unknown }).scope === "descendants") {
      return "descendants";
    }
  }
  return "children";
}


function execSignalOf(exec: unknown): AbortSignal | undefined {
  if (exec === null || typeof exec !== "object") return undefined;
  return (exec as { readonly signal?: AbortSignal }).signal;
}













export function registerListAgentsFence(
  options: ListAgentsFenceOptions,
): (() => void) | null {
  const { tools, agents, sessionId } = options;
  const listChildren = options.listChildren;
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
  
  if (typeof listChildren !== "function") return null;
  if (typeof listDescendants !== "function") return null;

  
  const statusOf = (id: string): "running" | "inactive" =>
    agents.get(id)?.status === "running" ? "running" : "inactive";

  
  const positionOf = (
    entry: SubagentListEntryLike,
  ): { parent?: string; depth?: number } => ({
    ...(entry.parentId === undefined ? {} : { parent: entry.parentId }),
    ...(entry.depth === undefined ? {} : { depth: entry.depth }),
  });

  




  const project = (
    entry: SubagentListEntryLike,
    position?: SubagentListEntryLike,
  ): ListAgentsProjectedEntry | undefined => {
    const at = position === undefined ? {} : positionOf(position);
    if (entry.kind === "diagnostic") {
      return {
        kind: "diagnostic",
        id: entry.id,
        reason: entry.reason,
        ...at,
      };
    }
    if (entry.mode !== "continuable") return undefined;
    return {
      kind: "child",
      id: entry.id,
      label: entry.label,
      status: statusOf(entry.id),
      ...at,
    };
  };

  return tools.register({
    name: LIST_AGENTS_TOOL_NAME,
    description: LIST_AGENTS_DESCRIPTION,
    parameters: stockParameters(),
    output: {
      schema: stockOutputSchema(),
      render(args: unknown, value: unknown): Array<{ type: string; text: string }> {
        const scope = renderScopeOf(args);
        const entries: readonly ListAgentsProjectedEntry[] = Array.isArray(value)
          ? (value as readonly ListAgentsProjectedEntry[])
          : [];
        if (entries.length === 0) {
          return [{ type: "text", text: LIST_AGENTS_EMPTY_TEXT }];
        }
        const lines = entries.map((entry) => {
          const at =
            scope === "descendants"
              ? ` parent=${String(entry.parent)} depth=${String(entry.depth)}`
              : "";
          return entry.kind === "child"
            ? `${entry.id} [${entry.status}]${at} — ${entry.label}`
            : `${entry.id} [diagnostic: ${entry.reason}]${at}`;
        });
        return [{ type: "text", text: lines.join("\n") }];
      },
    },
    async execute(args: unknown, exec?: unknown): Promise<unknown> {
      const record =
        args !== null && typeof args === "object"
          ? (args as { readonly scope?: unknown })
          : {};
      const scope = record.scope ?? "children";
      if (scope !== "children" && scope !== "descendants") {
        throw new Error(
          `list_agents received unsupported scope ${JSON.stringify(scope)}; expected "children" or "descendants"`,
        );
      }
      const signal = execSignalOf(exec);
      if (scope === "children") {
        const entries = await listChildren(sessionId, signal);
        return entries
          .map((entry) => project(entry))
          .filter(
            (entry): entry is ListAgentsProjectedEntry => entry !== undefined,
          );
      }
      const entries = await listDescendants(sessionId, signal);
      return entries
        
        
        .filter(
          (entry) => entry.parentId === sessionId && entry.depth === 1,
        )
        .map((entry) => project(entry, entry))
        .filter(
          (entry): entry is ListAgentsProjectedEntry => entry !== undefined,
        );
    },
  });
}
