






















































import { createHash } from "node:crypto";

import type { ModelRoute } from "./types.js";
import type {
  ModelChoiceAccessor,
  ModelChoiceMode as ModelChoiceModeType,
  ModelChoiceRoute,
  ModelChoiceState,
  ModelChoiceUpdatedBy,
} from "./model-choice.js";


export const MODEL_CHOICE_ACTIONS = [
  "status",
  "list",
  "unlock",
  "lock",
] as const;

export type ModelChoiceActionName = (typeof MODEL_CHOICE_ACTIONS)[number];


export const MODEL_CHOICE_USAGE =
  'Use the model_choice action "status" (default), "list", "unlock", or ' +
  '"lock". Nothing was changed.';


export const MODEL_CHOICE_COMMAND_USAGE =
  'Use /model-choice with "status" (default), "list", "unlock", or "lock". ' +
  "Nothing was changed.";


export const MODEL_CHOICE_UNLOCK_COMMANDS =
  "a human runs /model-choice unlock; a dispatcher calls model_choice with action unlock";


export function parseModelChoiceAction(
  raw: unknown,
): ModelChoiceActionName | null {
  if (raw === undefined || raw === null) return "status";
  if (typeof raw !== "string") return null;
  const tokens = raw.trim().split(/\s+/).filter((token) => token !== "");
  if (tokens.length === 0) return "status";
  
  
  if (tokens.length > 1) return null;
  const token = tokens[0]!.toLowerCase();
  return (MODEL_CHOICE_ACTIONS as readonly string[]).includes(token)
    ? (token as ModelChoiceActionName)
    : null;
}


export type ModelChoiceRouteLike = ModelChoiceRoute;


export type ModelChoiceModeAccessor = ModelChoiceAccessor;


export type ModelChoiceMode = ModelChoiceModeType;





export type ModelChoiceCatalogView =
  | {
      readonly kind: "listed";
      readonly routes: readonly ModelChoiceRouteLike[];
      readonly unreadableProviders?: readonly string[];
    }
  | { readonly kind: "unavailable" };


export interface ModelChoiceActionDeps {
  readonly accessor: ModelChoiceModeAccessor;
  



  readonly listRoutes?: () => Promise<ModelChoiceCatalogView>;
  




  readonly writeSettings?: (routes: readonly ModelChoiceRouteLike[]) => Promise<void>;
  
  readonly inheritedRoute?: () => ModelRoute | undefined;
}





export interface ModelChoiceActionRequest {
  readonly routes?: readonly ModelChoiceRouteLike[];
}


export type ModelChoiceRouteCheck =
  | {
      readonly ok: true;
      readonly routes: readonly ModelChoiceRouteLike[];
      
      readonly duplicates: number;
    }
  | { readonly ok: false; readonly detail: string };










export function normalizeModelChoiceRoutes(
  routes: readonly unknown[],
): ModelChoiceRouteCheck {
  if (!Array.isArray(routes)) {
    return { ok: false, detail: "the route list is not an array" };
  }
  const unique = new Map<string, ModelChoiceRouteLike>();
  let duplicates = 0;
  for (let index = 0; index < routes.length; index += 1) {
    const raw = routes[index];
    if (typeof raw !== "object" || raw === null) {
      return {
        ok: false,
        detail: `route at index ${index} is not an object`,
      };
    }
    const record = raw as Record<string, unknown>;
    const provider =
      typeof record.provider === "string" ? record.provider.trim() : "";
    const model = typeof record.model === "string" ? record.model.trim() : "";
    if (provider === "" || model === "") {
      return {
        ok: false,
        detail: `route at index ${index} is malformed (provider and model must be non-empty strings)`,
      };
    }
    const key = JSON.stringify([provider, model]);
    if (unique.has(key)) {
      duplicates += 1;
      continue;
    }
    unique.set(key, { provider, model });
  }
  return { ok: true, routes: [...unique.values()], duplicates };
}


export interface ModelChoiceActionResult {
  readonly ok: boolean;
  readonly action: ModelChoiceActionName;
  readonly text: string;
  
  readonly unlocked: boolean;
  
  readonly failure?: string;
}


export function modelChoiceUsageText(): string {
  return MODEL_CHOICE_USAGE;
}


export function modelChoiceCommandUsageText(): string {
  return MODEL_CHOICE_COMMAND_USAGE;
}


function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}













export function modelChoiceSettingsHash(
  routes: readonly ModelChoiceRouteLike[],
): string {
  const unique = new Map<string, readonly [string, string]>();
  for (const route of routes) {
    const provider = route.provider.trim();
    const model = route.model.trim();
    unique.set(JSON.stringify([provider, model]), [provider, model]);
  }
  const pairs = [...unique.values()].sort(
    (left, right) =>
      compareText(left[0], right[0]) || compareText(left[1], right[1]),
  );
  return createHash("sha256")
    .update(JSON.stringify(pairs), "utf8")
    .digest("hex");
}


function sameRoute(
  left: { readonly provider: string; readonly model: string },
  right: { readonly provider: string; readonly model: string },
): boolean {
  return (
    left.provider.trim().toLowerCase() === right.provider.trim().toLowerCase() &&
    left.model.trim().toLowerCase() === right.model.trim().toLowerCase()
  );
}


function routeLabel(route: { readonly provider: string; readonly model: string }): string {
  return `${route.provider}/${route.model}`;
}


function routeListText(
  routes: readonly ModelChoiceRouteLike[],
  max = 8,
): string {
  if (routes.length === 0) return "(none)";
  const shown = routes.slice(0, max).map(routeLabel);
  const rest = routes.length - shown.length;
  return rest > 0 ? `${shown.join(", ")} (+ ${rest} more)` : shown.join(", ");
}


function modeLabel(mode: ModelChoiceMode): string {
  if (mode === "all") return "UNLOCKED in ALL mode";
  if (mode === "subset") return "UNLOCKED in SUBSET mode";
  return "LOCKED";
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}





function isSettingsUnavailableError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    (error as { readonly code?: unknown }).code === "settings-unavailable"
  );
}


interface ChosenClassification {
  readonly live: readonly ModelChoiceRouteLike[];
  readonly missing: readonly ModelChoiceRouteLike[];
  readonly unverified: readonly ModelChoiceRouteLike[];
}






