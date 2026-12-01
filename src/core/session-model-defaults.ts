/**
 * Per-session summon-model defaults (ADR-0038).
 *
 * A human chatting with a dispatcher may pin, for THAT session, which route a
 * summon should use when the dispatcher does not name one:
 * - `dispatcher`: the route a summoned team leader starts on;
 * - `worker`: the route a spawned worker (and, for a team leader, the workers
 *   it later spawns) starts on.
 *
 * These are DEFAULTS, not caps: an explicit `model` / `worker_model` on the
 * spawn call still wins, and the model-choice allowlist still decides whether
 * an explicit route is accepted at all. The values are durable per session and
 * are copied to a child session when it is summoned, so a session's own
 * workers inherit the human's choice. `undefined` means "no override" (fall
 * back to config / effective host behavior).
 *
 * Fail-closed rules: a field that is unreadable (not an object, empty
 * provider/model) is dropped from THAT field only. A stored row that is not an
 * object at all is corrupt and rejected at open time by the domain schema.
 */

import type { ModelRoute } from "./types.js";

/** The two summon classes a session can pin a default route for. */
export type SummonModelClass = "dispatcher" | "worker";

export const SUMMON_MODEL_CLASSES: readonly SummonModelClass[] = Object.freeze([
  "dispatcher",
  "worker",
]);

/** One session's summon-model overrides; absent fields mean "no override". */
export interface SummonModelDefaults {
  readonly dispatcher?: ModelRoute;
  readonly worker?: ModelRoute;
}

/**
 * Patch shape for a menu write: `null` clears that class, an omitted field
 * leaves it untouched.
 */
export interface SummonModelDefaultsPatch {
  readonly dispatcher?: ModelRoute | null;
  readonly worker?: ModelRoute | null;
}

/** A `{provider, model}` pair with both fields non-empty after trimming. */
export function usableModelRoute(value: unknown): ModelRoute | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return undefined;
  }
  const raw = value as Record<string, unknown>;
  const provider = typeof raw.provider === "string" ? raw.provider.trim() : "";
  const model = typeof raw.model === "string" ? raw.model.trim() : "";
  if (provider === "" || model === "") return undefined;
  return Object.freeze({ provider, model });
}

/** Exact route equality on the two fields the spawn option carries. */
export function sameModelRoute(
  left: ModelRoute | undefined,
  right: ModelRoute | undefined,
): boolean {
  if (left === undefined || right === undefined) return left === right;
  return left.provider === right.provider && left.model === right.model;
}

/** Stable "provider/model" spelling (logs and notes only). */
export function modelRouteLabel(route: ModelRoute): string {
  return `${route.provider}/${route.model}`;
}

/**
 * Reduce an arbitrary stored/incoming value to the override shape.
 * Unreadable fields are dropped, never invented; a non-object answers `{}`.
 */
export function normalizeSummonModelDefaults(raw: unknown): SummonModelDefaults {
  const out: { dispatcher?: ModelRoute; worker?: ModelRoute } = {};
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return Object.freeze(out);
  }
  const record = raw as Record<string, unknown>;
  const dispatcher = usableModelRoute(record.dispatcher);
  const worker = usableModelRoute(record.worker);
  if (dispatcher !== undefined) out.dispatcher = dispatcher;
  if (worker !== undefined) out.worker = worker;
  return Object.freeze(out);
}

/**
 * Open-time row validation for the `session_model_defaults` table. Only a
 * non-object row is corrupt; malformed individual fields are dropped (the
 * same precedent as a dispatcher mark's `workerModel`), because the row is
 * only ever a set of optional defaults.
 */
export function parseSummonModelDefaultsRow(value: unknown): SummonModelDefaults {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("session model defaults must be an object");
  }
  return normalizeSummonModelDefaults(value);
}

/** Apply a patch: `null` clears, a route sets, an omitted field is untouched. */
export function mergeSummonModelDefaults(
  current: SummonModelDefaults,
  patch: SummonModelDefaultsPatch,
): SummonModelDefaults {
  const out: { dispatcher?: ModelRoute; worker?: ModelRoute } = {};
  const next = (cls: SummonModelClass): ModelRoute | undefined => {
    if (patch[cls] === null) return undefined;
    if (patch[cls] !== undefined) return usableModelRoute(patch[cls]);
    return current[cls];
  };
  const dispatcher = next("dispatcher");
  const worker = next("worker");
  if (dispatcher !== undefined) out.dispatcher = dispatcher;
  if (worker !== undefined) out.worker = worker;
  return Object.freeze(out);
}

/** True when the override carries no value at all (nothing to persist). */
export function isEmptySummonModelDefaults(defaults: SummonModelDefaults): boolean {
  return defaults.dispatcher === undefined && defaults.worker === undefined;
}

/**
 * The defaults a summoned CHILD session starts with: the parent's own
 * overrides, plus the dispatcher's per-spawn worker default when the parent
 * has none of its own. The human's session choice wins over the dispatcher's
 * `worker_model` argument, because it is the choice that is inherited by the
 * child's workers; the argument stays the fallback for sessions the human has
 * not touched.
 */
export function inheritSummonModelDefaults(
  parent: SummonModelDefaults,
  workerFromSpawn?: ModelRoute,
): SummonModelDefaults {
  const out: { dispatcher?: ModelRoute; worker?: ModelRoute } = {};
  const dispatcher = usableModelRoute(parent.dispatcher);
  const worker = usableModelRoute(parent.worker) ?? usableModelRoute(workerFromSpawn);
  if (dispatcher !== undefined) out.dispatcher = dispatcher;
  if (worker !== undefined) out.worker = worker;
  return Object.freeze(out);
}
