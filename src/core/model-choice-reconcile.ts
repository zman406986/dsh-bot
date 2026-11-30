













































import { createHash } from "node:crypto";


export type ModelChoiceReconcileMode = "locked" | "all" | "subset";


export interface ModelChoiceReconcileRoute {
  readonly provider: string;
  readonly model: string;
}






export interface ModelChoiceReconcileState {
  readonly mode: ModelChoiceReconcileMode;
  readonly routes: readonly ModelChoiceReconcileRoute[];
  readonly settingsHash?: string;
  readonly updatedBy?: string;
  readonly updatedAt?: string;
}






export interface ModelChoiceReconcileAccessor {
  mode(): ModelChoiceReconcileMode;
  routes(): readonly ModelChoiceReconcileRoute[];
  state(): ModelChoiceReconcileState;
  setMode(
    mode: ModelChoiceReconcileMode,
    routes: readonly ModelChoiceReconcileRoute[],
    updatedBy: string,
    settingsHash?: string,
  ): unknown | Promise<unknown>;
}


export type ModelChoiceReconcileCatalogView =
  | {
      readonly kind: "listed";
      readonly routes: readonly ModelChoiceReconcileRoute[];
      readonly unreadableProviders?: readonly string[];
    }
  | { readonly kind: "unavailable"; readonly reason?: string };


export interface ModelChoiceReconcileSettingsRow {
  readonly routes: readonly ModelChoiceReconcileRoute[];
}





export type ModelChoiceReconcileSettingsInspection =
  | { readonly kind: "absent" }
  | {
      readonly kind: "valid";
      readonly enabled: boolean;
      readonly routes: readonly ModelChoiceReconcileRoute[];
      readonly revision?: number;
    }
  | {
      readonly kind: "invalid";
      readonly detail: string;
      readonly revision?: number;
    }
  | { readonly kind: "unreadable"; readonly detail: string };


export interface ModelChoiceReconcileDeps {
  readonly accessor: ModelChoiceReconcileAccessor;
  
  listRoutes(): Promise<ModelChoiceReconcileCatalogView>;
  
  readSettings(): Promise<ModelChoiceReconcileSettingsRow | undefined>;
  



  inspectSettings?(): Promise<ModelChoiceReconcileSettingsInspection>;
  
  writeSettings(routes: readonly ModelChoiceReconcileRoute[]): Promise<void>;
  



  writeNeutralSettings?(): Promise<void>;
}


export type ModelChoiceReconcileDecision =
  | "locked"
  | "unchanged"
  | "synced-all"
  | "adopted-subset"
  | "relocked"
  | "error";


export interface ModelChoiceReconcileResult {
  readonly decision: ModelChoiceReconcileDecision;
  readonly reason?: string;
}


const SYSTEM_ACTOR = "system";







export const MODEL_CHOICE_SETTINGS_NOT_WRITTEN_CODE =
  "model-choice-settings-not-written";


export class ModelChoiceSettingsNotWrittenError extends Error {
  readonly code = MODEL_CHOICE_SETTINGS_NOT_WRITTEN_CODE;

  constructor(message: string) {
    super(message);
    this.name = "ModelChoiceSettingsNotWrittenError";
  }
}


export function isModelChoiceSettingsNotWritten(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    (error as { readonly code?: unknown }).code ===
      MODEL_CHOICE_SETTINGS_NOT_WRITTEN_CODE
  );
}


function notWrittenAbort(what: string): ModelChoiceReconcileResult {
  return result(
    "error",
    `${what} was not written because teardown/restore had already begun; the reconcile was aborted, so the stored mode and its settings hash were left unchanged`,
  );
}

