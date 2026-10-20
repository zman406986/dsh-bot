import { buildWorkerSystemPrompt } from "./prompt.js";
import { buildWorkerToolFilter } from "./tool-barrier.js";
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
    schemas(scope?: unknown): ReadonlyArray<{ readonly name: string }>;
    restrict(filter: {
      readonly allow?: readonly string[];
      readonly deny?: readonly string[];
    }): () => void;
    




    register?(definition: unknown): () => void;
  };
}










export function globalToolNames(
  ctx: WorkerCompositionContext,
  scope?: unknown,
): ReadonlySet<string> {
  try {
    return new Set((ctx.tools?.schemas(scope) ?? []).map((schema) => schema.name));
  } catch {
    return new Set();
  }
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
  if (tools !== undefined) {
    const known = globalToolNames(ctx, scope);
    const deny = def.resolveToolFilter(known).deny;
    
    if (deny.length > 0) {
      tools.restrict({ deny });
      applied += 1;
    }
    
    
    if (tools.register !== undefined) {
      for (const definition of workerTools ?? []) {
        tools.register(definition);
        applied += 1;
      }
    }
  }
  return applied;
}
