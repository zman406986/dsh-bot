import { buildWorkerSystemPrompt } from "./prompt.js";
import {
  WORKER_DENIED_TOOL_CANDIDATES,
  buildWorkerToolFilter,
} from "./tool-barrier.js";
import type { WorkerAgentDef } from "./agent-def.js";

/**
 * Route-independent worker composition.
 *
 * 0.2.1 removed per-spawn `persona` and `toolFilter`, and a named Agent Preset
 * would require a registry row that only one of our two boot routes loads.
 * Instead the composition is registered on the child's OWN scoped context
 * after the host created it (`agent/created`), which is where a preset's rows
 * would land anyway:
 *
 * - the contract registers as a scoped `deployment:persona-prefix` section,
 *   shadowing the deployment persona for that agent only and recomputed every
 *   turn, so compaction cannot drop it;
 * - the barrier restricts the scope's inherited global tools. On legacy hosts
 *   the deny list is the candidate set intersected with live global names,
 *   because `tools.restrict()` throws on a name it does not know. 0.2.3
 *   accepts unoffered names, and a PTC root hides its bindings from the
 *   registry listing, so that host receives the full candidate list instead.
 *
 * Both registrations are effects on the child's scope: the agent's disposal
 * lifts them, so nothing has to be tracked here.
 */

/** Section name the deployment persona uses; a scoped one shadows it. */
export const WORKER_PERSONA_SECTION = "deployment:persona-prefix";

/** Section-placement name to look up in the host's section-order table. */
export const WORKER_PERSONA_SECTION_ORDER = "DEPLOYMENT_PERSONA_PREFIX";

/** Scoped context surface the composition needs. */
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
    /**
     * 0.2.3 tool registries expose the scoped list through getAll();
     * earlier hosts exposed schemas(). The barrier reads whichever
     * scoped listing the host offers and fails closed if neither exists.
     */
    getAll?(scope?: unknown): ReadonlyArray<{ readonly name: string }>;
    schemas?(scope?: unknown): ReadonlyArray<{ readonly name: string }>;
    restrict?(filter: {
      readonly allow?: readonly string[];
      readonly deny?: readonly string[];
    }): () => void;
    /**
     * Execution-time denial seam (0.2.3 `tools.guard`). Used only as the
     * SAFE FALLBACK when `restrict()` is unavailable: the tool stays listed
     * but every invocation is refused, which keeps the worker's no-user /
     * no-spawn barrier enforceable without the registry listing.
     */
    guard?(
      guard: (execution: unknown) => string | { readonly reason: string } | undefined,
    ): () => void;
    /**
     * Scoped registration on THIS child's surface (ticket 122). The child's
     * own scope holds only its tools, so a worker-local tool registered here
     * never appears on the dispatcher's surface.
     */
    register?(definition: unknown): () => void;
  };
}

/** Where a degraded composition reports the exact barrier it used. */
export type WorkerCompositionWarning = (message: string) => void;

/** Production warning sink; tests pass their own collector. */
function warnToConsole(message: string): void {
  try {
    console.warn(`[multitask-dispatcher] ${message}`);
  } catch {
    // A broken console must not break the spawn path.
  }
}

/** One scope's tool listing on the API the host actually exposes. */
function scopedToolList(
  tools: NonNullable<WorkerCompositionContext["tools"]>,
  scope?: unknown,
): ReadonlyArray<{ readonly name: string }> | undefined {
  if (typeof tools.getAll === "function") return tools.getAll(scope);
  if (typeof tools.schemas === "function") return tools.schemas(scope);
  return undefined;
}

/**
 * Live tool names visible to one scope (empty when unavailable).
 *
 * The scope argument is load-bearing: an unscoped listing answers for the
 * CONTEXT-GLOBAL layer only, which on 0.2.1 is two bookkeeping tools,
 * while a preset's model-facing tools live on the agent plane. Passing the
 * child agent reads the surface it actually inherits. Restriction names are
 * validated against that same set, so an unscoped read would deny nothing.
 *
 * This helper deliberately degrades to an empty set: it is a read-only
 * convenience. The SPAWN path uses {@link readScopedToolNames}, which keeps
 * the failure mode distinguishable so an unreadable surface can degrade to
 * the fixed-list/guard fallback (or refuse only when no barrier seam exists).
 */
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

/**
 * Strict read of the scoped tool set. Unlike {@link globalToolNames}, an
 * absent surface, a throwing scoped listing, or an empty answer is reported
 * separately instead of silently becoming "nothing to deny"; the composition
 * decides whether the fixed-list or guard fallback can still enforce the
 * barrier.
 */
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

/** The failure text for an unreadable scoped surface with no safe barrier. */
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

/**
 * Register the worker contract and tool barrier on one child's scoped context.
 * `scope` must be the child agent itself, for the reason on `globalToolNames`.
 * Returns the number of registrations made.
 *
 * DEFENSIVE-CODING AUDIT (2026-12): the spawn is refused only when no seam can
 * enforce the barrier. In preference order:
 *
 * 1. `restrict({ deny })` with the fixed candidate list. 0.2.3 accepts
 *    unoffered names, so an unreadable or empty scoped listing is NOT a
 *    blocker: the registry can still deny every worker-forbidden verb.
 * 2. `guard(...)` on the same scope. This refuses each denied verb at
 *    execution time, so it is a full barrier even when `restrict()` is
 *    missing or the legacy listing cannot be read. The tool may stay listed;
 *    every call is denied.
 * 3. Refuse the spawn only when neither seam exists — there is then no safe
 *    way to keep a worker from messaging the user or spawning a child.
 *
 * A legacy registry validates deny names against its listing, so a full-list
 * `restrict()` that throws degrades to the guard; a readable listing still
 * gets the historical precise intersection. The warning sink reports the exact
 * fallback used.
 */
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
      // The contract is literal prose, not a `{{variable}}` template.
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

  /**
   * Install the execution-time half of the barrier. Returns false when the
   * host exposes no guard, so the caller can decide whether refusal is the
   * only safe outcome. The guard is monotonic and scoped to this child.
   */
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

  // 0.2.3 tool registries list only a PTC root's entry, never its bindings,
  // so the scoped listing cannot prove which denied verbs exist. That host
  // accepts unoffered names in restrict(), which is the barrier we need:
  // hand it every candidate instead of an intersection.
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
          // No fallback exists: preserve the registry's original error verbatim
          // (a wrapper here would replace the only diagnostic the host gave).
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
        // The trusted scoped read proves no worker-forbidden verb is visible.
        // There is nothing to restrict; a guard remains cheap defense in depth
        // against a verb that appears after this snapshot.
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
      // A successful scoped read that returns NO tools is not an unreadable
      // surface: there is no denied verb reachable on this child yet. The old
      // composition continued here; refusing would block every worker on a
      // host whose preset tools attach after composition. Report the state and
      // continue (the guard, when available, still covers later additions).
      warn(
        "worker composition: the scoped tool set is empty at composition; no denied verb is reachable, continuing without a deny restriction",
      );
      installGuard("the scoped surface is empty at composition");
    } else if (typeof tools.restrict === "function") {
      // Unreadable/empty listing: hand the fixed list to restrict(). On 0.2.3
      // this succeeds without the listing; on legacy it throws on the first
      // unknown name, which drops through to the execution guard.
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
  // Worker-local tools land on the child's scope only, so the dispatcher's
  // surface never lists them (ticket 122).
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