function result(
  decision: ModelChoiceReconcileDecision,
  reason?: string,
): ModelChoiceReconcileResult {
  return reason === undefined || reason === ""
    ? { decision }
    : { decision, reason };
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

type RouteCheck =
  | { readonly ok: true; readonly routes: readonly ModelChoiceReconcileRoute[] }
  | { readonly ok: false; readonly detail: string };







function normalizeRoutes(value: unknown): RouteCheck {
  if (!Array.isArray(value)) {
    return { ok: false, detail: "the route list is not an array" };
  }
  const unique = new Map<string, ModelChoiceReconcileRoute>();
  for (let index = 0; index < value.length; index += 1) {
    const raw = value[index];
    if (typeof raw !== "object" || raw === null) {
      return { ok: false, detail: `route at index ${index} is not an object` };
    }
    const record = raw as { readonly provider?: unknown; readonly model?: unknown };
    const provider =
      typeof record.provider === "string" ? record.provider.trim() : "";
    const model = typeof record.model === "string" ? record.model.trim() : "";
    if (provider === "" || model === "") {
      return {
        ok: false,
        detail: `route at index ${index} is malformed (provider and model must be non-empty strings)`,
      };
    }
    const key = `${provider}\u0000${model}`;
    if (unique.has(key)) continue;
    unique.set(key, { provider, model });
  }
  return { ok: true, routes: [...unique.values()] };
}











export function hashRoutes(routes: readonly ModelChoiceReconcileRoute[]): string {
  const checked = normalizeRoutes(routes);
  if (!checked.ok) {
    throw new Error(`cannot hash model routes: ${checked.detail}`);
  }
  const pairs = checked.routes.map(
    (route) => [route.provider, route.model] as const,
  );
  pairs.sort((left, right) => {
    if (left[0] !== right[0]) return left[0] < right[0] ? -1 : 1;
    if (left[1] !== right[1]) return left[1] < right[1] ? -1 : 1;
    return 0;
  });
  return createHash("sha256").update(JSON.stringify(pairs)).digest("hex");
}


function routeKey(route: ModelChoiceReconcileRoute): string {
  return `${route.provider.trim().toLowerCase()}\u0000${route.model.trim().toLowerCase()}`;
}


function routeLabel(route: ModelChoiceReconcileRoute): string {
  return `${route.provider}/${route.model}`;
}


function routeListText(
  routes: readonly ModelChoiceReconcileRoute[],
  max = 8,
): string {
  if (routes.length === 0) return "(none)";
  const shown = routes.slice(0, max).map(routeLabel);
  const rest = routes.length - shown.length;
  return rest > 0 ? `${shown.join(", ")} (+ ${rest} more)` : shown.join(", ");
}


function normalizeProviders(value: unknown): readonly string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const providers: string[] = [];
  for (const entry of value) {
    if (typeof entry !== "string") continue;
    const provider = entry.trim();
    if (provider === "") continue;
    const key = provider.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    providers.push(provider);
  }
  return providers;
}

interface LoadedCatalog {
  readonly routes: readonly ModelChoiceReconcileRoute[];
  readonly unreadableProviders: readonly string[];
}

type CatalogLoadResult =
  | { readonly ok: true; readonly catalog: LoadedCatalog }
  | { readonly ok: false; readonly reason: string };


async function loadCatalog(
  deps: ModelChoiceReconcileDeps,
): Promise<CatalogLoadResult> {
  let raw: ModelChoiceReconcileCatalogView | undefined;
  try {
    raw = await deps.listRoutes();
  } catch (error) {
    return {
      ok: false,
      reason: `reading the live model catalog failed: ${errorText(
        error,
      )}; the settings row was not written and the stored mode was left unchanged`,
    };
  }
  if (raw?.kind !== "listed") {
    const detail =
      raw?.kind === "unavailable" &&
      typeof raw.reason === "string" &&
      raw.reason.trim() !== ""
        ? ` (${raw.reason.trim()})`
        : "";
    return {
      ok: false,
      reason: `the live model catalog is unavailable${detail}; the settings row was not written and the stored mode was left unchanged`,
    };
  }
  const checked = normalizeRoutes(raw.routes);
  if (!checked.ok) {
    return {
      ok: false,
      reason: `the live model catalog returned an unusable route list (${checked.detail}); the settings row was not written and the stored mode was left unchanged`,
    };
  }
  return {
    ok: true,
    catalog: {
      routes: checked.routes,
      unreadableProviders: normalizeProviders(raw.unreadableProviders),
    },
  };
}






function splitChosenRoutes(
  chosen: readonly ModelChoiceReconcileRoute[],
  live: readonly ModelChoiceReconcileRoute[],
): {
  readonly liveSubset: readonly ModelChoiceReconcileRoute[];
  readonly missing: readonly ModelChoiceReconcileRoute[];
} {
  const liveByKey = new Map<string, ModelChoiceReconcileRoute>();
  for (const route of live) {
    const key = routeKey(route);
    if (!liveByKey.has(key)) {
      liveByKey.set(key, { provider: route.provider, model: route.model });
    }
  }
  const seen = new Set<string>();
  const liveSubset: ModelChoiceReconcileRoute[] = [];
  const missing: ModelChoiceReconcileRoute[] = [];
  for (const route of chosen) {
    const key = routeKey(route);
    const match = liveByKey.get(key);
    if (match === undefined) {
      missing.push(route);
      continue;
    }
    if (seen.has(key)) continue;
    seen.add(key);
    liveSubset.push(match);
  }
  return { liveSubset, missing };
}






