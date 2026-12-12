/**
 * Per-session summon-model defaults (ADR-0038).
 *
 * A human chatting with a dispatcher may pin, for THAT session, which routes
 * a summon may use:
 * - `dispatcher`: the route set a summoned team leader may start on;
 * - `worker`: the route set a spawned worker (and, for a team leader, the
 *   workers it later spawns) may start on.
 *
 * Two fields per class, deliberately:
 * - `allowed` is the SET the human ticked in the model menu. It is the
 *   permission list — a summon from this session may name only a route in its
 *   class's set, and an EMPTY (or absent) set means "inherited only": this
 *   session has no opinion, so the live policy decides.
 * - `dispatcher` / `worker` keep their ADR-0038 meaning: the ONE default route
 *   a summon starts on when it names none. That single route is what a child
 *   session inherits, so the field stays the inheritance carrier; a menu write
 *   keeps it equal to the first allowed route.
 *
 * An explicit `model` / `worker_model` on the spawn call still has to clear
 * the model-choice allowlist AND (when the class has a non-empty set) be a
 * member of that set. The values are durable per session and are copied to a
 * child session when it is summoned, so a session's own workers inherit the
 * human's choice. `undefined` means "no override".
 *
 * Fail-closed rules: a field that is unreadable (not an object, empty
 * provider/model, a non-array set) is dropped from THAT field only. A stored
 * row that is not an object at all is corrupt and rejected at open time by the
 * domain schema.
 *
 * Step 3 (queued change notice) adds one more optional field to the SAME row:
 * `pendingNotice`, the net route change since the agent was last told. It is
 * deliberately not a second table — the row is already the one durable fact
 * about a session's routes, and a notice that could disagree with it would be
 * a second source of truth. The row is written and read as one value, so a
 * write that changes the sets and queues the notice is a single atomic put.
 */

import type { ModelRoute } from "./types.js";

/** The two summon classes a session can pin routes for. */
export type SummonModelClass = "dispatcher" | "worker";

export const SUMMON_MODEL_CLASSES: readonly SummonModelClass[] = Object.freeze([
  "dispatcher",
  "worker",
]);

/** The empty set, shared so "inherited only" allocates nothing. */
const EMPTY_ROUTES: readonly ModelRoute[] = Object.freeze([]);

/**
 * The routes one class allows, per the human's menu. An absent class and an
 * empty array are the SAME answer: inherited only.
 */
export type SummonModelAllowedRoutes = Readonly<
  Partial<Record<SummonModelClass, readonly ModelRoute[]>>
>;

/**
 * How a reader maps one row to one class's allowed set. The default is the
 * row's own `allowed`; the step-4 plugin passes the effective resolution
 * (per-session set, else the settings default) so the delta baseline matches
 * what the agent was actually told.
 */
export type AllowedRoutesResolver = (
  defaults: SummonModelDefaults,
  cls: SummonModelClass,
) => readonly ModelRoute[];

/**
 * The net route change since the agent was last told (step 3).
 *
 * - `unlocked`: routes that became allowed and the agent has not been told;
 * - `locked`: routes that stopped being allowed and the agent has not been
 *   told;
 * - `updatedAt`: when the delta last changed (bookkeeping only).
 *
 * The two sides are always disjoint: a route the human ticked and then
 * unticked before the next turn is NOT a change, so it appears on neither
 * side. An empty notice (both sides empty) is the same as no notice and is
 * normalized away, so "is anything queued" is one presence check.
 */
export interface SummonModelPendingNotice {
  readonly unlocked?: SummonModelAllowedRoutes;
  readonly locked?: SummonModelAllowedRoutes;
  readonly updatedAt?: number;
}

/** One session's summon-model overrides; absent fields mean "no override". */
export interface SummonModelDefaults {
  readonly dispatcher?: ModelRoute;
  readonly worker?: ModelRoute;
  /**
   * The per-session allowed route set per class (multi-select); absent = no
   * per-session opinion. Readers fall back to the plugin settings default and
   * only then treat the class as inherited (step 4).
   */
  readonly allowed?: SummonModelAllowedRoutes;
  /**
   * The net route change the agent has not been told yet (step 3). Absent on
   * every row nothing is queued for; it is cleared once a turn has carried it.
   */
  readonly pendingNotice?: SummonModelPendingNotice;
}

/**
 * Patch shape for a menu write: an ARRAY sets that class's allowed set (an
 * empty array, like `null`, clears it to "no per-session opinion", which
 * resolves to the settings default, then inherited); a single route is
 * accepted as a one-route set (the pre-multi-select wire shape); an omitted
 * field leaves the class untouched.
 */
