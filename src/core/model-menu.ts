




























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


export interface ModelMenuOption extends ModelRoute {
  readonly label?: string;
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
  for (const entry of catalog.entries) {
    if (typeof entry.label === "string" && entry.label.trim() !== "") {
      labels.set(optionKey(entry), entry.label.trim());
    }
  }
  return allowed.map((route) => {
    const label = labels.get(optionKey(route));
    return label === undefined
      ? { provider: route.provider, model: route.model }
      : { provider: route.provider, model: route.model, label };
  });
}

function policyNote(input: BuildModelMenuInput): string | undefined {
  const lines: string[] = [];
  if (!input.live) lines.push(RC1_LIVE_NOTE);
  if (input.catalog.unavailable) {
    lines.push(
      "The live model catalog could not be read, so the selectable routes are limited to what the stored policy already names.",
    );
  }
  if (input.mode === "locked") {
    lines.push(
      "The model-choice lock is on: no explicit spawn model is accepted, so no route can be selected here.",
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
  const options = optionsOf(allowed, input.catalog);
  const policy: ModelMenuPolicyView = {
    enabled: input.mode !== "locked",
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

export type ModelMenuPatchParse =
  | {
      readonly ok: true;
      readonly sessionId: string;
      readonly patch: SummonModelDefaultsPatch;
    }
  | { readonly ok: false; readonly error: string };

const PATCH_KEYS = new Set(["sessionId", "dispatcher", "worker"]);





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