function classifyChosenRoutes(
  chosen: readonly ModelChoiceRouteLike[],
  liveRoutes: readonly ModelChoiceRouteLike[],
  unreadableProviders: readonly string[],
): ChosenClassification {
  const unreadable = new Set(
    unreadableProviders.map((provider) => provider.trim().toLowerCase()),
  );
  const live: ModelChoiceRouteLike[] = [];
  const missing: ModelChoiceRouteLike[] = [];
  const unverified: ModelChoiceRouteLike[] = [];
  for (const route of chosen) {
    const match = liveRoutes.find((candidate) => sameRoute(candidate, route));
    if (match !== undefined) {
      live.push({ provider: match.provider, model: match.model });
    } else if (unreadable.has(route.provider.trim().toLowerCase())) {
      unverified.push(route);
    } else {
      missing.push(route);
    }
  }
  return { live, missing, unverified };
}


export interface ModelChoiceStatusView {
  readonly mode: ModelChoiceMode;
  readonly state: ModelChoiceState;
  
  readonly chosen: readonly ModelChoiceRouteLike[];
  
  readonly liveRoutes?: readonly ModelChoiceRouteLike[];
  readonly unreadableProviders?: readonly string[];
  




  readonly inheritedRoute?: ModelRoute;
  readonly warning?: string;
}





export function formatModelChoiceStatus(view: ModelChoiceStatusView): string {
  const state = view.state;
  const changed =
    state.updatedBy === undefined
      ? "Last change: not recorded."
      : `Last changed by the ${state.updatedBy}${
          state.updatedAt === undefined ? "" : ` at ${state.updatedAt}`
        }.`;
  const lines: string[] = [];
  if (view.mode === "locked") {
    lines.push(
      `Model choice is LOCKED (profile-wide, durable). 0 route(s) unlocked. ${changed}`,
    );
    lines.push(
      "Next step: run list to see the live routes, then unlock to allow every route (all mode), or unlock with explicit routes to allow only those (subset mode).",
    );
  } else if (view.mode === "all") {
    const count =
      view.liveRoutes === undefined ? undefined : view.liveRoutes.length;
    const countText =
      count === undefined
        ? "live route count unavailable (the catalog could not be read)"
        : `${count} route(s) unlocked (all live routes allowed)`;
    lines.push(
      `Model choice is UNLOCKED in ALL mode (profile-wide, durable). ${countText}. ${changed}`,
    );
    if (view.liveRoutes !== undefined && view.liveRoutes.length > 0) {
      lines.push(`Unlocked: ${routeListText(view.liveRoutes)}`);
    }
    lines.push(
      "To widen or refresh: a bare unlock keeps ALL mode and rewrites the settings row from the live catalog; unlock with explicit routes switches to SUBSET. Run list for the per-route marks; run lock to relock.",
    );
  } else {
    const classification =
      view.liveRoutes === undefined
        ? undefined
        : classifyChosenRoutes(
            view.chosen,
            view.liveRoutes,
            view.unreadableProviders ?? [],
          );
    const unlockedCount =
      classification === undefined
        ? "an unknown number of"
        : `${classification.live.length} of ${view.chosen.length}`;
    lines.push(
      `Model choice is UNLOCKED in SUBSET mode (profile-wide, durable). ${unlockedCount} chosen route(s) unlocked. ${changed}`,
    );
    lines.push(`Chosen: ${routeListText(view.chosen)}`);
    if (classification !== undefined && classification.missing.length > 0) {
      lines.push(
        `Missing from the live catalog: ${routeListText(classification.missing)}`,
      );
    }
    if (classification !== undefined && classification.unverified.length > 0) {
      lines.push(
        `Unverified (provider list could not be read): ${routeListText(classification.unverified)}`,
      );
    }
    lines.push(
      "To widen: a bare unlock switches to ALL live routes; unlock with more explicit routes extends the SUBSET. Run list for the per-route marks; run lock to relock.",
    );
  }
  
  
  
  
  if (view.inheritedRoute !== undefined && view.liveRoutes !== undefined) {
    const inherited = classifyChosenRoutes(
      [view.inheritedRoute],
      view.liveRoutes,
      view.unreadableProviders ?? [],
    );
    if (inherited.missing.length > 0) {
      const label = routeLabel(view.inheritedRoute);
      lines.push(
        `Inherited route "${label}" is no longer available. Unlock a listed route and start a new chat to use it.`,
      );
    }
  }
  if (view.warning !== undefined && view.warning !== "") {
    lines.push(`Warning: ${view.warning}`);
  }
  return lines.join("\n");
}

const UNAVAILABLE_CATALOG_TEXT =
  "The model catalog is unavailable on this host, so no routes can be listed. Nothing was guessed and no model was invented. Next step: check that the active profile has at least one model provider mounted (or start a new chat if the host was still starting), then run list again.";






export function formatModelChoiceList(
  catalog: ModelChoiceCatalogView,
  inheritedRoute: ModelRoute | undefined,
  mode: ModelChoiceMode,
  chosenRoutes: readonly ModelChoiceRouteLike[] = [],
  warning?: string,
): { readonly text: string; readonly ok: boolean } {
  const warningLine =
    warning === undefined || warning === "" ? "" : `\nWarning: ${warning}`;
  if (catalog.kind === "unavailable") {
    return {
      ok: false,
      text: `${UNAVAILABLE_CATALOG_TEXT}\nModel choice is currently ${modeLabel(mode)}.${warningLine}`,
    };
  }
  const lines: string[] = [];
  lines.push(
    `Model routes on the active profile (${catalog.routes.length}) — model choice: ${mode.toUpperCase()}:`,
  );
  if (catalog.routes.length === 0) {
    lines.push("- (no provider/model routes are reported)");
  }
  let inheritedListed = false;
  for (const route of catalog.routes) {
    const marked =
      inheritedRoute !== undefined && sameRoute(route, inheritedRoute);
    if (marked) inheritedListed = true;
    const unlocked =
      mode === "all" ||
      (mode === "subset" &&
        chosenRoutes.some((chosen) => sameRoute(chosen, route)));
    lines.push(
      `- ${route.provider}/${route.model}  [${unlocked ? "unlocked" : "locked"}]${
        marked ? "  [inherited route]" : ""
      }`,
    );
  }
  if (mode === "subset") {
    const absent = chosenRoutes.filter(
      (chosen) => !catalog.routes.some((route) => sameRoute(route, chosen)),
    );
    if (absent.length > 0) {
      lines.push(
        "Chosen routes not in the live catalog (still kept in the subset, not unlocked):",
      );
      for (const route of absent) {
        lines.push(`- ${route.provider}/${route.model}`);
      }
    }
  }
  const unreadable = catalog.unreadableProviders ?? [];
  if (unreadable.length > 0) {
    lines.push(
      `Could not read the model list for provider(s): ${unreadable.join(
        ", ",
      )}. Their routes are not shown; nothing was invented.`,
    );
  }
  if (inheritedRoute !== undefined && !inheritedListed) {
    lines.push(
      `The inherited route ${inheritedRoute.provider}/${inheritedRoute.model} is not in this listing (the catalog may have changed).`,
    );
  }
  lines.push(
    `Model choice is currently ${modeLabel(mode)}. Run status for the next step.`,
  );
  return { ok: true, text: `${lines.join("\n")}${warningLine}` };
}