export interface SummonModelDefaultsPatch {
  readonly dispatcher?: ModelRoute | null | readonly ModelRoute[];
  readonly worker?: ModelRoute | null | readonly ModelRoute[];
}

/**
 * A `{provider, model}` pair with both fields non-empty after trimming,
 * plus an optional stored reasoning level. The level is an attribute of the
 * route, never part of its identity (`sameModelRoute`); an empty value is the
 * same as absent and means "let the model resolve its own default".
 */
export function usableModelRoute(value: unknown): ModelRoute | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return undefined;
  }
  const raw = value as Record<string, unknown>;
  const provider = typeof raw.provider === "string" ? raw.provider.trim() : "";
  const model = typeof raw.model === "string" ? raw.model.trim() : "";
  if (provider === "" || model === "") return undefined;
  const rawEffort = raw.reasoningEffort;
  const reasoningEffort =
    typeof rawEffort === "string" ? rawEffort.trim() : "";
  return Object.freeze({
    provider,
    model,
    ...(reasoningEffort === "" ? {} : { reasoningEffort }),
  });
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

/** One comma-separated "provider/model" list (reminder and refusal copy). */
export function modelRouteListLabel(routes: readonly ModelRoute[]): string {
  return routes.map(modelRouteLabel).join(", ");
}

/**
 * Reduce an arbitrary stored/incoming route LIST to usable, de-duplicated
 * routes. Unreadable entries are dropped, never invented; a non-array is the
 * empty set.
 */
export function normalizeRouteList(raw: unknown): readonly ModelRoute[] {
  if (!Array.isArray(raw)) return EMPTY_ROUTES;
  const out: ModelRoute[] = [];
  for (const entry of raw) {
    const route = usableModelRoute(entry);
    if (route === undefined) continue;
    if (out.some((kept) => sameModelRoute(kept, route))) continue;
    out.push(route);
  }
  return out.length === 0 ? EMPTY_ROUTES : Object.freeze(out);
}

/** Reduce an arbitrary stored/incoming allowed-set record to its usable sets. */
export function normalizeAllowedRoutes(raw: unknown): SummonModelAllowedRoutes {
  const out: { dispatcher?: readonly ModelRoute[]; worker?: readonly ModelRoute[] } = {};
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return Object.freeze(out);
  }
  const record = raw as Record<string, unknown>;
  for (const cls of SUMMON_MODEL_CLASSES) {
    const routes = normalizeRouteList(record[cls]);
    if (routes.length > 0) out[cls] = routes;
  }
  return Object.freeze(out);
}

/**
 * Build the two sides of a notice, keeping only classes that still carry a
 * route and dropping a route that appears on BOTH sides (ticked then unticked
 * before delivery is not a change). `undefined` when nothing is left: that is
 * the same answer as "nothing queued", so callers never test for an empty
 * object.
 */
function buildPendingNotice(
  unlocked: SummonModelAllowedRoutes,
  locked: SummonModelAllowedRoutes,
  updatedAt: number | undefined,
): SummonModelPendingNotice | undefined {
  const only = (
    list: readonly ModelRoute[],
    other: readonly ModelRoute[],
  ): readonly ModelRoute[] =>
    list.filter((route) => !other.some((kept) => sameModelRoute(kept, route)));
  const netUnlocked: { dispatcher?: readonly ModelRoute[]; worker?: readonly ModelRoute[] } = {};
  const netLocked: { dispatcher?: readonly ModelRoute[]; worker?: readonly ModelRoute[] } = {};
  for (const cls of SUMMON_MODEL_CLASSES) {
    const added = only(unlocked[cls] ?? EMPTY_ROUTES, locked[cls] ?? EMPTY_ROUTES);
    const removed = only(locked[cls] ?? EMPTY_ROUTES, unlocked[cls] ?? EMPTY_ROUTES);
    if (added.length > 0) netUnlocked[cls] = Object.freeze([...added]);
    if (removed.length > 0) netLocked[cls] = Object.freeze([...removed]);
  }
  const hasUnlocked = Object.keys(netUnlocked).length > 0;
  const hasLocked = Object.keys(netLocked).length > 0;
  if (!hasUnlocked && !hasLocked) return undefined;
  const out: {
    unlocked?: SummonModelAllowedRoutes;
    locked?: SummonModelAllowedRoutes;
    updatedAt?: number;
  } = {};
  if (hasUnlocked) out.unlocked = Object.freeze(netUnlocked);
  if (hasLocked) out.locked = Object.freeze(netLocked);
  if (updatedAt !== undefined) out.updatedAt = updatedAt;
  return Object.freeze(out);
}

