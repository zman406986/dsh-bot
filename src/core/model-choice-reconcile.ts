/**
 * Pure reconciliation between the durable model-choice state, the profile
 * settings row, and the live provider/model catalog.
 *
 * The module owns one question: after a crash, an external settings-page
 * edit, or a catalog change, what should the stored mode and the settings row
 * be now? It keeps no store of its own, imports no dsh package, and reaches
 * the rest of the system only through the structural accessor and three
 * injected seams (catalog list, settings read, settings write), so tests never
 * touch DSH.
 *
 * Rules, in one place:
 *
 * - `locked` answers `locked` immediately and never reads the settings row:
 *   the lock always beats the row.
 * - A missing or empty row while the mode is unlocked relocks via
 *   `setMode("locked", [], "system")`; an unlocked gate never sits over an
 *   empty row.
 * - Otherwise the row routes are fingerprinted with {@link hashRoutes} and
 *   compared to `accessor.state().settingsHash` (an absent hash therefore
 *   differs: an unverified row is not treated as ours).
 * - Matching hash means the row is ours. `all` mode reprojects the readable
 *   live catalog and records the new hash. `subset` mode keeps every chosen
 *   route in state while writing only the chosen routes still in the live
 *   catalog; zero live chosen routes relocks, optionally writing the readable
 *   live routes as a locked visibility projection. A catalog that cannot be
 *   read, or a listing with no readable routes, never causes an enabled-empty
 *   write.
 * - Differing hash means somebody else changed the row (or a crash left the
 *   row ahead of the state): the validated row routes are adopted as the new
 *   explicit subset and NOT overwritten with an all-mode projection. An
 *   empty or invalid row relocks instead.
 * - `readSettings` / `listRoutes` rejections make no write and answer
 *   `error`: the stored mode is left exactly where it was (fail closed).
 * - The settings write happens BEFORE its matching state write; a rejected
 *   settings write leaves the accessor untouched. The deliberate exception is
 *   a relock, which is safety-critical: if the locked visibility projection
 *   write fails, the relock still happens and the reason reports the failed
 *   projection. A failed relock itself answers `error`.
 *
 * Unreadable providers are reported on the all-mode partial sync, and they are
 * never proven live for a subset: a chosen route whose provider could not be
 * read is treated as not-live (the row narrows; it never widens), and the
 * reason names the providers that could not be read.
 */

import { createHash } from "node:crypto";

/** The three durable modes, exactly as the accessor mirrors them. */
export type ModelChoiceReconcileMode = "locked" | "all" | "subset";

/** One provider/model pair; structurally the core's `ModelRoute`. */
export interface ModelChoiceReconcileRoute {
  readonly provider: string;
  readonly model: string;
}

/**
 * The accessor state this layer reads. Only `settingsHash` participates in a
 * decision; `updatedBy`/`updatedAt` are tolerated for structural
 * compatibility with the durable row.
 */
export interface ModelChoiceReconcileState {
  readonly mode: ModelChoiceReconcileMode;
  readonly routes: readonly ModelChoiceReconcileRoute[];
  readonly settingsHash?: string;
  readonly updatedBy?: string;
  readonly updatedAt?: string;
}

/**
 * The synchronous mirror plus one write, structurally satisfied by the core
 * accessor. `setMode` must accept the `"system"` actor used by automatic
 * reconciliation, and must reject when the durable row was not written.
 */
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

/** The live catalog seam; the adapter owns this read. */
export type ModelChoiceReconcileCatalogView =
  | {
      readonly kind: "listed";
      readonly routes: readonly ModelChoiceReconcileRoute[];
      readonly unreadableProviders?: readonly string[];
    }
  | { readonly kind: "unavailable"; readonly reason?: string };

/** The settings row as the adapter reads it; a missing row is `undefined`. */
export interface ModelChoiceReconcileSettingsRow {
  readonly routes: readonly ModelChoiceReconcileRoute[];
}

/**
 * Rich row state when the adapter can distinguish absence from malformation.
 * The plain readSettings() seam cannot, so it stays for older wirings.
 */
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

/** Every seam this module touches; nothing else is read or written. */
export interface ModelChoiceReconcileDeps {
  readonly accessor: ModelChoiceReconcileAccessor;
  /** Derive every readable route on the active profile. May reject. */
  listRoutes(): Promise<ModelChoiceReconcileCatalogView>;
  /** Read the profile settings row; `undefined` means "no row". May reject. */
  readSettings(): Promise<ModelChoiceReconcileSettingsRow | undefined>;
  /**
   * Optional richer read. When wired, a malformed existing row is healed to
   * neutral instead of being left for the stock listener to throw on.
   */
  inspectSettings?(): Promise<ModelChoiceReconcileSettingsInspection>;
  /** Replace the profile allowlist. Must reject when nothing was written. */
  writeSettings(routes: readonly ModelChoiceReconcileRoute[]): Promise<void>;
  /**
   * Write the inert row (enabled:false, no routes). Required to guarantee a
   * lock/heal never leaves enabled:true behind; absent means "legacy wiring".
   */
  writeNeutralSettings?(): Promise<void>;
}

/** The six answers a reconciliation can produce. */
export type ModelChoiceReconcileDecision =
  | "locked"
  | "unchanged"
  | "synced-all"
  | "adopted-subset"
  | "relocked"
  | "error";