function unlockFailure(
  accessor: ModelChoiceModeAccessor,
  detail: string,
  nextStep: string,
): ModelChoiceActionResult {
  const mode = accessor.mode();
  return {
    ok: false,
    action: "unlock",
    unlocked: accessor.isUnlocked(),
    text: `Model choice is still ${modeLabel(mode)}. ${detail}${
      nextStep === "" ? "" : ` ${nextStep}`
    }`,
    failure: detail,
  };
}





export interface ModelChoiceSyncResult {
  readonly synced: boolean;
  
  readonly reason?: string;
}


function syncResult(
  synced: boolean,
  reason?: string,
): ModelChoiceSyncResult {
  return reason === undefined || reason === ""
    ? { synced }
    : { synced, reason };
}






interface AccessorGate {
  tail: Promise<void>;
  pending: number;
  allSync?: Promise<ModelChoiceSyncResult>;
  subsetSync?: Promise<ModelChoiceSyncResult>;
}

const accessorGates = new WeakMap<object, AccessorGate>();

function gateFor(accessor: ModelChoiceModeAccessor): AccessorGate {
  let gate = accessorGates.get(accessor);
  if (gate === undefined) {
    gate = { tail: Promise.resolve(), pending: 0 };
    accessorGates.set(accessor, gate);
  }
  return gate;
}






function enqueue<T>(gate: AccessorGate, task: () => Promise<T>): Promise<T> {
  gate.pending += 1;
  const previous = gate.tail;
  const run = previous.then(task, task);
  gate.tail = run.then(
    () => undefined,
    () => undefined,
  );
  return run.finally(() => {
    gate.pending -= 1;
  });
}






function startSync(
  deps: ModelChoiceActionDeps,
  kind: "all" | "subset",
  run: () => Promise<ModelChoiceSyncResult>,
): Promise<ModelChoiceSyncResult> {
  const gate = gateFor(deps.accessor);
  const inFlight = kind === "all" ? gate.allSync : gate.subsetSync;
  if (inFlight !== undefined) return inFlight;
  if (gate.pending > 0) {
    return Promise.resolve(
      syncResult(
        false,
        "another model-choice write is in flight in this process; the settings row was not touched",
      ),
    );
  }
  const started = enqueue(gate, run);
  if (kind === "all") gate.allSync = started;
  else gate.subsetSync = started;
  const clear = (): void => {
    if (kind === "all") {
      if (gate.allSync === started) delete gate.allSync;
    } else if (gate.subsetSync === started) {
      delete gate.subsetSync;
    }
  };
  void started.then(clear, clear);
  return started;
}





async function writeAllModeProjection(
  deps: ModelChoiceActionDeps,
  knownCatalog?: ModelChoiceCatalogView,
  actor: ModelChoiceUpdatedBy = "dispatcher",
): Promise<ModelChoiceSyncResult> {
  const { accessor } = deps;
  if (accessor.mode() !== "all") {
    return syncResult(
      false,
      `the stored mode is ${accessor.mode()}, so there is no all-mode projection to write`,
    );
  }
  if (deps.writeSettings === undefined) {
    return syncResult(
      false,
      'the DSH settings service is not mounted (no settings writer is wired); the settings row was not written',
    );
  }
  let catalog = knownCatalog;
  if (catalog === undefined) {
    if (deps.listRoutes === undefined) {
      return syncResult(
        false,
        "no model catalog is wired into this dispatcher; the settings row was not written",
      );
    }
    try {
      catalog = await deps.listRoutes();
    } catch (error) {
      return syncResult(
        false,
        `reading the live model catalog failed: ${errorText(
          error,
        )}; the settings row was not written`,
      );
    }
  }
  if (catalog.kind === "unavailable") {
    return syncResult(
      false,
      "the live model catalog is unavailable; the settings row was not written",
    );
  }
  const checked = normalizeModelChoiceRoutes(catalog.routes);
  if (!checked.ok) {
    return syncResult(
      false,
      `the live catalog returned an unusable route list (${checked.detail}); the settings row was not written`,
    );
  }
  if (checked.routes.length === 0) {
    return syncResult(
      false,
      "the live catalog reports no readable provider/model routes; the settings row was not written",
    );
  }
  const unreadable = catalog.unreadableProviders ?? [];
  
  
  if (accessor.mode() !== "all") {
    return syncResult(
      false,
      `the stored mode changed to ${accessor.mode()} before the all-mode write; the settings row was not overwritten`,
    );
  }
  try {
    await deps.writeSettings(checked.routes);
  } catch (error) {
    return syncResult(
      false,
      isSettingsUnavailableError(error)
        ? `the DSH settings service is unavailable: ${errorText(error)}; the settings row was not written`
        : `writing the DSH settings row failed: ${errorText(
            error,
          )}; the settings row was not written`,
    );
  }
  const notes: string[] = [];
  const modeAfter = accessor.mode();
  if (modeAfter !== "all") {
    notes.push(
      `the stored mode changed to ${modeAfter} during the write; no further writes were made`,
    );
  } else {
    
    
    
    const hash = modelChoiceSettingsHash(checked.routes);
    if (accessor.state().settingsHash !== hash) {
      try {
        await accessor.setMode("all", [], actor, hash);
      } catch (error) {
        notes.push(
          `the settings row was written, but recording its hash in the durable row failed: ${errorText(
            error,
          )}`,
        );
      }
    }
  }
  if (unreadable.length > 0) {
    notes.push(
      `wrote ${checked.routes.length} readable route(s), but provider(s) ${unreadable.join(
        ", ",
      )} could not be read; their routes are not in the settings row`,
    );
  }
  return syncResult(true, notes.length === 0 ? undefined : notes.join("; "));
}