/**
 * Reduce an arbitrary stored/incoming value to a pending notice. Unreadable
 * routes are dropped, never invented; both sides are netted against each
 * other; a non-object and an empty delta both answer `undefined`.
 */
export function normalizeSummonPendingNotice(
  raw: unknown,
): SummonModelPendingNotice | undefined {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return undefined;
  }
  const record = raw as Record<string, unknown>;
  const updatedAt =
    typeof record.updatedAt === "number" && Number.isFinite(record.updatedAt)
      ? record.updatedAt
      : undefined;
  return buildPendingNotice(
    normalizeAllowedRoutes(record.unlocked),
    normalizeAllowedRoutes(record.locked),
    updatedAt,
  );
}

/** One side of the accumulated delta, per class; empty classes are omitted. */
function noticeSidesFrom(
  slots: ReadonlyMap<SummonModelClass, { unlocked: ModelRoute[]; locked: ModelRoute[] }>,
  side: "unlocked" | "locked",
): SummonModelAllowedRoutes {
  const out: { dispatcher?: readonly ModelRoute[]; worker?: readonly ModelRoute[] } = {};
  for (const cls of SUMMON_MODEL_CLASSES) {
    const routes = slots.get(cls)?.[side] ?? [];
    if (routes.length > 0) out[cls] = Object.freeze([...routes]);
  }
  return Object.freeze(out);
}

/**
 * The pending notice AFTER one menu write, given the row as it was stored
 * before the write and the row the write produced.
 *
 * Net change, never a click log: per class the write's own delta is
 * `new minus old` (unlocked) and `old minus new` (locked), merged into the
 * delta already queued. A route that a later write reverses cancels: adding
 * a route the notice still lists as locked removes it from the lock side, and
 * vice versa, so "ticked then unticked before the next turn" ends with no
 * notice at all.
 *
 * The `previous` row is the authority for "old": it is the state the last
 * delivery (or the activation policy) told the agent about, because a delivery
 * clears the notice and every write leaves the row equal to what was told.
 * `undefined` means nothing is queued (the same answer as an empty delta).
 *
 * Known edge, deliberate: the lists are the CHECKLIST diff, so emptying a
 * class's set reads as "locked" for the routes it used to list even though an
 * empty set means "no per-session opinion" at the spawn gate (which then uses
 * the settings default, or inherits). The same turn's allowed-route section
 * drops that class's line, so the agent sees the whitelist go away; the
 * alternative — enumerating "every route that is now allowed" — is not
 * knowable from the row.
 *
 * `allowedFor` is the step-4 resolution seam: the plugin passes the EFFECTIVE
 * per-class sets (per-session, else the settings default), so a write that
 * merely falls back to the settings default is not announced as a change. The
 * default keeps the pre-settings behaviour for old callers.
 */
export function pendingNoticeAfterWrite(
  previous: SummonModelDefaults,
  next: SummonModelDefaults,
  nowMs?: number,
  allowedFor: AllowedRoutesResolver = allowedRoutesFor,
): SummonModelPendingNotice | undefined {
  const prior = previous.pendingNotice;
  const slots = new Map<SummonModelClass, { unlocked: ModelRoute[]; locked: ModelRoute[] }>();
  for (const cls of SUMMON_MODEL_CLASSES) {
    slots.set(cls, {
      unlocked: [...(prior?.unlocked?.[cls] ?? EMPTY_ROUTES)],
      locked: [...(prior?.locked?.[cls] ?? EMPTY_ROUTES)],
    });
  }
  for (const cls of SUMMON_MODEL_CLASSES) {
    const slot = slots.get(cls);
    if (slot === undefined) continue;
    const oldSet = allowedFor(previous, cls);
    const newSet = allowedFor(next, cls);
    const added = newSet.filter(
      (route) => !oldSet.some((kept) => sameModelRoute(kept, route)),
    );
    const removed = oldSet.filter(
      (route) => !newSet.some((kept) => sameModelRoute(kept, route)),
    );
    for (const route of added) {
      // A change TOGGLES the route's queued state. A route still queued as
      // locked was in the told set and is now back: the tick and the untick
      // cancel, so it leaves both sides. Otherwise the route was not in the
      // told set, and becoming allowed is an unlock.
      const lockedAt = slot.locked.findIndex((kept) => sameModelRoute(kept, route));
      if (lockedAt >= 0) {
        slot.locked.splice(lockedAt, 1);
      } else if (!slot.unlocked.some((kept) => sameModelRoute(kept, route))) {
        slot.unlocked.push(route);
      }
    }
    for (const route of removed) {
      // Mirror of the add case: a route still queued as unlocked was NOT in
      // the told set and is back to not being in it, so the pair cancels.
      // Otherwise it WAS in the told set, and losing it is a lock.
      const unlockedAt = slot.unlocked.findIndex((kept) => sameModelRoute(kept, route));
      if (unlockedAt >= 0) {
        slot.unlocked.splice(unlockedAt, 1);
      } else if (!slot.locked.some((kept) => sameModelRoute(kept, route))) {
        slot.locked.push(route);
      }
    }
  }
  return buildPendingNotice(
    noticeSidesFrom(slots, "unlocked"),
    noticeSidesFrom(slots, "locked"),
    nowMs ?? prior?.updatedAt,
  );
}

