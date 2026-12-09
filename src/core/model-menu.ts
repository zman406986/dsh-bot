
































import type { ModelChoiceMode } from "./model-choice.js";
import type { DispatcherOrigin } from "./policy/prompts.js";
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


export interface ModelMenuReasoningLevel {
  readonly id: string;
  readonly name?: string;
  readonly description?: string;
}

export interface ModelMenuOption extends ModelRoute {
  readonly label?: string;
  readonly reasoningEfforts?: readonly ModelMenuReasoningLevel[];
  readonly defaultReasoningEffort?: string;
  
  readonly unlocked?: boolean;
}


export interface ModelMenuCatalog {
  readonly entries: readonly ModelMenuOption[];
  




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








export type ModelMenuRole = "dispatcher" | "team-leader";

export type SessionMode = "inactive" | "dispatcher" | "team-leader";

export type SessionStartMode = Exclude<SessionMode, "inactive">;

export const SESSION_MODE_FIXED_ERROR =
  "this chat is already active; its mode is fixed until the session ends";

export function sessionModeOf(
  active: boolean,
  origin: DispatcherOrigin | null,
): SessionMode {
  if (!active) return "inactive";
  return origin === "spawned" ? "team-leader" : "dispatcher";
}





export function modelMenuColumnClasses(
  role: ModelMenuRole,
): readonly SummonModelClass[] {
  return role === "team-leader" ? ["worker"] : ["dispatcher", "worker"];
}


export interface ModelMenuState {
  readonly ok: true;
  readonly sessionId: string;
  readonly eligible: boolean;
  readonly role: ModelMenuRole;
  readonly mode: SessionMode;
  readonly canStart: boolean;
  readonly policy: ModelMenuPolicyView;
  readonly columns: Readonly<
    Partial<Record<SummonModelClass, ModelMenuColumn>>
  >;
}


export interface ModelMenuErrorBody {
  readonly ok: false;
  readonly error: string;
}

export interface BuildModelMenuInput {
  readonly sessionId: string;
  readonly eligible: boolean;
  
  readonly role: ModelMenuRole;
  readonly sessionMode?: SessionMode;
  
  readonly mode: ModelChoiceMode;
  
  readonly subsetRoutes: readonly ModelRoute[];
  readonly catalog: ModelMenuCatalog;
  
  readonly defaults: SummonModelDefaults;
  
  readonly overrides: SummonModelDefaults;
  




  readonly live: boolean;
  
  readonly notes?: readonly string[];
}

const RC1_LIVE_NOTE =
  "This harness snapshots its subagent model allowance when a session is created; changes here apply immediately to this plugin's summons, but other subagent tools in an already-created session keep the old list until the session is re-created.";

function optionKey(route: ModelRoute): string {
  return `${route.provider}\u0000${route.model}`;
}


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
    mode: sessionMode,
    canStart: sessionMode === "inactive",
    policy,
    columns,
  };
}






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


export type ModelMenuWritePlan =
  | { readonly ok: true; readonly unlockRoutes: readonly ModelRoute[] }
  | { readonly ok: false; readonly error: string };






export function planModelMenuWrite(input: {
  readonly state: ModelMenuState;
  readonly mode: ModelChoiceMode;
  readonly patch: SummonModelDefaultsPatch;
}): ModelMenuWritePlan {
  const selectable = modelMenuSelectableRoutes(input.state);
  const selectableOptions = firstColumnOptions(input.state);
  const chosen: ModelRoute[] = [];
  for (const cls of SUMMON_MODEL_CLASSES) {
    const route = input.patch[cls];
    if (route === undefined || route === null) continue;
    const problem = routeSelectableError(route, selectable);
    if (problem !== undefined) return { ok: false, error: problem };
    const levelProblem = routeReasoningLevelError(route, selectableOptions);
    if (levelProblem !== undefined) return { ok: false, error: levelProblem };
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
      readonly startMode?: SessionStartMode;
    }
  | { readonly ok: false; readonly error: string };

const PATCH_KEYS = new Set(["sessionId", "dispatcher", "worker", "mode"]);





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
  if (
    startMode !== undefined &&
    (patch.dispatcher !== undefined || patch.worker !== undefined)
  ) {
    return { ok: false, error: "mode cannot be combined with a model pick" };
  }
  return {
    ok: true,
    sessionId,
    patch,
    ...(startMode === undefined ? {} : { startMode }),
  };
}




export interface ModelMenuWriteRefusal {
  readonly status: 403;
  readonly message: string;
}


export const TEAM_LEADER_WRITE_REFUSAL =
  "a team leader can set only its subagent route; " +
  "the team-leader route belongs to the dispatcher that summoned it";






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

function firstColumnOptions(state: ModelMenuState): readonly ModelMenuOption[] {
  for (const cls of SUMMON_MODEL_CLASSES) {
    const column = state.columns[cls];
    if (column !== undefined) return column.options;
  }
  return [];
}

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