export async function syncAllModeIfActive(
  deps: ModelChoiceActionDeps,
): Promise<ModelChoiceSyncResult> {
  const mode = deps.accessor.mode();
  if (mode !== "all") {
    return syncResult(
      false,
      `the stored mode is ${mode}, so there is no all-mode projection to sync`,
    );
  }
  if (deps.writeSettings === undefined) {
    return syncResult(
      false,
      'the DSH settings service is not mounted (no settings writer is wired); the settings row was not written',
    );
  }
  if (deps.listRoutes === undefined) {
    return syncResult(
      false,
      "no model catalog is wired into this dispatcher; the settings row was not written",
    );
  }
  return startSync(deps, "all", () => writeAllModeProjection(deps));
}





async function relockDeadSubset(
  deps: ModelChoiceActionDeps,
  actor: ModelChoiceUpdatedBy,
  projection: readonly ModelChoiceRouteLike[],
  missing: readonly ModelChoiceRouteLike[],
  plainReason: string,
): Promise<ModelChoiceSyncResult> {
  const { accessor } = deps;
  let projectionNote = "";
  let projectionWritten = false;
  if (projection.length > 0) {
    if (deps.writeSettings === undefined) {
      projectionNote =
        "; the locked visibility projection was not written because no settings writer is wired";
    } else {
      try {
        await deps.writeSettings(projection);
        projectionWritten = true;
        projectionNote = `; wrote ${projection.length} readable live route(s) as a locked visibility projection`;
      } catch (error) {
        projectionNote = `; the locked visibility projection could not be written: ${errorText(
          error,
        )}`;
      }
    }
  }
  if (accessor.mode() !== "subset") {
    return syncResult(
      false,
      `the stored mode changed to ${accessor.mode()} during the projection write; the relock was not applied`,
    );
  }
  
  
  const settingsHash = projectionWritten
    ? modelChoiceSettingsHash(projection)
    : accessor.state().settingsHash;
  try {
    await accessor.setMode("locked", [], actor, settingsHash);
  } catch (error) {
    return syncResult(
      false,
      `${plainReason}; relocking failed: ${errorText(
        error,
      )}; the stored subset is unchanged`,
    );
  }
  const missingNote =
    missing.length === 0
      ? ""
      : ` (missing: ${routeListText(missing, 4)})`;
  return syncResult(
    true,
    `${plainReason}${missingNote}; model choice was relocked${projectionNote}`,
  );
}








async function reconcileSubset(
  deps: ModelChoiceActionDeps,
  actor: ModelChoiceUpdatedBy,
  knownCatalog?: ModelChoiceCatalogView,
): Promise<ModelChoiceSyncResult> {
  const { accessor } = deps;
  if (accessor.mode() !== "subset") {
    return syncResult(
      false,
      `the stored mode is ${accessor.mode()}, so there is no subset projection to sync`,
    );
  }
  if (deps.writeSettings === undefined) {
    return syncResult(
      false,
      'the DSH settings service is not mounted (no settings writer is wired); the stored subset was left untouched',
    );
  }
  if (deps.listRoutes === undefined) {
    return syncResult(
      false,
      "no model catalog is wired into this dispatcher; the stored subset was left untouched",
    );
  }
  const chosenCheck = normalizeModelChoiceRoutes(accessor.routes());
  if (!chosenCheck.ok) {
    return syncResult(
      false,
      `the stored subset is malformed (${chosenCheck.detail}); nothing was changed`,
    );
  }
  const chosen = chosenCheck.routes;
  if (chosen.length === 0) {
    return relockDeadSubset(
      deps,
      actor,
      [],
      [],
      "the stored subset lists no routes",
    );
  }
  let catalog = knownCatalog;
  if (catalog === undefined) {
    try {
      catalog = await deps.listRoutes();
    } catch (error) {
      return syncResult(
        false,
        `reading the live model catalog failed: ${errorText(
          error,
        )}; the stored subset was left untouched`,
      );
    }
  }
  if (catalog.kind === "unavailable") {
    return syncResult(
      false,
      "the live model catalog is unavailable; the stored subset was left untouched",
    );
  }
  const liveCheck = normalizeModelChoiceRoutes(catalog.routes);
  if (!liveCheck.ok) {
    return syncResult(
      false,
      `the live catalog returned an unusable route list (${liveCheck.detail}); the stored subset was left untouched`,
    );
  }
  const classification = classifyChosenRoutes(
    chosen,
    liveCheck.routes,
    catalog.unreadableProviders ?? [],
  );
  if (classification.unverified.length > 0) {
    const providers = [
      ...new Set(
        classification.unverified.map((route) => route.provider.trim()),
      ),
    ];
    return syncResult(
      false,
      `the live catalog could not read provider(s) ${providers.join(
        ", ",
      )}, so chosen route(s) ${routeListText(
        classification.unverified,
        4,
      )} cannot be verified; nothing was changed`,
    );
  }
  if (classification.live.length === 0) {
    return relockDeadSubset(
      deps,
      actor,
      liveCheck.routes,
      classification.missing,
      "no chosen route is present in the live catalog",
    );
  }
  if (classification.missing.length === 0) {
    return syncResult(true);
  }
  if (accessor.mode() !== "subset") {
    return syncResult(
      false,
      `the stored mode changed to ${accessor.mode()} before the subset write; the settings row was not overwritten`,
    );
  }
  try {
    await deps.writeSettings(classification.live);
  } catch (error) {
    return syncResult(
      false,
      isSettingsUnavailableError(error)
        ? `the DSH settings service is unavailable: ${errorText(error)}; the stored subset was left untouched`
        : `writing the DSH settings row failed: ${errorText(
            error,
          )}; the stored subset was left untouched`,
    );
  }
  const driftReason = `${routeListText(
    classification.missing,
    4,
  )} is no longer in the live catalog; the settings row now lists only the ${classification.live.length} live chosen route(s), while state keeps all ${chosen.length} chosen route(s)`;
  
  
  const hash = modelChoiceSettingsHash(classification.live);
  if (accessor.state().settingsHash !== hash) {
    if (accessor.mode() !== "subset") {
      return syncResult(
        true,
        `${driftReason}; the mode changed to ${accessor.mode()} during the write, so the hash was not recorded`,
      );
    }
    try {
      await accessor.setMode("subset", chosen, actor, hash);
    } catch (error) {
      return syncResult(
        true,
        `${driftReason}; the settings row was written, but recording its hash in the durable row failed: ${errorText(
          error,
        )}`,
      );
    }
  }
  return syncResult(true, driftReason);
}