/**
 * The write-path decision: a MENU WRITE to a session an agent is currently
 * running under queues the net delta; a write to a session nothing has been
 * activated in queues nothing (there is no agent that was ever told the old
 * sets, and the policy the later activation reads already carries the new
 * ones). An already-queued notice survives either kind of write untouched.
 */
export function pendingNoticeForMenuWrite(
  active: boolean,
  previous: SummonModelDefaults,
  next: SummonModelDefaults,
  nowMs?: number,
  allowedFor: AllowedRoutesResolver = allowedRoutesFor,
): SummonModelPendingNotice | undefined {
  if (!active) return previous.pendingNotice;
  return pendingNoticeAfterWrite(previous, next, nowMs, allowedFor);
}

/**
 * The same row with the pending notice REPLACED (or dropped when `notice` is
 * undefined). Every other field is carried through normalized, so a clear can
 * never damage the sets it is clearing beside.
 */
export function withPendingNotice(
  defaults: SummonModelDefaults,
  notice: SummonModelPendingNotice | undefined,
): SummonModelDefaults {
  const out: {
    dispatcher?: ModelRoute;
    worker?: ModelRoute;
    allowed?: SummonModelAllowedRoutes;
    pendingNotice?: SummonModelPendingNotice;
  } = {};
  const dispatcher = usableModelRoute(defaults.dispatcher);
  const worker = usableModelRoute(defaults.worker);
  if (dispatcher !== undefined) out.dispatcher = dispatcher;
  if (worker !== undefined) out.worker = worker;
  const allowed = normalizeAllowedRoutes(defaults.allowed);
  if (Object.keys(allowed).length > 0) out.allowed = allowed;
  if (notice !== undefined) out.pendingNotice = notice;
  return Object.freeze(out);
}

/** The same row without a pending notice (the delivery-side clear). */
export function withoutPendingNotice(
  defaults: SummonModelDefaults,
): SummonModelDefaults {
  return withPendingNotice(defaults, undefined);
}

/** The allowed routes for one class; never undefined, empty means inherited only. */
export function allowedRoutesFor(
  defaults: SummonModelDefaults,
  cls: SummonModelClass,
): readonly ModelRoute[] {
  return defaults.allowed?.[cls] ?? EMPTY_ROUTES;
}

/** True when the human has explicitly allowed at least one route in any class. */
export function hasAllowedSummonRoutes(defaults: SummonModelDefaults): boolean {
  return SUMMON_MODEL_CLASSES.some(
    (cls) => allowedRoutesFor(defaults, cls).length > 0,
  );
}

/**
 * Whether `route` is inside the class's allowed set. An EMPTY set means the
 * session has no opinion (inherited only) and therefore refuses nothing; a
 * non-empty set refuses every route it does not list.
 */
export function routeAllowedForClass(
  defaults: SummonModelDefaults,
  cls: SummonModelClass,
  route: ModelRoute | undefined,
): boolean {
  const set = allowedRoutesFor(defaults, cls);
  if (set.length === 0) return true;
  if (route === undefined) return false;
  return set.some((kept) => sameModelRoute(kept, route));
}

/**
 * Reduce an arbitrary stored/incoming value to the override shape.
 * Unreadable fields are dropped, never invented; a non-object answers `{}`.
 */
export function normalizeSummonModelDefaults(raw: unknown): SummonModelDefaults {
  const out: {
    dispatcher?: ModelRoute;
    worker?: ModelRoute;
    allowed?: SummonModelAllowedRoutes;
    pendingNotice?: SummonModelPendingNotice;
  } = {};
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return Object.freeze(out);
  }
  const record = raw as Record<string, unknown>;
  const dispatcher = usableModelRoute(record.dispatcher);
  const worker = usableModelRoute(record.worker);
  const allowed = normalizeAllowedRoutes(record.allowed);
  const pendingNotice = normalizeSummonPendingNotice(record.pendingNotice);
  if (dispatcher !== undefined) out.dispatcher = dispatcher;
  if (worker !== undefined) out.worker = worker;
  if (Object.keys(allowed).length > 0) out.allowed = allowed;
  if (pendingNotice !== undefined) out.pendingNotice = pendingNotice;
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

