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
    restrict?(filter: {
      readonly allow?: readonly string[];
      readonly deny?: readonly string[];
    }): () => void;
    





    guard?(
      guard: (execution: unknown) => string | { readonly reason: string } | undefined,
    ): () => void;
    




    register?(definition: unknown): () => void;
  };
}


export type WorkerCompositionWarning = (message: string) => void;


function warnToConsole(message: string): void {
  try {
    console.warn(`[multitask-dispatcher] ${message}`);
  } catch {
    
  }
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
  cause?: unknown,
): Error {
  const options = cause === undefined ? undefined : { cause };
  if (reason === "threw") {
    return new Error(
      "worker composition: the scoped tool listing failed and the host exposes neither restrict() nor guard(); refusing to spawn a worker without a tool barrier",
      options,
    );
  }
  if (reason === "unavailable") {
    return new Error(
      "worker composition: the context exposes no scoped tools surface; refusing to spawn an unrestricted worker",
      options,
    );
  }
  return new Error(
    "worker composition: the scoped tool set is empty and the host exposes neither restrict() nor guard(); refusing to spawn a worker whose barrier cannot be applied",
    options,
  );
}
























export function applyWorkerComposition(
  ctx: WorkerCompositionContext,
  def: WorkerAgentDef,
  scope?: unknown,
  workerTools?: readonly unknown[],
  warn: WorkerCompositionWarning = warnToConsole,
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
  const denyAll = def.resolveToolFilter(
    new Set(WORKER_DENIED_TOOL_CANDIDATES),
  ).deny;

  




  const installGuard = (reason: string): boolean => {
    const guard = tools.guard;
    if (typeof guard !== "function") return false;
    const denied = new Set<string>(denyAll);
    guard((execution) => {
      const name =
        execution !== null && typeof execution === "object"
          ? (execution as { readonly name?: unknown }).name
          : undefined;
      return typeof name === "string" && denied.has(name)
        ? `the worker tool barrier denies "${name}"`
        : undefined;
    });
    applied += 1;
    warn(
      `worker composition: ${reason}; installed a scoped execution guard for ${denied.size} denied tool names`,
    );
    return true;
  };

  
  
  
  
  const modernRegistry =
    typeof tools.getAll === "function" && typeof tools.schemas !== "function";
  if (modernRegistry) {
    if (typeof tools.restrict === "function") {
      try {
        tools.restrict({ deny: denyAll });
        applied += 1;
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        if (!installGuard(`tools.restrict() failed (${detail})`)) {
          
          
          throw error;
        }
      }
    } else if (!installGuard("tools.restrict() is unavailable")) {
      throw new Error(
        "worker composition: tools.restrict() and tools.guard() are both unavailable; refusing to spawn a worker without a tool barrier",
      );
    }
  } else {
    const read = readScopedToolNames(ctx, scope);
    if (read.ok) {
      const deny = def.resolveToolFilter(read.names).deny;
      if (deny.length === 0) {
        
        
        
        warn(
          "worker composition: no denied verb is present on the scoped tool surface; continuing without a deny restriction",
        );
        installGuard("the scoped surface already excludes every denied verb");
      } else if (typeof tools.restrict === "function") {
        try {
          tools.restrict({ deny });
          applied += 1;
        } catch (error) {
          const detail = error instanceof Error ? error.message : String(error);
          if (!installGuard(`tools.restrict() failed (${detail})`)) {
            throw error;
          }
        }
      } else if (!installGuard("tools.restrict() is unavailable")) {
        throw new Error(
          "worker composition: tools.restrict() and tools.guard() are both unavailable; refusing to spawn a worker without a tool barrier",
        );
      }
    } else if (read.reason === "empty") {
      
      
      
      
      
      warn(
        "worker composition: the scoped tool set is empty at composition; no denied verb is reachable, continuing without a deny restriction",
      );
      installGuard("the scoped surface is empty at composition");
    } else if (typeof tools.restrict === "function") {
      
      
      
      try {
        tools.restrict({ deny: denyAll });
        applied += 1;
        warn(
          `worker composition: the scoped tool listing is ${read.reason === "threw" ? "unreadable (threw)" : "unavailable"}; applied the fixed deny list (${denyAll.length} names) without it`,
        );
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        if (!installGuard(`the scoped tool listing is ${read.reason === "threw" ? "unreadable (threw)" : "unavailable"} and tools.restrict() rejected the fixed list (${detail})`)) {
          throw unreadableSurfaceError(read.reason, error);
        }
      }
    } else if (!installGuard(`the scoped tool listing is ${read.reason === "threw" ? "unreadable (threw)" : "unavailable"}`)) {
      throw unreadableSurfaceError(read.reason);
    }
  }
  
  
  if (tools.register !== undefined) {
    for (const definition of workerTools ?? []) {
      tools.register(definition);
      applied += 1;
    }
  } else if ((workerTools?.length ?? 0) > 0) {
    warn(
      "worker composition: tools.register() is unavailable; the worker-local tools were not installed (optional part skipped)",
    );
  }
  return applied;
}
