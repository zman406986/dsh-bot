/**
 * The browser menu's state builder and request validation (ADR-0038).
 *
 * Pure and transport-free: the adapter parses HTTP, reads the live catalog and
 * the session's overrides, and hands them here. Everything below answers the
 * exact JSON contract the client menu worker was given, so the wire shape is
 * pinned in ONE place:
 *
 *   { ok: true, sessionId, eligible, role,
 *     policy: { enabled, allowed: [{provider, model}], live, note? },
 *     columns: {
 *       dispatcher?: { default: route|null, selected: route|null,
 *                      options: [{provider, model, label?}] },
 *       worker:     { ... },
 *     } }
 *
 * "Options" are EVERY route on the live catalog, whether or not the current
 * model-choice mode allows it: the menu is the human's unlock surface, so a
 * pick outside the unlocked set stores the per-session default AND unlocks
 * that route through the shared model-choice action. `policy.allowed` stays
 * the currently unlocked set (for display), and each option carries
 * `unlocked` so a client can distinguish them without re-deriving policy.
 * When the catalog is unreadable the options fall back to `policy.allowed`,
 * exactly the old behavior, and the policy note says so.
 *
 * `columns` is a PARTIAL record: it carries only the summon classes the
 * acting session may control. A root dispatcher (the human's own chat) owns
 * both summon routes; a spawned team leader owns only its subagent route.
 * The wire keys stay `dispatcher`/`worker` — the `dispatcher` class IS the
 * team-leader route (`session-model-defaults.ts`) — so this is a visibility
 * split, not a storage migration.
 */

import type { ModelChoiceMode } from "./model-choice.js";
import type { ModelRoute } from "./types.js";
import {
  type SummonModelDefaults,
  type SummonModelDefaultsPatch,
  SUMMON_MODEL_CLASSES,
  type SummonModelClass,
  modelRouteLabel,
  sameModelRoute,
  usableModelRoute,
} from "./session-model-defaults.js";

/** One selectable route; `label` is a display name when the catalog has one. */
export interface ModelMenuOption extends ModelRoute {
  readonly label?: string;
  /** True when `policy.allowed` already carries this route. */
  readonly unlocked?: boolean;
}

/** What the catalog half of the builder needs. */
export interface ModelMenuCatalog {
  readonly entries: readonly ModelMenuOption[];
  /**
   * True when the provider list itself could not be read. The option list is
   * then empty (all-mode) or the bare subset routes (subset-mode), and a note
   * says so — the menu never invents routes.
   */
  readonly unavailable: boolean;
}

export interface ModelMenuPolicyView {
  readonly enabled: boolean;
  readonly allowed: readonly ModelRoute[];
  readonly live: boolean;
  readonly note?: string;
}

export interface ModelMenuColumn {
  readonly default: ModelRoute | null;
  readonly selected: ModelRoute | null;
  readonly options: readonly ModelMenuOption[];
}

/**
 * Which summon routes a session's menu may show. `dispatcher` is the
 * human-started root chat: it controls the team leaders it summons AND their
 * subagents. `team-leader` is a spawned dispatcher: it controls only the
 * subagents it summons; its own model route belongs to the dispatcher that
 * summoned it (native DSH controls that).
 */
export type ModelMenuRole = "dispatcher" | "team-leader";

/**
 * The columns a role may see, in display order. The `dispatcher` wire key is
 * the team-leader route, so it must sort first when both are present.
 */
export function modelMenuColumnClasses(
  role: ModelMenuRole,
): readonly SummonModelClass[] {
  return role === "team-leader" ? ["worker"] : ["dispatcher", "worker"];
}

/** The 200 answer shape (also returned by POST). */
export interface ModelMenuState {
  readonly ok: true;
  readonly sessionId: string;
  readonly eligible: boolean;
  readonly role: ModelMenuRole;
  readonly policy: ModelMenuPolicyView;
  readonly columns: Readonly<
    Partial<Record<SummonModelClass, ModelMenuColumn>>
  >;
}

/** The 4xx/5xx answer shape. */
export interface ModelMenuErrorBody {
  readonly ok: false;
  readonly error: string;
}