export async function syncSubsetIfActive(
  deps: ModelChoiceActionDeps,
  actor: ModelChoiceUpdatedBy = "human",
): Promise<ModelChoiceSyncResult> {
  const mode = deps.accessor.mode();
  if (mode !== "subset") {
    return syncResult(
      false,
      `the stored mode is ${mode}, so there is no subset projection to sync`,
    );
  }
  if (deps.writeSettings === undefined) {
    return syncResult(
      false,
      'the DSH settings service is not mounted (no settings writer is wired); the stored subset was left untouched',
    );
  }
  if (deps.listRoutes === undefined) {
    return syncResult(
      false,
      "no model catalog is wired into this dispatcher; the stored subset was left untouched",
    );
  }
  return startSync(deps, "subset", () => reconcileSubset(deps, actor));
}


type DisplayCatalog =
  | {
      readonly kind: "listed";
      readonly routes: readonly ModelChoiceRouteLike[];
      readonly unreadableProviders: readonly string[];
    }
  | { readonly kind: "unavailable"; readonly detail: string };

async function readCatalogForDisplay(
  deps: ModelChoiceActionDeps,
): Promise<DisplayCatalog> {
  if (deps.listRoutes === undefined) {
    return {
      kind: "unavailable",
      detail: "no model catalog is wired into this dispatcher",
    };
  }
  let catalog: ModelChoiceCatalogView;
  try {
    catalog = await deps.listRoutes();
  } catch (error) {
    return {
      kind: "unavailable",
      detail: `the model catalog could not be read: ${errorText(error)}`,
    };
  }
  if (catalog.kind === "unavailable") {
    return {
      kind: "unavailable",
      detail: "the live model catalog is unavailable",
    };
  }
  return {
    kind: "listed",
    routes: catalog.routes,
    unreadableProviders: catalog.unreadableProviders ?? [],
  };
}


function warningText(reasons: readonly (string | undefined)[]): string | undefined {
  const unique = [
    ...new Set(reasons.filter((reason): reason is string => reason !== undefined && reason !== "")),
  ];
  return unique.length === 0 ? undefined : unique.join(" ");
}





async function syncForDisplay(
  deps: ModelChoiceActionDeps,
  actor: ModelChoiceUpdatedBy,
): Promise<{ readonly mode: ModelChoiceMode; readonly warning?: string }> {
  const modeBefore = deps.accessor.mode();
  const reasons: Array<string | undefined> = [];
  if (modeBefore === "all") {
    reasons.push((await syncAllModeIfActive(deps)).reason);
  }
  let mode = deps.accessor.mode();
  if (mode === "subset") {
    reasons.push((await syncSubsetIfActive(deps, actor)).reason);
    mode = deps.accessor.mode();
  }
  const warning = warningText(reasons);
  return {
    mode,
    ...(warning === undefined ? {} : { warning }),
  };
}


type DerivedAllRoutes =
  | {
      readonly ok: true;
      readonly routes: readonly ModelChoiceRouteLike[];
      readonly unreadableProviders: readonly string[];
      readonly duplicates: number;
    }
  | { readonly ok: false; readonly detail: string; readonly nextStep: string };






async function deriveAllRoutesForWrite(
  deps: ModelChoiceActionDeps,
): Promise<DerivedAllRoutes> {
  if (deps.listRoutes === undefined) {
    return {
      ok: false,
      detail: "No model catalog is wired into this dispatcher, so no allowed routes could be derived.",
      nextStep: "This is a wiring bug: report it to the operator.",
    };
  }
  let catalog: ModelChoiceCatalogView;
  try {
    catalog = await deps.listRoutes();
  } catch (error) {
    return {
      ok: false,
      detail: "Reading the active profile's model catalog failed: " + errorText(error) + ".",
      nextStep: "Fix the profile's model providers (or start a new chat if the host was still starting), then run unlock again.",
    };
  }
  if (catalog.kind === "unavailable") {
    return {
      ok: false,
      detail: "The active profile's model catalog could not be read, so no allowed routes could be derived.",
      nextStep: "Fix the profile's model providers (or start a new chat if the host was still starting), then run unlock again.",
    };
  }
  const checked = normalizeModelChoiceRoutes(catalog.routes);
  if (!checked.ok) {
    return {
      ok: false,
      detail: "The active profile's model catalog returned an unusable route list: " + checked.detail + ".",
      nextStep: "Repair the profile's model catalog, then run unlock again.",
    };
  }
  if (checked.routes.length === 0) {
    return {
      ok: false,
      detail: "The active profile lists no readable provider/model routes, and DSH refuses an empty allowlist when model selection is enabled.",
      nextStep: "Add a provider/model to this profile, then run unlock again.",
    };
  }
  return {
    ok: true,
    routes: checked.routes,
    unreadableProviders: catalog.unreadableProviders ?? [],
    duplicates: checked.duplicates,
  };
}