/** One decision plus an optional human/loggable caveat. */
export interface ModelChoiceReconcileResult {
  readonly decision: ModelChoiceReconcileDecision;
  readonly reason?: string;
}

/** Automatic reconciliation is always recorded as the system actor. */
const SYSTEM_ACTOR = "system";

/**
 * Structural marker carried by the write choke point when a write was refused
 * because teardown/restore had already begun. It means "nothing was written":
 * the reconciler must abort its whole transaction rather than commit a durable
 * mode/hash the settings row does not back.
 */
export const MODEL_CHOICE_SETTINGS_NOT_WRITTEN_CODE =
  "model-choice-settings-not-written";

/** The error the write choke point throws for a refused (not written) write. */
export class ModelChoiceSettingsNotWrittenError extends Error {
  readonly code = MODEL_CHOICE_SETTINGS_NOT_WRITTEN_CODE;

  constructor(message: string) {
    super(message);
    this.name = "ModelChoiceSettingsNotWrittenError";
  }
}

/** Structural check, so the core never imports the adapter/plugin. */
export function isModelChoiceSettingsNotWritten(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    (error as { readonly code?: unknown }).code ===
      MODEL_CHOICE_SETTINGS_NOT_WRITTEN_CODE
  );
}

/** One shared "aborted, nothing committed" answer for a refused write. */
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

/**
 * Validate, trim and deduplicate a route list. Blank providers/models and
 * non-object entries are invalid: a malformed row must not be guessed at.
 * Deduplication is by exact provider+model; membership comparison against the
 * catalog is case-insensitive (see {@link routeKey}).
 */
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

/**
 * Canonical SHA-256 (lowercase hex) over the route set.
 *
 * Provider and model are trimmed, pairs are deduplicated, sorted by provider
 * then model using plain code-point comparison, and serialized as a JSON
 * array of `[provider, model]` tuples before hashing. Route order and
 * duplicate entries therefore never change the hash. Case is preserved: a
 * case-only settings edit is still a row change. Invalid entries throw rather
 * than hash unvalidated text.
 */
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

/** Case-insensitive provider/model identity, matching the choice surfaces. */
function routeKey(route: ModelChoiceReconcileRoute): string {
  return `${route.provider.trim().toLowerCase()}\u0000${route.model.trim().toLowerCase()}`;
}

/** One `provider/model` label, exactly the shape the status copy prints. */
function routeLabel(route: ModelChoiceReconcileRoute): string {
  return `${route.provider}/${route.model}`;
}

/** Join labels, capped so a reason stays short on a large catalog. */
function routeListText(
  routes: readonly ModelChoiceReconcileRoute[],
  max = 8,
): string {
  if (routes.length === 0) return "(none)";
  const shown = routes.slice(0, max).map(routeLabel);
  const rest = routes.length - shown.length;
  return rest > 0 ? `${shown.join(", ")} (+ ${rest} more)` : shown.join(", ");
}

/** Normalize provider names for reasons; blanks and duplicates are dropped. */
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

/** Read and validate the live catalog; every failure is a no-write answer. */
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

/**
 * The chosen routes that are live, in chosen order but with the catalog's
 * canonical spelling, plus the chosen routes that are not in the readable
 * listing (dead or belonging to an unreadable provider).
 */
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

/**
 * Persist a lock. When `neutralize` is set the inert row is written FIRST
 * (best effort) so ending locked can never leave enabled:true in place; a
 * failed neutralisation is reported but the lock itself still applies.
 */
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
      // A blocked write means "nothing was written": committing "locked" now
      // would silently rewrite the durable mode (and drop the settings hash)
      // while the row the mode describes was never touched. Abort instead.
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

/**
 * Relock a row-backed mode (malformed subset, no chosen routes, no live
 * routes). The old visibility projection wrote enabled:true while ending
 * locked, which let the native listener keep granting routes; this now writes
 * the neutral row instead, and never stamps enabled:true on a locked end
 * state.
 */
async function relockWithProjection(
  deps: ModelChoiceReconcileDeps,
  why: string,
): Promise<ModelChoiceReconcileResult> {
  return relock(deps, why, true);
}

/** Matching hash in all mode: reproject the readable live catalog. */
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

/** Matching hash in subset mode: keep chosen state, project only live routes. */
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

/**
 * Locked mode never adopts the row, but an invalid EXISTING row would make the
 * stock `agent/created` listener throw. Heal just that case before it runs;
 * absent rows stay absent and valid (even enabled) rows are untouched.
 */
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

/**
 * Reconcile once. Never throws: every seam failure is mapped to an `error`
 * result (and, where the mode was not successfully rewritten, the stored mode
 * is left exactly as it was).
 */
export async function reconcileModelChoice(
  deps: ModelChoiceReconcileDeps,
): Promise<ModelChoiceReconcileResult> {
  const mode = deps.accessor.mode();
  // Rule 1: the lock beats the row; it is never adopted while locked. But an
  // EXISTING invalid row is still healed, otherwise the stock agent/created
  // listener throws on it before any session can start.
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
    // Legacy wiring without the richer read: keep the old total read.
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
  // An absent hash is a mismatch on purpose: an unverified row is not ours.
  if (deps.accessor.state().settingsHash !== rowHash) {
    // The row changed under us (settings page or crash): adopt it as the new
    // explicit subset. Never overwrite it with an all-mode projection here.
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