export interface BuildModelMenuInput {
  readonly sessionId: string;
  readonly eligible: boolean;
  /** Which summon routes this session controls (see {@link ModelMenuRole}). */
  readonly role: ModelMenuRole;
  /** The profile model-choice mode (locked = no explicit route may be used). */
  readonly mode: ModelChoiceMode;
  /** Canonical routes the profile allows (empty unless the mode is subset). */
  readonly subsetRoutes: readonly ModelRoute[];
  readonly catalog: ModelMenuCatalog;
  /** Effective defaults (live route / leader worker default), per class. */
  readonly defaults: SummonModelDefaults;
  /** This session's durable overrides, per class. */
  readonly overrides: SummonModelDefaults;
  /**
   * True when the RUNNING runtime reads the allowance live per call. The
   * plugin's own summon path always does; this flag describes the dsh
   * subagent runtime, which on 0.2.2-rc.1 snapshots at session creation.
   */
  readonly live: boolean;
  /** Extra honest notes appended to the policy note. */
  readonly notes?: readonly string[];
}

const RC1_LIVE_NOTE =
  "This harness snapshots its subagent model allowance when a session is created; changes here apply immediately to this plugin's summons, but other subagent tools in an already-created session keep the old list until the session is re-created.";

function optionKey(route: ModelRoute): string {
  return `${route.provider}\u0000${route.model}`;
}

/** Deduplicate canonical routes, preserving first-seen order. */
function uniqueRoutes(routes: readonly ModelRoute[]): ModelRoute[] {
  const out: ModelRoute[] = [];
  const seen = new Set<string>();
  for (const route of routes) {
    const usable = usableModelRoute(route);
    if (usable === undefined) continue;
    const key = optionKey(usable);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(usable);
  }
  return out;
}

/**
 * Allowed routes for THIS session, live. `locked` allows no explicit route;
 * `all` allows every live catalog route; `subset` allows exactly its rows,
 * narrowed to the catalog when the catalog is readable.
 */
export function allowedRoutesForMenu(input: {
  mode: ModelChoiceMode;
  subsetRoutes: readonly ModelRoute[];
  catalog: ModelMenuCatalog;
}): ModelRoute[] {
  const { mode, subsetRoutes, catalog } = input;
  if (mode === "locked") return [];
  const catalogByKey = new Map<string, ModelMenuOption>();
  for (const entry of catalog.entries) catalogByKey.set(optionKey(entry), entry);
  const candidates: readonly ModelRoute[] =
    mode === "all"
      ? catalog.entries
      : subsetRoutes.length > 0
        ? subsetRoutes
        : [];
  const out: ModelRoute[] = [];
  const seen = new Set<string>();
  for (const route of candidates) {
    if (!usableModelRoute(route)) continue;
    const key = optionKey(route);
    if (seen.has(key)) continue;
    const inCatalog = catalogByKey.get(key);
    if (mode === "subset" && !catalog.unavailable && inCatalog === undefined) {
      // A stored subset route the catalog no longer carries cannot be used.
      continue;
    }
    seen.add(key);
    out.push({ provider: route.provider, model: route.model });
  }
  return out;
}

function optionsOf(
  allowed: readonly ModelRoute[],
  catalog: ModelMenuCatalog,
): ModelMenuOption[] {
  const labels = new Map<string, string>();
  for (const entry of catalog.entries) {
    if (typeof entry.label === "string" && entry.label.trim() !== "") {
      labels.set(optionKey(entry), entry.label.trim());
    }
  }
  return allowed.map((route) => {
    const label = labels.get(optionKey(route));
    return label === undefined
      ? { provider: route.provider, model: route.model, unlocked: true }
      : { provider: route.provider, model: route.model, label, unlocked: true };
  });
}

/**
 * The options the menu shows. A readable catalog offers every route it lists
 * (the menu itself unlocks a pick); an unreadable one falls back to the
 * routes the stored policy already names, exactly the old behavior.
 */
export function modelMenuOptionsFor(input: {
  readonly mode: ModelChoiceMode;
  readonly allowed: readonly ModelRoute[];
  readonly catalog: ModelMenuCatalog;
}): ModelMenuOption[] {
  if (input.catalog.unavailable) return optionsOf(input.allowed, input.catalog);
  const allowedKeys = new Set(input.allowed.map(optionKey));
  const out: ModelMenuOption[] = [];
  const seen = new Set<string>();
  for (const entry of input.catalog.entries) {
    const route = usableModelRoute(entry);
    if (route === undefined) continue;
    const key = optionKey(route);
    if (seen.has(key)) continue;
    seen.add(key);
    const label =
      typeof entry.label === "string" && entry.label.trim() !== ""
        ? entry.label.trim()
        : undefined;
    out.push({
      provider: route.provider,
      model: route.model,
      ...(label === undefined ? {} : { label }),
      unlocked: input.mode === "all" || allowedKeys.has(key),
    });
  }
  return out;
}