async function unlockAll(
  actor: ModelChoiceUpdatedBy,
  deps: ModelChoiceActionDeps,
): Promise<ModelChoiceActionResult> {
  const { accessor } = deps;
  if (deps.listRoutes === undefined) {
    return unlockFailure(
      accessor,
      "No model catalog is wired into this dispatcher, so no allowed routes could be derived and nothing was written. This is a wiring bug: report it to the operator.",
      "",
    );
  }
  if (deps.writeSettings === undefined) {
    return unlockFailure(
      accessor,
      'No settings writer is wired, so the profile settings entry "subagent-model-selection-settings" could not be written. Nothing was changed. This is a wiring bug: report it to the operator.',
      "",
    );
  }
  const initial = await deriveAllRoutesForWrite(deps);
  if (!initial.ok) {
    return unlockFailure(
      accessor,
      initial.detail + " Nothing was written.",
      initial.nextStep,
    );
  }
  
  
  
  const final = await deriveAllRoutesForWrite(deps);
  if (!final.ok) {
    return unlockFailure(
      accessor,
      "The live catalog changed before the settings write, so nothing was written. " + final.detail,
      final.nextStep,
    );
  }
  const routes = final.routes;
  const unreadable = final.unreadableProviders;
  const duplicateNote =
    final.duplicates === 0
      ? ""
      : " (collapsed " + final.duplicates + " duplicate route(s) before writing)";
  
  
  
  const priorMode = accessor.mode();
  if (priorMode === "all") {
    const sync = await writeAllModeProjection(
      deps,
      { kind: "listed", routes, unreadableProviders: unreadable },
      actor,
    );
    if (!sync.synced) {
      if (accessor.mode() !== "all") {
        return unlockFailure(
          accessor,
          `The stored mode changed to ${accessor.mode()} during this unlock, so the all-mode write was abandoned. Nothing was unlocked.`,
          "Run status, then retry the unlock you actually want.",
        );
      }
      return unlockFailure(
        accessor,
        `The all-mode projection could not be written: ${
          sync.reason ?? "unknown settings failure"
        }. Nothing was unlocked.`,
        "Make the profile writable (or repair the settings service), then run unlock again.",
      );
    }
  } else {
    try {
      await deps.writeSettings(routes);
    } catch (error) {
      return unlockFailure(
        accessor,
        `Writing the profile settings entry "subagent-model-selection-settings" failed: ${errorText(
          error,
        )}. Nothing was unlocked.`,
        "Make the profile writable (or repair the settings service), then run unlock again.",
      );
    }
  }
  const settingsHash = modelChoiceSettingsHash(routes);
  try {
    await accessor.setMode("all", [], actor, settingsHash);
  } catch (error) {
    return {
      ok: false,
      action: "unlock",
      unlocked: accessor.isUnlocked(),
      text:
        `The settings entry "subagent-model-selection-settings" now allows ${routes.length} route(s), but the durable mode row could not be updated: ${errorText(
          error,
        )}. Model choice still reads ${modeLabel(
          accessor.mode(),
        )} in this process. Run unlock again to retry the mode write; the settings entry is already in place.`,
      failure: errorText(error),
    };
  }
  const partialNote =
    unreadable.length === 0
      ? ""
      : ` Provider(s) ${unreadable.join(
          ", ",
        )} could not be read, so their routes are not in the allowed list; run list again after repairing them.`;
  return {
    ok: true,
    action: "unlock",
    unlocked: true,
    text:
      `Model choice is UNLOCKED in ALL mode (profile-wide, durable). Wrote profile settings entry "subagent-model-selection-settings": enabled, with all ${routes.length} readable route(s) on the active profile as the allowed list${duplicateNote}.${partialNote}\n` +
      "This changes the profile-wide settings for NEW top-level sessions: DSH samples the allowlist when a top-level session is created, not when an existing one runs.\n" +
      "The current session's own frozen DSH allowlist may stay narrow: this chat and every already-created dispatcher keep the policy they were created with, and that is expected, not a failure.\n" +
      "To use a newly unlocked route now, start a fresh dispatcher with spawn_dispatcher, or open a new chat and activate the dispatcher there. Run list to see the routes; run lock to relock.",
  };
}


type RevalidatedChosenRoutes =
  | {
      readonly ok: true;
      readonly routes: readonly ModelChoiceRouteLike[];
      readonly dropped: readonly ModelChoiceRouteLike[];
    }
  | { readonly ok: false; readonly detail: string; readonly nextStep: string };








async function revalidateChosenRoutes(
  deps: ModelChoiceActionDeps,
  chosen: readonly ModelChoiceRouteLike[],
): Promise<RevalidatedChosenRoutes> {
  if (deps.listRoutes === undefined) {
    return {
      ok: false,
      detail: "No model catalog is wired into this dispatcher, so the chosen routes could not be re-verified.",
      nextStep: "This is a wiring bug: report it to the operator.",
    };
  }
  let catalog: ModelChoiceCatalogView;
  try {
    catalog = await deps.listRoutes();
  } catch (error) {
    return {
      ok: false,
      detail: "Reading the active profile's model catalog failed: " + errorText(error) + ".",
      nextStep: "Fix the profile's model providers, then run unlock again.",
    };
  }
  if (catalog.kind === "unavailable") {
    return {
      ok: false,
      detail: "The active profile's model catalog could not be read, so the chosen routes could not be re-verified.",
      nextStep: "Fix the profile's model providers, then run unlock again.",
    };
  }
  const liveCheck = normalizeModelChoiceRoutes(catalog.routes);
  if (!liveCheck.ok) {
    return {
      ok: false,
      detail: "The active profile's model catalog returned an unusable route list: " + liveCheck.detail + ".",
      nextStep: "Repair the profile's model catalog, then run unlock again.",
    };
  }
  const liveRoutes = liveCheck.routes;
  const unreadableSet = new Set(
    (catalog.unreadableProviders ?? []).map((provider) =>
      provider.trim().toLowerCase(),
    ),
  );
  const routes: ModelChoiceRouteLike[] = [];
  const dropped: ModelChoiceRouteLike[] = [];
  for (const route of chosen) {
    const match = liveRoutes.find((candidate) => sameRoute(candidate, route));
    if (match !== undefined) {
      routes.push({ provider: match.provider, model: match.model });
      continue;
    }
    if (unreadableSet.has(route.provider.trim().toLowerCase())) {
      return {
        ok: false,
        detail: "The route \"" + routeLabel(route) + "\" cannot be verified: the live catalog could not read provider \"" + route.provider.trim() + "\"'s model list.",
        nextStep: "Repair that provider (or start a new chat if the host was still starting), run list again, then retry the unlock.",
      };
    }
    dropped.push(route);
  }
  if (routes.length === 0) {
    return {
      ok: false,
      detail: "None of the chosen route(s) is in the live model catalog any more, and DSH refuses an enabled allowlist with no routes.",
      nextStep: "Run list, then pass only routes that are still live.",
    };
  }
  return { ok: true, routes, dropped };
}


