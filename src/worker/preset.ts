import { buildWorkerSystemPrompt } from "./prompt.js";
import {
  WORKER_DENIED_TOOL_CANDIDATES,
  buildWorkerToolFilter,
} from "./tool-barrier.js";
import type { WorkerAgentDef } from "./agent-def.js";
























export const WORKER_PERSONA_SECTION = "deployment:persona-prefix";


export const WORKER_PERSONA_SECTION_ORDER = "DEPLOYMENT_PERSONA_PREFIX";


export interface WorkerCompositionContext {
  systemPrompt?: {
    section(section: {
      readonly name: string;
      readonly order: number;
      readonly text: string;
      readonly interpolate?: boolean;
    }): () => void;
    getSectionOrder(name: string): number;
  };
  tools?: {
    




    getAll?(scope?: unknown): ReadonlyArray<{ readonly name: string }>;
    schemas?(scope?: unknown): ReadonlyArray<{ readonly name: string }>;
    restrict(filter: {
      readonly allow?: readonly string[];
      readonly deny?: readonly string[];
    }): () => void;
    




    register?(definition: unknown): () => void;
  };
}


function scopedToolList(
  tools: NonNullable<WorkerCompositionContext["tools"]>,
  scope?: unknown,
): ReadonlyArray<{ readonly name: string }> | undefined {
  if (typeof tools.getAll === "function") return tools.getAll(scope);
  if (typeof tools.schemas === "function") return tools.schemas(scope);
  return undefined;
}














export function globalToolNames(
  ctx: WorkerCompositionContext,
  scope?: unknown,
): ReadonlySet<string> {
  try {
    const listed = ctx.tools === undefined ? undefined : scopedToolList(ctx.tools, scope);
    return new Set((listed ?? []).map((schema) => schema.name));
  } catch {
    return new Set();
  }
}

type ScopedToolsRead =
  | { readonly ok: true; readonly names: ReadonlySet<string> }
  | { readonly ok: false; readonly reason: "unavailable" | "threw" | "empty" };






function readScopedToolNames(
  ctx: WorkerCompositionContext,
  scope: unknown,
): ScopedToolsRead {
  const tools = ctx.tools;
  if (tools === undefined) return { ok: false, reason: "unavailable" };
  let schemas: ReadonlyArray<{ readonly name: string }> | undefined;
  try {
    schemas = scopedToolList(tools, scope);
  } catch {
    return { ok: false, reason: "threw" };
  }
  if (schemas === undefined) return { ok: false, reason: "unavailable" };
  if (!Array.isArray(schemas) || schemas.length === 0) {
    return { ok: false, reason: "empty" };
  }
  const names = new Set<string>();
  for (const schema of schemas) {
    if (schema !== null && typeof schema === "object" && typeof schema.name === "string") {
      names.add(schema.name);
    }
  }
  return names.size > 0
    ? { ok: true, names }
    : { ok: false, reason: "empty" };
}


function unreadableSurfaceError(
  reason: "unavailable" | "threw" | "empty",
): Error {
  if (reason === "threw") {
    return new Error(
      "worker composition: the scoped tool listing failed; refusing to spawn a worker without the tool barrier",
    );
  }
  if (reason === "unavailable") {
    return new Error(
      "worker composition: the context exposes no scoped tools surface; refusing to spawn an unrestricted worker",
    );
  }
  return new Error(
    "worker composition: the scoped tool set is empty; refusing to spawn a worker whose barrier cannot be applied",
  );
}





















export function applyWorkerComposition(
  ctx: WorkerCompositionContext,
  def: WorkerAgentDef,
  scope?: unknown,
  workerTools?: readonly unknown[],
): number {
  let applied = 0;
  const prompt = ctx.systemPrompt;
  if (prompt !== undefined) {
    prompt.section({
      name: WORKER_PERSONA_SECTION,
      order: prompt.getSectionOrder(WORKER_PERSONA_SECTION_ORDER),
      text: def.persona,
      
      interpolate: false,
    });
    applied += 1;
  }
  const tools = ctx.tools;
  if (tools === undefined) {
    throw unreadableSurfaceError("unavailable");
  }
  
  
  
  
  const modernRegistry =
    typeof tools.getAll === "function" && typeof tools.schemas !== "function";
  if (modernRegistry) {
    if (typeof tools.restrict !== "function") {
      throw new Error(
        "worker composition: tools.restrict() is unavailable; refusing to spawn a worker without the tool barrier",
      );
    }
    tools.restrict({ deny: WORKER_DENIED_TOOL_CANDIDATES });
    applied += 1;
  } else {
    const read = readScopedToolNames(ctx, scope);
    if (!read.ok) {
      if (read.reason === "empty" && typeof tools.restrict !== "function") {
        
        
      } else {
        throw unreadableSurfaceError(read.reason);
      }
    } else {
      const deny = def.resolveToolFilter(read.names).deny;
      if (deny.length === 0) {
        throw new Error(
          "worker composition: no denied verb is present on the scoped tool surface; refusing to spawn without a tool barrier",
        );
      }
      if (typeof tools.restrict !== "function") {
        throw new Error(
          "worker composition: tools.restrict() is unavailable; refusing to spawn a worker without the tool barrier",
        );
      }
      tools.restrict({ deny });
      applied += 1;
    }
  }
  
  
  if (tools.register !== undefined) {
    for (const definition of workerTools ?? []) {
      tools.register(definition);
      applied += 1;
    }
  }
  return applied;
}