async function relock(
  deps: ModelChoiceReconcileDeps,
  why: string,
  neutralize = false,
): Promise<ModelChoiceReconcileResult> {
  const notes: string[] = [why];
  let neutralFailed = false;
  if (neutralize && deps.writeNeutralSettings !== undefined) {
    try {
      await deps.writeNeutralSettings();
      notes.push("wrote the neutral settings row (disabled, no routes)");
    } catch (error) {
      
      
      
      if (isModelChoiceSettingsNotWritten(error)) {
        return notWrittenAbort("the neutral model-selection settings row");
      }
      neutralFailed = true;
      notes.push(
        `the settings row could not be neutralized: ${errorText(
          error,
        )}; new sessions may still receive the stale allowlist`,
      );
    }
  }
  try {
    await deps.accessor.setMode("locked", [], SYSTEM_ACTOR);
  } catch (error) {
    return result(
      "error",
      `${notes.join(
        "; ",
      )}; relocking failed: ${errorText(
        error,
      )}; the stored mode is unchanged`,
    );
  }
  if (neutralFailed) {
    return result("error", `${notes.join("; ")}; model choice was relocked`);
  }
  notes.push("model choice was relocked");
  return result("relocked", notes.join("; "));
}








async function relockWithProjection(
  deps: ModelChoiceReconcileDeps,
  why: string,
): Promise<ModelChoiceReconcileResult> {
  return relock(deps, why, true);
}


async function reconcileAll(
  deps: ModelChoiceReconcileDeps,
): Promise<ModelChoiceReconcileResult> {
  const loaded = await loadCatalog(deps);
  if (!loaded.ok) return result("error", loaded.reason);
  const routes = loaded.catalog.routes;
  if (routes.length === 0) {
    return result(
      "unchanged",
      "the live catalog reports no readable provider/model routes; the settings row was not written (DSH refuses an enabled allowlist with no routes)",
    );
  }
  try {
    await deps.writeSettings(routes);
  } catch (error) {
    if (isModelChoiceSettingsNotWritten(error)) {
      return notWrittenAbort("the model-selection settings row");
    }
    return result(
      "error",
      `writing the model-selection settings row failed: ${errorText(
        error,
      )}; the stored mode was left unchanged`,
    );
  }
  const settingsHash = hashRoutes(routes);
  try {
    await deps.accessor.setMode("all", [], SYSTEM_ACTOR, settingsHash);
  } catch (error) {
    return result(
      "error",
      `the settings row was written, but updating the stored mode failed: ${errorText(
        error,
      )}; this process still reads ${deps.accessor.mode()}`,
    );
  }
  const unreadable = loaded.catalog.unreadableProviders;
  return result(
    "synced-all",
    unreadable.length === 0
      ? undefined
      : `wrote ${routes.length} readable route(s); provider(s) ${unreadable.join(
          ", ",
        )} could not be read, so their routes are not in the settings row`,
  );
}


async function reconcileSubset(
  deps: ModelChoiceReconcileDeps,
): Promise<ModelChoiceReconcileResult> {
  const loaded = await loadCatalog(deps);
  if (!loaded.ok) return result("error", loaded.reason);

  const chosenCheck = normalizeRoutes(deps.accessor.routes());
  if (!chosenCheck.ok) {
    return relockWithProjection(
      deps,
      `the stored subset is malformed (${chosenCheck.detail})`,
    );
  }
  const chosen = chosenCheck.routes;
  if (chosen.length === 0) {
    return relockWithProjection(
      deps,
      "the stored subset lists no routes",
    );
  }

  const { liveSubset, missing } = splitChosenRoutes(
    chosen,
    loaded.catalog.routes,
  );
  if (liveSubset.length === 0) {
    const notes = ["no chosen route is present in the readable live catalog"];
    if (missing.length > 0) {
      notes.push(`missing: ${routeListText(missing, 4)}`);
    }
    if (loaded.catalog.unreadableProviders.length > 0) {
      notes.push(
        `provider(s) ${loaded.catalog.unreadableProviders.join(
          ", ",
        )} could not be read`,
      );
    }
    return relockWithProjection(deps, notes.join("; "));
  }

  try {
    await deps.writeSettings(liveSubset);
  } catch (error) {
    if (isModelChoiceSettingsNotWritten(error)) {
      return notWrittenAbort("the model-selection settings row");
    }
    return result(
      "error",
      `writing the model-selection settings row failed: ${errorText(
        error,
      )}; the stored subset was left unchanged`,
    );
  }

  const settingsHash = hashRoutes(liveSubset);
  try {
    await deps.accessor.setMode("subset", chosen, SYSTEM_ACTOR, settingsHash);
  } catch (error) {
    return result(
      "error",
      `the settings row now lists only the ${liveSubset.length} live chosen route(s), but updating the stored subset failed: ${errorText(
        error,
      )}`,
    );
  }

  const notes: string[] = [];
  if (missing.length > 0) {
    notes.push(
      `${routeListText(missing, 4)} ${
        missing.length === 1 ? "is" : "are"
      } no longer in the readable live catalog; the settings row now lists only the ${
        liveSubset.length
      } live chosen route(s), while state keeps all ${chosen.length} chosen route(s)`,
    );
  }
  if (loaded.catalog.unreadableProviders.length > 0) {
    notes.push(
      `provider(s) ${loaded.catalog.unreadableProviders.join(
        ", ",
      )} could not be read`,
    );
  }
  return result("unchanged", notes.length === 0 ? undefined : notes.join("; "));
}