async function unlockSubset(
  actor: ModelChoiceUpdatedBy,
  deps: ModelChoiceActionDeps,
  requested: readonly ModelChoiceRouteLike[],
): Promise<ModelChoiceActionResult> {
  const { accessor } = deps;
  if (requested.length === 0) {
    return unlockFailure(
      accessor,
      "The explicit route list is empty, and DSH refuses an enabled allowlist with no routes. Nothing was written.",
      "Pass one or more provider/model routes, or omit routes to unlock every route (all mode).",
    );
  }
  if (deps.listRoutes === undefined) {
    return unlockFailure(
      accessor,
      "No model catalog is wired into this dispatcher, so the chosen routes could not be validated and nothing was written. This is a wiring bug: report it to the operator.",
      "",
    );
  }
  if (deps.writeSettings === undefined) {
    return unlockFailure(
      accessor,
      'No settings writer is wired, so the profile settings entry "subagent-model-selection-settings" could not be written. Nothing was changed. This is a wiring bug: report it to the operator.',
      "",
    );
  }
  const checked = normalizeModelChoiceRoutes(requested);
  if (!checked.ok) {
    return unlockFailure(
      accessor,
      `The explicit route list is unusable: ${checked.detail}. Nothing was written. Valid routes are provider/model pairs as list shows them.`,
      "Run list, then pass each route exactly as provider/model.",
    );
  }
  if (checked.routes.length === 0) {
    return unlockFailure(
      accessor,
      "The explicit route list is empty, and DSH refuses an enabled allowlist with no routes. Nothing was written.",
      "Pass one or more provider/model routes, or omit routes to unlock every route (all mode).",
    );
  }
  let catalog: ModelChoiceCatalogView;
  try {
    catalog = await deps.listRoutes();
  } catch (error) {
    return unlockFailure(
      accessor,
      `Reading the active profile's model catalog failed: ${errorText(
        error,
      )}. Nothing was written.`,
      "Fix the profile's model providers, then run unlock again.",
    );
  }
  if (catalog.kind === "unavailable") {
    return unlockFailure(
      accessor,
      "The active profile's model catalog could not be read, so the chosen routes could not be validated. Nothing was written.",
      "Fix the profile's model providers, then run unlock again.",
    );
  }
  const liveCheck = normalizeModelChoiceRoutes(catalog.routes);
  if (!liveCheck.ok) {
    return unlockFailure(
      accessor,
      `The active profile's model catalog returned an unusable route list: ${liveCheck.detail}. Nothing was written.`,
      "Repair the profile's model catalog, then run unlock again.",
    );
  }
  const liveRoutes = liveCheck.routes;
  const unreadable = catalog.unreadableProviders ?? [];
  const unreadableSet = new Set(
    unreadable.map((provider) => provider.trim().toLowerCase()),
  );
  const canonical = new Map<string, ModelChoiceRouteLike>();
  for (const route of checked.routes) {
    const match = liveRoutes.find((candidate) => sameRoute(candidate, route));
    if (match !== undefined) {
      canonical.set(
        JSON.stringify([
          match.provider.trim().toLowerCase(),
          match.model.trim().toLowerCase(),
        ]),
        { provider: match.provider, model: match.model },
      );
      continue;
    }
    if (unreadableSet.has(route.provider.trim().toLowerCase())) {
      return unlockFailure(
        accessor,
        `The route "${routeLabel(
          route,
        )}" cannot be verified: the live catalog could not read provider "${route.provider.trim()}"'s model list. Nothing was written.`,
        "Repair that provider (or start a new chat if the host was still starting), run list again, then retry the unlock.",
      );
    }
    const example = liveRoutes[0];
    const shape =
      example === undefined
        ? "the live catalog currently lists no routes"
        : `valid routes look like "${routeLabel(example)}"`;
    return unlockFailure(
      accessor,
      `The route "${routeLabel(
        route,
      )}" is not in the live model catalog, so it cannot be unlocked. Valid routes are provider/model pairs exactly as list shows them (${shape}). Nothing was written.`,
      "Run list, then pass only routes from that listing.",
    );
  }
  const chosen = [...canonical.values()];
  if (chosen.length === 0) {
    return unlockFailure(
      accessor,
      "The explicit route list is empty after validation. Nothing was written.",
      "Pass at least one provider/model route.",
    );
  }
  
  
  
  const finalCheck = await revalidateChosenRoutes(deps, chosen);
  if (!finalCheck.ok) {
    return unlockFailure(
      accessor,
      "The live catalog changed before the settings write, so nothing was unlocked. " + finalCheck.detail,
      finalCheck.nextStep,
    );
  }
  const written = finalCheck.routes;
  const changedNote =
    finalCheck.dropped.length === 0
      ? ""
      : " The live catalog changed during the unlock: " + routeListText(finalCheck.dropped, 4) + " is no longer listed; the settings row allows the " + written.length + " live chosen route(s), while state keeps all " + chosen.length + " chosen route(s).";
  try {
    await deps.writeSettings(written);
  } catch (error) {
    return unlockFailure(
      accessor,
      `Writing the profile settings entry "subagent-model-selection-settings" failed: ${errorText(
        error,
      )}. Nothing was unlocked.`,
      "Make the profile writable (or repair the settings service), then run unlock again.",
    );
  }
  const settingsHash = modelChoiceSettingsHash(written);
  try {
    
    
    
    await accessor.setMode("subset", chosen, actor, settingsHash);
  } catch (error) {
    return {
      ok: false,
      action: "unlock",
      unlocked: accessor.isUnlocked(),
      text:
        `The settings entry "subagent-model-selection-settings" now allows the ${written.length} chosen route(s), but the durable mode row could not be updated: ${errorText(
          error,
        )}. Model choice still reads ${modeLabel(
          accessor.mode(),
        )} in this process. Run unlock again to retry the mode write; the settings entry is already in place.`,
      failure: errorText(error),
    };
  }
  return {
    ok: true,
    action: "unlock",
    unlocked: true,
    text:
      `Model choice is UNLOCKED in SUBSET mode (profile-wide, durable). Wrote profile settings entry "subagent-model-selection-settings": enabled, with exactly ${written.length} chosen route(s) as the allowed list: ${routeListText(
        written,
      )}.${changedNote}\n` +
      "The durable subset keeps every chosen route even if a route later disappears from the live catalog; run list to see the missing ones.\n" +
      "This changes the profile-wide settings for NEW top-level sessions: DSH samples the allowlist when a top-level session is created, not when an existing one runs.\n" +
      "The current session's own frozen DSH allowlist may stay narrow: this chat and every already-created dispatcher keep the policy they were created with, and that is expected, not a failure.\n" +
      "To use a newly unlocked route now, start a fresh dispatcher with spawn_dispatcher, or open a new chat and activate the dispatcher there. Run list to see the routes; run lock to relock.",
  };
}


