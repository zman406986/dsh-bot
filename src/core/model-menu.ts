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
 *       dispatcher?: { default: route|null, selected: [route...],
 *                      options: [{provider, model, label?,
 *                                 reasoningEfforts?, defaultReasoningEffort?}] },
 *       worker:     { ... },
 *     },
 *     team?: { state: "on"|"off"|"unavailable"|"unknown", canToggle,
 *              reason?: "root-only"|"read-only"|"unreadable" } }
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
 * `selected` is the EFFECTIVE ALLOWED SET for that class (multi-select,
 * ADR-0038 step 2; settings defaults, step 4): the per-session set when one is
 * written, else the plugin settings' default set, else empty = inherited only.
 * `source` says which of those applied so the client can render the "from
 * settings" hint; it is optional on older hosts. `default` stays the ONE route
 * a summon starts on (the inherited single route), which is why a set of two
 * routes still leaves one of them marked as where the next summon starts.
 *
 * `columns` is a PARTIAL record: it carries only the summon classes the
 * acting session may control. A root dispatcher (the human's own chat) owns
 * both summon routes; a spawned team leader owns only its subagent route.
 * The wire keys stay `dispatcher`/`worker` — the `dispatcher` class IS the
 * team-leader route (`session-model-defaults.ts`) — so this is a visibility
 * split, not a storage migration.
 */

import type { ModelChoiceMode } from "./model-choice.js";
import type { DispatcherOrigin } from "./policy/prompts.js";
import type { ModelRoute } from "./types.js";
import {
  type SummonModelDefaults,
  type SummonModelDefaultsPatch,
  SUMMON_MODEL_CLASSES,
  type SummonModelClass,
  allowedRoutesFor,
  modelRouteLabel,
  sameModelRoute,
  usableModelRoute,
} from "./session-model-defaults.js";
import {
  effectiveAllowedRoutesFor,
  type SummonAllowedRoutesSource,
  type SummonRouteConfigDefaults,
} from "./summon-route-defaults.js";

/** One reasoning level a model declares; never synthesized by this module. */
export interface ModelMenuReasoningLevel {
  readonly id: string;
  readonly name?: string;
  readonly description?: string;
}

/** One selectable route; `label` is a display name when the catalog has one. */
export interface ModelMenuOption extends ModelRoute {
  readonly label?: string;
  /** The levels THIS model declares; absent when the catalog cannot say. */
  readonly reasoningEfforts?: readonly ModelMenuReasoningLevel[];
  /** The model's declared default level, when it names one. */
  readonly defaultReasoningEffort?: string;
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

/**
 * The allowed set to DISPLAY for a class: the EFFECTIVE set (per-session set,
 * else the settings default), or — for a row written before multi-select —
 * the single stored route as a one-route set, so the menu still ticks what a
 * summon would use. The source rides along so the client can show the
 * "from settings" hint.
 */
function displayedAllowedSet(
  overrides: SummonModelDefaults,
  config: SummonRouteConfigDefaults | undefined,
  cls: SummonModelClass,
): { readonly routes: readonly ModelRoute[]; readonly source: SummonAllowedRoutesSource } {
  const effective = effectiveAllowedRoutesFor(overrides, config, cls);
  if (effective.routes.length > 0) return effective;
  const legacy = overrides[cls];
  if (legacy !== undefined) return { routes: [legacy], source: "session" };
  return effective;
}

export interface ModelMenuColumn {
  readonly default: ModelRoute | null;
  /**
   * The EFFECTIVE allowed routes for this class (per-session, else the
   * settings default); empty means inherited only.
   */
  readonly selected: readonly ModelRoute[];
  /**
   * Where `selected` came from. Absent on older hosts; clients derive it from
   * `selected` (non-empty = a per-session set) for backwards compatibility.
   */
  readonly source?: SummonAllowedRoutesSource;
  readonly options: readonly ModelMenuOption[];
}

/**
 * Agent teamwork state for THIS dispatcher (0.3.0). `state` combines
 * availability (service mounted) and the root's enabled mode; `canToggle` is
 * true only when this session is its own subagent root, because the stock
 * `setEnabled` verb authorizes the root and nothing else.
 */
export interface ModelMenuTeamView {
  readonly state: "on" | "off" | "unavailable" | "unknown";
  readonly canToggle: boolean;
  readonly reason?: "root-only" | "read-only" | "unreadable";
}

/** Facts the adapter reads before applying the pure row gate. */
export interface ModelMenuTeamProbe {
  /**
   * `available` when the stock `agentTeams` service is mounted with both the
   * read and the toggle; `read-only` when only `isEnabled` exists;
   * `unavailable` when the plugin is not mounted.
   */
  readonly service: "available" | "read-only" | "unavailable";
  /** The root tree's live Team mode, or `unknown` when it could not be read. */
  readonly state: "on" | "off" | "unknown";
  /** Whether this session is the root of its own subagent tree. */
  readonly root: boolean;
}

/**
 * Status-row gate. The row is always status-only when toggling would be unsafe:
 * a missing service, an unreadable mode, or a non-root dispatcher. The adapter
 * performs the stock `setEnabled` write only when this returns
 * `canToggle: true`.
 */
export function buildModelMenuTeamView(
  probe: ModelMenuTeamProbe,
): ModelMenuTeamView {
  if (probe.service === "unavailable") {
    return { state: "unavailable", canToggle: false };
  }
  if (probe.service === "read-only") {
    return {
      state: probe.state === "unknown" ? "unknown" : probe.state,
      canToggle: false,
      reason: "read-only",
    };
  }
  if (probe.state === "unknown") {
    return { state: "unknown", canToggle: false, reason: "unreadable" };
  }
  if (!probe.root) {
    return { state: probe.state, canToggle: false, reason: "root-only" };
  }
  return { state: probe.state, canToggle: true };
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
 * The mode the ACTING session is in right now - the popover's status row.
 * These are the states the host really has: `inactive` is a chat nothing has
 * been started in; `dispatcher` is a chat activated as the human's own
 * dispatcher; `team-leader` is a dispatcher session of the `spawned` class
 * (ADR-0034), the only other class an activation can carry.
 */
export type SessionMode = "inactive" | "dispatcher" | "team-leader";

/** The modes a menu request may START (an activation, never a deactivation). */
export type SessionStartMode = Exclude<SessionMode, "inactive">;

/** Failure copy for a start request on an already-active session. */
export const SESSION_MODE_FIXED_ERROR =
  "this chat is already active; its mode is fixed until the session ends";

/** Map an activation origin to the menu's mode vocabulary. */
export function sessionModeOf(
  active: boolean,
  origin: DispatcherOrigin | null,
): SessionMode {
  if (!active) return "inactive";
  return origin === "spawned" ? "team-leader" : "dispatcher";
}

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
  /** The mode the ACTING session is in now (status row + start buttons). */
  readonly mode: SessionMode;
  /**
   * True while the session is not active yet: the two start buttons may run.
   * An activation's class and policy are fixed for its life (ADR-0005,
   * ADR-0034), so an active session cannot be switched from here.
   */
  readonly canStart: boolean;
  /** Present for a dispatcher whose Agent teamwork row was probed. */
  readonly team?: ModelMenuTeamView;
}

/** The 4xx/5xx answer shape. */
export interface ModelMenuErrorBody {
  readonly ok: false;
  readonly error: string;
}

/**
 * GET /dsh-bot/model-menu/catalog — the live catalog's routes for the plugin
 * settings card's route multi-selects. No session scope: the settings page is
 * not opened from a chat.
 */
export interface ModelMenuCatalogBody {
  readonly ok: true;
  readonly routes: readonly ModelMenuOption[];
}

export interface BuildModelMenuInput {
  readonly sessionId: string;
  readonly eligible: boolean;
  /** Which summon routes this session controls (see {@link ModelMenuRole}). */
  readonly role: ModelMenuRole;
  /**
   * The acting session's current mode. Optional for older callers: absent
   * means "dispatcher", the long-standing eligible answer, which also keeps
   * the start buttons off.
   */
  readonly sessionMode?: SessionMode;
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
   * The plugin settings' default allowed sets (step 4). Absent means no
   * settings defaults, exactly the pre-step-4 menu.
   */
  readonly configRoutes?: SummonRouteConfigDefaults;
  /**
   * True when the RUNNING runtime reads the allowance live per call. The
   * plugin's own summon path always does; this flag describes the dsh
   * subagent runtime, which on 0.2.2-rc.1 snapshots at session creation.
   */
  readonly live: boolean;
  /** Extra honest notes appended to the policy note. */
  readonly notes?: readonly string[];
  /** Agent teamwork probe; omitted by older callers (no row in the payload). */
  readonly team?: ModelMenuTeamProbe;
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
  const byKey = new Map<string, ModelMenuOption>();
  for (const entry of catalog.entries) {
    byKey.set(optionKey(entry), entry);
    if (typeof entry.label === "string" && entry.label.trim() !== "") {
      labels.set(optionKey(entry), entry.label.trim());
    }
  }
  return allowed.map((route) => {
    const key = optionKey(route);
    const label = labels.get(key);
    const reasoning = reasoningFieldsOf(byKey.get(key));
    return label === undefined
      ? { provider: route.provider, model: route.model, ...reasoning, unlocked: true }
      : { provider: route.provider, model: route.model, label, ...reasoning, unlocked: true };
  });
}

/** Copy a catalog option's reasoning metadata; never invent a level. */
function reasoningFieldsOf(
  entry: ModelMenuOption | undefined,
): Pick<ModelMenuOption, "reasoningEfforts" | "defaultReasoningEffort"> {
  if (entry === undefined) return {};
  return {
    ...(entry.reasoningEfforts === undefined
      ? {}
      : { reasoningEfforts: entry.reasoningEfforts }),
    ...(entry.defaultReasoningEffort === undefined
      ? {}
      : { defaultReasoningEffort: entry.defaultReasoningEffort }),
  };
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
      ...reasoningFieldsOf(entry),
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
  const sessionMode: SessionMode = input.sessionMode ?? "dispatcher";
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
    const displayed = displayedAllowedSet(
      input.overrides,
      input.configRoutes,
      cls,
    );
    columns[cls] = {
      default: input.defaults[cls] ?? null,
      selected: displayed.routes,
      source: displayed.source,
      options,
    };
  }
  return {
    ok: true,
    sessionId: input.sessionId,
    eligible: input.eligible,
    role: input.role,
    mode: sessionMode,
    canStart: sessionMode === "inactive",
    policy,
    columns,
    ...(input.team === undefined
      ? {}
      : { team: buildModelMenuTeamView(input.team) }),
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
 * The routes this class's stored set already holds. A route in here is
 * RETAINED: a write may keep it even when the live catalog no longer offers
 * it. Every popover toggle re-sends the whole set, so refusing a member the
 * row already had (a provider removed from the profile) would leave the
 * column permanently unwritable - every tick and every reasoning-level
 * change would answer 400. Keeping it is not a new pick: it must never be
 * fed to the unlock list, or a dead route would rejoin the policy.
 */
function retainedMenuRoutes(
  state: ModelMenuState,
  cls: SummonModelClass,
): readonly ModelRoute[] {
  return state.columns[cls]?.selected ?? [];
}

/**
 * Validate a parsed patch against the routes the menu offered and compute the
 * unlock list. Pure: the transport runs this before touching the action or
 * the per-session store. The team-leader refusal stays a separate gate.
 *
 * A route is writable when the menu offers it OR when this class's stored set
 * already holds it. Only offered routes can be unlocked; a retained stale
 * route is carried by the write untouched (the same row it came from), and
 * the client offers it as an untickable row so the human can drop it.
 */
export function planModelMenuWrite(input: {
  readonly state: ModelMenuState;
  readonly mode: ModelChoiceMode;
  readonly patch: SummonModelDefaultsPatch;
}): ModelMenuWritePlan {
  const selectable = modelMenuSelectableRoutes(input.state);
  const selectableOptions = firstColumnOptions(input.state);
  const chosen: ModelRoute[] = [];
  for (const cls of SUMMON_MODEL_CLASSES) {
    const value = input.patch[cls];
    if (value === undefined || value === null) continue;
    // A route that is neither offered nor retained refuses the whole write,
    // so a set is never stored half-validated.
    const retained = retainedMenuRoutes(input.state, cls);
    for (const route of Array.isArray(value) ? value : [value]) {
      const problem = routeSelectableError(route, selectable);
      if (problem !== undefined) {
        const kept = retained.some((candidate) => sameModelRoute(candidate, route));
        if (!kept) return { ok: false, error: problem };
        continue;
      }
      const levelProblem = routeReasoningLevelError(route, selectableOptions);
      if (levelProblem !== undefined) return { ok: false, error: levelProblem };
      chosen.push(route);
    }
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
      /** Agent teamwork write requested by the same POST (0.3.0). */
      readonly teamEnabled?: boolean;
      /**
       * A mode START requested by the same POST (the popover's buttons). It is
       * an activation, never a deactivation, and never a model write.
       */
      readonly startMode?: SessionStartMode;
    }
  | { readonly ok: false; readonly error: string };

const PATCH_KEYS = new Set([
  "sessionId",
  "dispatcher",
  "worker",
  "teamEnabled",
  "mode",
]);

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
  const patch: { dispatcher?: ModelRoute | null | readonly ModelRoute[]; worker?: ModelRoute | null | readonly ModelRoute[] } = {};
  let teamEnabled: boolean | undefined;
  let startMode: SessionStartMode | undefined;
  if (record["mode"] !== undefined) {
    const requested = record["mode"];
    if (requested !== "dispatcher" && requested !== "team-leader") {
      return {
        ok: false,
        error: "mode must be 'dispatcher' or 'team-leader'",
      };
    }
    startMode = requested;
  }
  if (record["teamEnabled"] !== undefined) {
    if (typeof record["teamEnabled"] !== "boolean") {
      return { ok: false, error: "teamEnabled must be a boolean" };
    }
    teamEnabled = record["teamEnabled"];
  }
  for (const cls of SUMMON_MODEL_CLASSES) {
    const value = record[cls];
    if (value === undefined) continue;
    if (value === null) {
      patch[cls] = null;
      continue;
    }
    // The multi-select wire shape: the allowed SET. A single object is still
    // accepted as a one-route set, so a client bundle from before the
    // multi-select change keeps working (it can only ever tick one route).
    if (Array.isArray(value)) {
      const set: ModelRoute[] = [];
      for (const entry of value) {
        const route = usableModelRoute(entry);
        if (route === undefined) {
          return {
            ok: false,
            error: `${cls} must be an array of {provider, model, reasoningEffort?} routes or null`,
          };
        }
        set.push(route);
      }
      patch[cls] = set;
      continue;
    }
    if (typeof value !== "object" || Array.isArray(value)) {
      return {
        ok: false,
        error: `${cls} must be an array of {provider, model, reasoningEffort?} routes or null`,
      };
    }
    const route = usableModelRoute(value);
    if (route === undefined) {
      return { ok: false, error: `${cls}.provider and ${cls}.model must be non-empty strings` };
    }
    patch[cls] = route;
  }
  // One write per request: a team toggle and a model pick are separate human
  // acts, and combining them would leave half the request ambiguous on error.
  if (teamEnabled !== undefined &&
      (patch.dispatcher !== undefined || patch.worker !== undefined)) {
    return {
      ok: false,
      error: "teamEnabled cannot be combined with a model pick",
    };
  }
  // A start is an activation, not a menu write: combining one with a pick or
  // the team toggle would leave half the request ambiguous when it fails.
  if (startMode !== undefined &&
      (teamEnabled !== undefined ||
       patch.dispatcher !== undefined ||
       patch.worker !== undefined)) {
    return {
      ok: false,
      error: "mode cannot be combined with a model pick or the team toggle",
    };
  }
  return {
    ok: true,
    sessionId,
    patch,
    ...(teamEnabled === undefined ? {} : { teamEnabled }),
    ...(startMode === undefined ? {} : { startMode }),
  };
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

/** The offered options of whichever column this menu carries. */
function firstColumnOptions(state: ModelMenuState): readonly ModelMenuOption[] {
  for (const cls of SUMMON_MODEL_CLASSES) {
    const column = state.columns[cls];
    if (column !== undefined) return column.options;
  }
  return [];
}

/**
 * Refuse a stored level the model does not offer. A catalog that cannot list a
 * model's levels is not a refusal (older host): the pick is forwarded and the
 * spawn path re-validates what it can. Returns a sentence or undefined.
 */
export function routeReasoningLevelError(
  route: ModelRoute,
  options: readonly ModelMenuOption[],
): string | undefined {
  if (route.reasoningEffort === undefined) return undefined;
  const option = options.find((candidate) => sameModelRoute(candidate, route));
  if (option?.reasoningEfforts === undefined) return undefined;
  if (option.reasoningEfforts.some((level) => level.id === route.reasoningEffort)) {
    return undefined;
  }
  return `route ${modelRouteLabel(route)} does not offer reasoning level "${route.reasoningEffort}"`;
}