/**
 * Apply a patch. Per class: an array replaces the allowed set, `null` (or an
 * empty array) clears it to "inherited only", a single route is a one-route
 * set, and an omitted field keeps the stored value untouched.
 *
 * The single default route follows the set: it is the set's FIRST route, so a
 * menu tick still decides where the next summon starts, and an empty set
 * clears it. A class the patch does not touch keeps its stored single route
 * (a pre-multi-select row therefore survives an unrelated write).
 */
export function mergeSummonModelDefaults(
  current: SummonModelDefaults,
  patch: SummonModelDefaultsPatch,
): SummonModelDefaults {
  const out: {
    dispatcher?: ModelRoute;
    worker?: ModelRoute;
    allowed?: { dispatcher?: readonly ModelRoute[]; worker?: readonly ModelRoute[] };
    pendingNotice?: SummonModelPendingNotice;
  } = {};
  const allowed: { dispatcher?: readonly ModelRoute[]; worker?: readonly ModelRoute[] } = {};
  for (const cls of SUMMON_MODEL_CLASSES) {
    const value = patch[cls];
    if (value === undefined) {
      const kept = usableModelRoute(current[cls]);
      if (kept !== undefined) out[cls] = kept;
      const keptSet = allowedRoutesFor(current, cls);
      if (keptSet.length > 0) allowed[cls] = keptSet;
      continue;
    }
    const set = Array.isArray(value)
      ? normalizeRouteList(value)
      : (() => {
          const single = usableModelRoute(value);
          return single === undefined ? EMPTY_ROUTES : Object.freeze([single]);
        })();
    if (set.length === 0) continue;
    allowed[cls] = set;
    const first = set[0];
    if (first !== undefined) out[cls] = first;
  }
  if (allowed.dispatcher !== undefined || allowed.worker !== undefined) {
    out.allowed = Object.freeze(allowed);
  }
  // A patch never speaks about the queued notice, so an unrelated write keeps
  // it. The menu write path replaces it explicitly (withPendingNotice).
  if (current.pendingNotice !== undefined) out.pendingNotice = current.pendingNotice;
  return Object.freeze(out);
}

/** True when the override carries no value at all (nothing to persist). */
export function isEmptySummonModelDefaults(defaults: SummonModelDefaults): boolean {
  return (
    defaults.dispatcher === undefined &&
    defaults.worker === undefined &&
    !hasAllowedSummonRoutes(defaults) &&
    // A row whose only content is a queued notice is NOT empty: dropping it
    // would silently lose the change the agent has not been told yet.
    defaults.pendingNotice === undefined
  );
}

/**
 * The defaults a summoned CHILD session starts with: the parent's own
 * overrides (single default routes AND allowed sets), plus the dispatcher's
 * per-spawn worker default when the parent has none of its own. The human's
 * session choice wins over the dispatcher's `worker_model` argument, because
 * it is the choice that is inherited by the child's workers; the argument
 * stays the fallback for sessions the human has not touched.
 *
 * The sets ride along so the child's own summons stay inside the same
 * whitelist the human ticked for the parent. A spawn argument outside the
 * inherited set is still carried as the single default (it is what the parent
 * asked for) and the spawn gate refuses it if the set does not list it.
 *
 * The pending notice is deliberately NOT inherited: it is an answer to "what
 * changed since THIS session's agent was told", and a child has been told
 * nothing yet — its first reminder states the inherited sets in full.
 */
export function inheritSummonModelDefaults(
  parent: SummonModelDefaults,
  workerFromSpawn?: ModelRoute,
): SummonModelDefaults {
  const out: {
    dispatcher?: ModelRoute;
    worker?: ModelRoute;
    allowed?: SummonModelAllowedRoutes;
  } = {};
  const dispatcher = usableModelRoute(parent.dispatcher);
  const worker = usableModelRoute(parent.worker) ?? usableModelRoute(workerFromSpawn);
  const allowed = normalizeAllowedRoutes(parent.allowed);
  if (dispatcher !== undefined) out.dispatcher = dispatcher;
  if (worker !== undefined) out.worker = worker;
  if (Object.keys(allowed).length > 0) out.allowed = allowed;
  return Object.freeze(out);
}