async function unlock(
  actor: ModelChoiceUpdatedBy,
  deps: ModelChoiceActionDeps,
  request: ModelChoiceActionRequest,
): Promise<ModelChoiceActionResult> {
  const gate = gateFor(deps.accessor);
  return enqueue(gate, () =>
    request.routes === undefined
      ? unlockAll(actor, deps)
      : unlockSubset(actor, deps, request.routes),
  );
}


async function lock(
  actor: ModelChoiceUpdatedBy,
  deps: ModelChoiceActionDeps,
): Promise<ModelChoiceActionResult> {
  const { accessor } = deps;
  const gate = gateFor(accessor);
  return enqueue(gate, async (): Promise<ModelChoiceActionResult> => {
    
    
    const settingsHash = accessor.state().settingsHash;
    try {
      await accessor.setMode("locked", [], actor, settingsHash);
    } catch (error) {
      return {
        ok: false,
        action: "lock",
        unlocked: accessor.isUnlocked(),
        text:
          `Model choice was NOT relocked; it still reads ${modeLabel(
            accessor.mode(),
          )}. Writing the durable mode row failed: ${errorText(
            error,
          )}. Next step: retry lock; the previous state is unchanged.`,
        failure: errorText(error),
      };
    }
    return {
      ok: true,
      action: "lock",
      unlocked: false,
      text:
        "Model choice is LOCKED. This is profile-wide durable state: one row every dispatcher session reads, and a restart reads it again. The all-model list stays available, but selection is blocked: explicit provider/model/reasoning_effort (workers) and model/worker_model (spawn_dispatcher) are refused. The DSH settings entry is NOT cleared, so it stays enabled for a future unlock; new top-level sessions may still receive that allowlist, yet delegated explicit selection stays blocked by this lock. Sessions that already froze an allowlist keep it. Next step: run list to see the routes; run unlock to reverse this.",
    };
  });
}





export async function runModelChoiceAction(
  action: ModelChoiceActionName,
  actor: ModelChoiceUpdatedBy,
  deps: ModelChoiceActionDeps,
  request: ModelChoiceActionRequest = {},
): Promise<ModelChoiceActionResult> {
  const { accessor } = deps;
  if (action === "status") {
    
    
    
    await accessor.refresh();
    const synced = await syncForDisplay(deps, actor);
    const mode = accessor.mode();
    const state = accessor.state();
    const inherited =
      deps.inheritedRoute === undefined ? undefined : deps.inheritedRoute();
    let liveRoutes: readonly ModelChoiceRouteLike[] | undefined;
    let unreadableProviders: readonly string[] = [];
    let catalogWarning: string | undefined;
    if (mode !== "locked") {
      const catalog = await readCatalogForDisplay(deps);
      if (catalog.kind === "listed") {
        liveRoutes = catalog.routes;
        unreadableProviders = catalog.unreadableProviders;
      } else {
        catalogWarning = catalog.detail;
      }
    } else if (inherited !== undefined && deps.listRoutes !== undefined) {
      
      
      
      
      
      const catalog = await readCatalogForDisplay(deps);
      if (catalog.kind === "listed") {
        liveRoutes = catalog.routes;
        unreadableProviders = catalog.unreadableProviders;
      }
    }
    const warning = warningText([synced.warning, catalogWarning]);
    return {
      ok: true,
      action,
      unlocked: accessor.isUnlocked(),
      text: formatModelChoiceStatus({
        mode,
        state,
        chosen: mode === "subset" ? accessor.routes() : [],
        ...(liveRoutes === undefined ? {} : { liveRoutes }),
        ...(unreadableProviders.length === 0 ? {} : { unreadableProviders }),
        ...(inherited === undefined ? {} : { inheritedRoute: inherited }),
        ...(warning === undefined ? {} : { warning }),
      }),
    };
  }
  if (action === "list") {
    await accessor.refresh();
    const synced = await syncForDisplay(deps, actor);
    const mode = accessor.mode();
    if (deps.listRoutes === undefined) {
      const copy = formatModelChoiceList(
        { kind: "unavailable" },
        undefined,
        mode,
        mode === "subset" ? accessor.routes() : [],
        synced.warning,
      );
      return {
        ok: false,
        action,
        unlocked: accessor.isUnlocked(),
        text: copy.text,
      };
    }
    let catalog: ModelChoiceCatalogView;
    try {
      catalog = await deps.listRoutes();
    } catch (error) {
      const warning = warningText([
        synced.warning,
        `the model catalog could not be read: ${errorText(error)}`,
      ]);
      return {
        ok: false,
        action,
        unlocked: accessor.isUnlocked(),
        text:
          `The model catalog could not be read: ${errorText(
            error,
          )}. No routes can be listed and nothing was invented. Next step: check the active profile's providers, then run list again.${
            warning === undefined ? "" : `\nWarning: ${warning}`
          }`,
        failure: errorText(error),
      };
    }
    const inherited =
      deps.inheritedRoute === undefined ? undefined : deps.inheritedRoute();
    const copy = formatModelChoiceList(
      catalog,
      inherited,
      mode,
      mode === "subset" ? accessor.routes() : [],
      synced.warning,
    );
    return {
      ok: copy.ok,
      action,
      unlocked: accessor.isUnlocked(),
      text: copy.text,
    };
  }
  if (action === "unlock") return unlock(actor, deps, request);
  return lock(actor, deps);
}