function policyNote(input: BuildModelMenuInput): string | undefined {
  const lines: string[] = [];
  if (!input.live) lines.push(RC1_LIVE_NOTE);
  if (input.catalog.unavailable) {
    lines.push(
      "The live model catalog could not be read, so the selectable routes are limited to what the stored policy already names.",
    );
    if (input.mode === "locked") {
      lines.push(
        "The model-choice lock is on: no explicit spawn model is accepted, so no route can be selected here.",
      );
    }
  } else if (input.mode === "locked") {
    lines.push(
      "The model-choice lock is on; choosing a route here unlocks it.",
    );
  } else if (input.mode === "subset") {
    lines.push(
      "Choosing a route outside the current unlocked set unlocks it.",
    );
  }
  for (const note of input.notes ?? []) {
    if (note.trim() !== "") lines.push(note.trim());
  }
  if (lines.length === 0) return undefined;
  return lines.join(" ");
}

export function buildModelMenuState(input: BuildModelMenuInput): ModelMenuState {
  const allowed = allowedRoutesForMenu(input);
  const options = modelMenuOptionsFor({
    mode: input.mode,
    allowed,
    catalog: input.catalog,
  });
  // A readable catalog makes the menu usable even under the lock: the menu IS
  // the unlock path. Without a catalog the old gating stays, because there is
  // nothing to unlock a pick from. Eligibility is a separate field; the HTTP
  // layer uses it to decide whether the session may open the menu at all.
  const enabled = input.catalog.unavailable
    ? input.mode !== "locked"
    : true;
  const policy: ModelMenuPolicyView = {
    enabled,
    allowed,
    live: input.live,
    ...(policyNote(input) === undefined ? {} : { note: policyNote(input) as string }),
  };
  const columns: Partial<Record<SummonModelClass, ModelMenuColumn>> = {};
  for (const cls of modelMenuColumnClasses(input.role)) {
    columns[cls] = {
      default: input.defaults[cls] ?? null,
      selected: input.overrides[cls] ?? null,
      options,
    };
  }
  return {
    ok: true,
    sessionId: input.sessionId,
    eligible: input.eligible,
    role: input.role,
    policy,
    columns,
  };
}

/**
 * The routes a menu write may pick: the state's own options. With a readable
 * catalog that is every live route (the menu unlocks the pick); with an
 * unreadable catalog it is the allowed set the options fell back to.
 */
export function modelMenuSelectableRoutes(state: ModelMenuState): ModelRoute[] {
  for (const cls of SUMMON_MODEL_CLASSES) {
    const column = state.columns[cls];
    if (column !== undefined) {
      return column.options.map((option) => ({
        provider: option.provider,
        model: option.model,
      }));
    }
  }
  return [];
}

/**
 * The routes an unlock must add for a menu pick. `all` needs no write;
 * `locked` unlocks exactly the chosen routes (there is no prior allowlist to
 * preserve); `subset` unions the current allowlist with the chosen routes so
 * the shared action's explicit-list write never drops an already-unlocked
 * route. Empty means "the pick is already allowed; store the default only".
 */
export function menuUnlockRoutes(input: {
  readonly mode: ModelChoiceMode;
  readonly allowed: readonly ModelRoute[];
  readonly chosen: readonly ModelRoute[];
}): ModelRoute[] {
  if (input.mode === "all") return [];
  const allowedKeys = new Set(input.allowed.map(optionKey));
  const chosenUnique = uniqueRoutes(input.chosen);
  const fresh = chosenUnique.filter(
    (route) => !allowedKeys.has(optionKey(route)),
  );
  if (fresh.length === 0) return [];
  if (input.mode === "locked") return fresh;
  return uniqueRoutes([...input.allowed, ...fresh]);
}

/** One menu write's decision: either a refusal or the routes to unlock. */
export type ModelMenuWritePlan =
  | { readonly ok: true; readonly unlockRoutes: readonly ModelRoute[] }
  | { readonly ok: false; readonly error: string };