async function reconcileLocked(
  deps: ModelChoiceReconcileDeps,
): Promise<ModelChoiceReconcileResult> {
  if (
    deps.inspectSettings === undefined ||
    deps.writeNeutralSettings === undefined
  ) {
    return result("locked");
  }
  let row: ModelChoiceReconcileSettingsInspection;
  try {
    row = await deps.inspectSettings();
  } catch {
    return result("locked");
  }
  if (row.kind !== "invalid") return result("locked");
  try {
    await deps.writeNeutralSettings();
  } catch (error) {
    if (isModelChoiceSettingsNotWritten(error)) {
      return notWrittenAbort("the invalid model-selection settings row");
    }
    return result(
      "error",
      `the stored mode is locked, but the invalid settings row could not be neutralized: ${errorText(
        error,
      )}; new sessions may still fail until the row is repaired`,
    );
  }
  return result(
    "locked",
    "the stored mode is locked; the invalid settings row was healed to neutral",
  );
}






export async function reconcileModelChoice(
  deps: ModelChoiceReconcileDeps,
): Promise<ModelChoiceReconcileResult> {
  const mode = deps.accessor.mode();
  
  
  
  if (mode === "locked") return reconcileLocked(deps);

  let checkedRowRoutes: readonly ModelChoiceReconcileRoute[];
  if (deps.inspectSettings !== undefined) {
    let row: ModelChoiceReconcileSettingsInspection;
    try {
      row = await deps.inspectSettings();
    } catch (error) {
      return result(
        "error",
        `reading the model-selection settings row failed: ${errorText(
          error,
        )}; nothing was written and the stored mode was left unchanged`,
      );
    }
    switch (row.kind) {
      case "absent":
        return relock(
          deps,
          "the model-selection settings row is missing",
        );
      case "unreadable":
        return relock(
          deps,
          `the model-selection settings row could not be read (${row.detail})`,
        );
      case "invalid":
        return relock(
          deps,
          `the model-selection settings row is invalid (${row.detail})`,
          true,
        );
      case "valid": {
        if (row.routes.length === 0) {
          return relock(deps, "the model-selection settings row is empty");
        }
        const checked = normalizeRoutes(row.routes);
        if (!checked.ok) {
          return relock(
            deps,
            `the model-selection settings row is invalid (${checked.detail})`,
            true,
          );
        }
        checkedRowRoutes = checked.routes;
        break;
      }
    }
  } else {
    
    let rawRow: unknown;
    try {
      rawRow = await deps.readSettings();
    } catch (error) {
      return result(
        "error",
        `reading the model-selection settings row failed: ${errorText(
          error,
        )}; nothing was written and the stored mode was left unchanged`,
      );
    }

    if (rawRow === undefined || rawRow === null) {
      return relock(
        deps,
        "the model-selection settings row is missing",
      );
    }
    if (typeof rawRow !== "object") {
      return relock(
        deps,
        "the model-selection settings row is invalid",
        true,
      );
    }
    const rowRoutes = (rawRow as { readonly routes?: unknown }).routes;
    if (rowRoutes === undefined) {
      return relock(
        deps,
        "the model-selection settings row is invalid",
        true,
      );
    }
    if (Array.isArray(rowRoutes) && rowRoutes.length === 0) {
      return relock(deps, "the model-selection settings row is empty");
    }
    const checkedRow = normalizeRoutes(rowRoutes);
    if (!checkedRow.ok) {
      return relock(
        deps,
        `the model-selection settings row is invalid (${checkedRow.detail})`,
        true,
      );
    }
    checkedRowRoutes = checkedRow.routes;
  }

  const rowHash = hashRoutes(checkedRowRoutes);
  
  if (deps.accessor.state().settingsHash !== rowHash) {
    
    
    try {
      await deps.accessor.setMode(
        "subset",
        checkedRowRoutes,
        SYSTEM_ACTOR,
        rowHash,
      );
    } catch (error) {
      return result(
        "error",
        `the settings row differs from the stored state, but adopting it as the explicit subset failed: ${errorText(
          error,
        )}; the settings row was not written`,
      );
    }
    return result("adopted-subset");
  }

  if (mode === "all") return reconcileAll(deps);
  return reconcileSubset(deps);
}