/**
 * Validate a parsed patch against the routes the menu offered and compute the
 * unlock list. Pure: the transport runs this before touching the action or
 * the per-session store. The team-leader refusal stays a separate gate.
 */
export function planModelMenuWrite(input: {
  readonly state: ModelMenuState;
  readonly mode: ModelChoiceMode;
  readonly patch: SummonModelDefaultsPatch;
}): ModelMenuWritePlan {
  const selectable = modelMenuSelectableRoutes(input.state);
  const chosen: ModelRoute[] = [];
  for (const cls of SUMMON_MODEL_CLASSES) {
    const route = input.patch[cls];
    if (route === undefined || route === null) continue;
    const problem = routeSelectableError(route, selectable);
    if (problem !== undefined) return { ok: false, error: problem };
    chosen.push(route);
  }
  return {
    ok: true,
    unlockRoutes: menuUnlockRoutes({
      mode: input.mode,
      allowed: input.state.policy.allowed,
      chosen,
    }),
  };
}

export type ModelMenuPatchParse =
  | {
      readonly ok: true;
      readonly sessionId: string;
      readonly patch: SummonModelDefaultsPatch;
    }
  | { readonly ok: false; readonly error: string };

const PATCH_KEYS = new Set(["sessionId", "dispatcher", "worker"]);

/**
 * Validate a POST body. Unknown keys are refused (a typo must not silently
 * do nothing); `null` clears a class, an omitted field leaves it untouched.
 */
export function parseModelMenuPatch(raw: unknown): ModelMenuPatchParse {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return { ok: false, error: "body must be a JSON object" };
  }
  const record = raw as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (!PATCH_KEYS.has(key)) {
      return { ok: false, error: `unknown field '${key}'` };
    }
  }
  const sessionId =
    typeof record.sessionId === "string" ? record.sessionId.trim() : "";
  if (sessionId === "") {
    return { ok: false, error: "sessionId must be a non-empty string" };
  }
  const patch: { dispatcher?: ModelRoute | null; worker?: ModelRoute | null } = {};
  for (const cls of SUMMON_MODEL_CLASSES) {
    const value = record[cls];
    if (value === undefined) continue;
    if (value === null) {
      patch[cls] = null;
      continue;
    }
    if (typeof value !== "object" || Array.isArray(value)) {
      return {
        ok: false,
        error: `${cls} must be {provider, model} or null`,
      };
    }
    const route = usableModelRoute(value);
    if (route === undefined) {
      return { ok: false, error: `${cls}.provider and ${cls}.model must be non-empty strings` };
    }
    patch[cls] = route;
  }
  return { ok: true, sessionId, patch };
}

/**
 * A write refusal the HTTP layer turns into the given 4xx answer verbatim.
 */
export interface ModelMenuWriteRefusal {
  readonly status: 403;
  readonly message: string;
}

/** The one 403 sentence a team leader gets when it tries the route it may not own. */
export const TEAM_LEADER_WRITE_REFUSAL =
  "a team leader can set only its subagent route; " +
  "the team-leader route belongs to the dispatcher that summoned it";

/**
 * A team leader may not write the `dispatcher` class in any form: that class
 * is the team-leader summon route, owned by the dispatcher that summoned it.
 * `null` (an explicit clear) is refused too. Root dispatchers may write both.
 */
export function modelMenuWriteRefusal(
  role: ModelMenuRole,
  patch: SummonModelDefaultsPatch,
): ModelMenuWriteRefusal | undefined {
  if (role !== "team-leader") return undefined;
  if (!Object.prototype.hasOwnProperty.call(patch, "dispatcher")) {
    return undefined;
  }
  return { status: 403, message: TEAM_LEADER_WRITE_REFUSAL };
}

/**
 * Refuse a requested route the menu did not offer (never store a selection
 * the live policy would reject). Returns an error sentence or undefined.
 */
export function routeSelectableError(
  route: ModelRoute,
  allowed: readonly ModelRoute[],
): string | undefined {
  if (allowed.length === 0) {
    return "no route is selectable under the current model policy";
  }
  for (const candidate of allowed) {
    if (sameModelRoute(candidate, route)) return undefined;
  }
  return `route ${modelRouteLabel(route)} is not allowed by the current model policy`;
}
