/**
 * The ONE model-choice action surface, shared by the agent tool
 * `model_choice` and the human slash command `/model-choice`.
 *
 * Four actions, one implementation:
 *
 * - `status` — the profile-wide mode (locked / all / subset), the chosen
 *   routes, the durable audit fields, and the exact next step. It also runs
 *   the live projection sync first, because a status call is a cheap moment
 *   to heal a stale settings row.
 * - `list` — every provider/model route on the ACTIVE profile, read through
 *   the injected catalog seam (the adapter passes `deriveModelCatalog(ctx.llm)`).
 *   Each route is marked `[unlocked]` for all mode or for subset membership;
 *   the inherited route is marked separately. No hardcoded pair, no invented
 *   models: an unreadable catalog is reported, never filled in.
 * - `unlock` — two shapes, one ordering rule:
 *     - no `request.routes`: derive EVERY live route, write the settings
 *       row, await success, THEN `setMode("all", [], actor)`. The list is a
 *       projection of the live catalog, never copied into plugin state.
 *     - explicit `request.routes`: validate every route against the live
 *       catalog (case-insensitive canonical match), write EXACTLY those
 *       routes, await success, THEN `setMode("subset", chosen, actor)`.
 *   An explicit empty list, an unknown route, a route owned by an unreadable
 *   provider, or a settings failure writes nothing and leaves the prior mode
 *   untouched.
 * - `lock` — `setMode("locked", [], actor)`; the DSH settings row is left
 *   alone.
 *
 * Live sync:
 *
 * - `syncAllModeIfActive(deps)` is the hook-facing, reentrant, bounded
 *   projection repair. It checks the stored mode IMMEDIATELY; only all mode
 *   derives the live catalog and writes it. The mode is re-checked immediately
 *   before the write, so a concurrent switch to subset is never overwritten.
 *   It never throws and never blocks on settings absence: the caller gets
 *   `{ synced, reason? }` to log.
 * - `syncSubsetIfActive(deps, actor?)` keeps a subset honest without dropping
 *   the user's chosen list: the durable subset keeps every chosen route,
 *   while the settings row is projected to only the chosen routes that are
 *   live. If none is live, it relocks with a plain reason and (when the live
 *   catalog has readable routes) writes those as a locked visibility
 *   projection so a new session never samples only dead routes.
 *
 * Concurrency: every settings/state write pair for one accessor is serialized
 * through an in-process queue keyed by the accessor instance, so two
 * dispatchers cannot interleave a settings write with the mode flip. Sync uses
 * the same gate but is non-blocking: it coalesces an in-flight sync and skips
 * (with a reason) when another model-choice write owns the gate.
 *
 * The module owns copy and ordering only. It keeps no store of its own: the
 * durable row belongs to `src/core/model-choice.ts`, the catalog to the
 * adapter, and the settings write to the adapter's settings seam. Every seam
 * is injected so tests never touch DSH.
 */

import { createHash } from "node:crypto";

import type { ModelRoute } from "./types.js";
import type {
  ModelChoiceAccessor,
  ModelChoiceMode as ModelChoiceModeType,
  ModelChoiceRoute,
  ModelChoiceState,
  ModelChoiceUpdatedBy,
} from "./model-choice.js";

/** The four actions, in the order the tool and command describe them. */
export const MODEL_CHOICE_ACTIONS = [
  "status",
  "list",
  "unlock",
  "lock",
] as const;

export type ModelChoiceActionName = (typeof MODEL_CHOICE_ACTIONS)[number];

/** Exact tool refusal for an action outside {@link MODEL_CHOICE_ACTIONS}. */
export const MODEL_CHOICE_USAGE =
  'Use the model_choice action "status" (default), "list", "unlock", or ' +
  '"lock". Nothing was changed.';

/** Exact human refusal for the same action on `/model-choice`. */
export const MODEL_CHOICE_COMMAND_USAGE =
  'Use /model-choice with "status" (default), "list", "unlock", or "lock". ' +
  "Nothing was changed.";

/** The two ways to lift the lock; every explicit-selection refusal names both. */
export const MODEL_CHOICE_UNLOCK_COMMANDS =
  "a human runs /model-choice unlock; a dispatcher calls model_choice with action unlock";

/** Normalize one raw action value. `undefined`, null and empty mean status. */
export function parseModelChoiceAction(
  raw: unknown,
): ModelChoiceActionName | null {
  if (raw === undefined || raw === null) return "status";
  if (typeof raw !== "string") return null;
  const tokens = raw.trim().split(/\s+/).filter((token) => token !== "");
  if (tokens.length === 0) return "status";
  // One token only: "/model-choice unlock extra" is a usage error, not an
  // unlock, so a typo can never write profile settings by accident.
  if (tokens.length > 1) return null;
  const token = tokens[0]!.toLowerCase();
  return (MODEL_CHOICE_ACTIONS as readonly string[]).includes(token)
    ? (token as ModelChoiceActionName)
    : null;
}

/** One route on the active profile; exactly the two fields DSH persists. */
export type ModelChoiceRouteLike = ModelChoiceRoute;

/** The core accessor surface, aliased so this module owns no second shape. */
export type ModelChoiceModeAccessor = ModelChoiceAccessor;

/** The three durable modes, re-exported from the accessor module. */
export type ModelChoiceMode = ModelChoiceModeType;

/**
 * The catalog seam result. Structurally satisfied by the adapter's
 * `ModelCatalogListing`, so the shared action does not import the adapter.
 */
export type ModelChoiceCatalogView =
  | {
      readonly kind: "listed";
      readonly routes: readonly ModelChoiceRouteLike[];
      readonly unreadableProviders?: readonly string[];
    }
  | { readonly kind: "unavailable" };

/** Seams and state the action reads; the actor is supplied per surface. */
export interface ModelChoiceActionDeps {
  readonly accessor: ModelChoiceModeAccessor;
  /**
   * Derive every provider/model route on the active profile. Absent means the
   * deployment never wired a catalog: list says so, unlock refuses.
   */
  readonly listRoutes?: () => Promise<ModelChoiceCatalogView>;
  /**
   * Write the profile-wide DSH settings entry. Absent means no settings seam:
   * unlock refuses and stays locked; status/list report a visible warning.
   * Must reject on failure.
   */
  readonly writeSettings?: (routes: readonly ModelChoiceRouteLike[]) => Promise<void>;
  /** The session's inherited route, when the host can name it. */
  readonly inheritedRoute?: () => ModelRoute | undefined;
}

/**
 * Optional per-unlock route list. Omitted = all mode; an explicit non-empty
 * list = subset mode; an explicit empty array is refused.
 */
export interface ModelChoiceActionRequest {
  readonly routes?: readonly ModelChoiceRouteLike[];
}

/** Outcome of validating + deduplicating a route list before a settings write. */
export type ModelChoiceRouteCheck =
  | {
      readonly ok: true;
      readonly routes: readonly ModelChoiceRouteLike[];
      /** Exact duplicates collapsed; a deduped count, never a silent loss. */
      readonly duplicates: number;
    }
  | { readonly ok: false; readonly detail: string };

/**
 * Validate and deduplicate a route list before `enabled: true` is written.
 *
 * DSH replaces `allowedModels` wholesale and refuses an enabled selection
 * with an empty allowlist, so the caller must never send an empty, malformed
 * or duplicated array. A duplicate is collapsed (the same route twice is one
 * route, not a refusal); a non-object entry or a blank provider/model is
 * refused by name, and nothing is written.
 */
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

/** The answer both surfaces render; `text` is the whole model/human copy. */
export interface ModelChoiceActionResult {
  readonly ok: boolean;
  readonly action: ModelChoiceActionName;
  readonly text: string;
  /** The mirrored lock state AFTER the call (fail-closed). */
  readonly unlocked: boolean;
  /** The exact seam failure, when `ok` is false because one failed. */
  readonly failure?: string;
}

/** Failure text for an action value outside the enum (agent tool). */
export function modelChoiceUsageText(): string {
  return MODEL_CHOICE_USAGE;
}

/** Failure text for an action value outside the enum (human command). */
export function modelChoiceCommandUsageText(): string {
  return MODEL_CHOICE_COMMAND_USAGE;
}

/** Codepoint comparison, so the hash never depends on the host locale. */
function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

/**
 * Canonical SHA-256 fingerprint of the EXACT routes written to the DSH
 * settings row.
 *
 * This is the cross-module row identity: routes are trimmed, deduplicated,
 * sorted by provider then model (codepoint order), serialized as JSON
 * `[provider, model]` tuples, then hashed. It MUST stay byte-identical to the
 * reconciliation lane's `hashRoutes`, which computes the same fingerprint to
 * decide whether the settings row is still ours. If the encodings diverged, a
 * row written by unlock would look foreign to the next reconcile and would be
 * adopted or rewritten instead of recognized.
 */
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

/** `true` when two routes name the same provider and model. */
function sameRoute(
  left: { readonly provider: string; readonly model: string },
  right: { readonly provider: string; readonly model: string },
): boolean {
  return (
    left.provider.trim().toLowerCase() === right.provider.trim().toLowerCase() &&
    left.model.trim().toLowerCase() === right.model.trim().toLowerCase()
  );
}

/** One `provider/model` label, exactly the shape list prints. */
function routeLabel(route: { readonly provider: string; readonly model: string }): string {
  return `${route.provider}/${route.model}`;
}

/** Join labels, capped so status stays short on large catalogs. */
function routeListText(
  routes: readonly ModelChoiceRouteLike[],
  max = 8,
): string {
  if (routes.length === 0) return "(none)";
  const shown = routes.slice(0, max).map(routeLabel);
  const rest = routes.length - shown.length;
  return rest > 0 ? `${shown.join(", ")} (+ ${rest} more)` : shown.join(", ");
}

/** Human phrase for the durable mode. */
function modeLabel(mode: ModelChoiceMode): string {
  if (mode === "all") return "UNLOCKED in ALL mode";
  if (mode === "subset") return "UNLOCKED in SUBSET mode";
  return "LOCKED";
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Settings-service absence is classified structurally by the adapter's
 * `settings-unavailable` code, so the core never imports the adapter.
 */
function isSettingsUnavailableError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    (error as { readonly code?: unknown }).code === "settings-unavailable"
  );
}

/** The most a status line can say about a route classification. */
interface ChosenClassification {
  readonly live: readonly ModelChoiceRouteLike[];
  readonly missing: readonly ModelChoiceRouteLike[];
  readonly unverified: readonly ModelChoiceRouteLike[];
}

/**
 * Split chosen routes into live (canonical catalog spelling), missing, and
 * unverified (the route's provider list could not be read, so it is neither
 * proven live nor proven dead; a caller must fail closed on it).
 */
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

/** What status needs; everything optional is honestly absent, never guessed. */
export interface ModelChoiceStatusView {
  readonly mode: ModelChoiceMode;
  readonly state: ModelChoiceState;
  /** The stored chosen routes (subset only). */
  readonly chosen: readonly ModelChoiceRouteLike[];
  /** The live readable routes; undefined when the catalog could not be read. */
  readonly liveRoutes?: readonly ModelChoiceRouteLike[];
  readonly unreadableProviders?: readonly string[];
  /**
   * The invoking session's inherited route, when the host can name it. It is
   * judged only against a readable catalog: with no catalog, status must not
   * claim the route vanished.
   */
  readonly inheritedRoute?: ModelRoute;
  readonly warning?: string;
}

/**
 * Status copy: mode, count, chosen/missing routes, audit fields, next step,
 * and (with a readable catalog) a missing inherited route's fix.
 */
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
  // An inherited route that vanished from the catalog is the one status line
  // that changes what the user can do next: without it they only see a
  // generic pointer. Literal "missing" requires a readable catalog; an
  // unreadable provider stays unverified, never dead.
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

/**
 * List copy: EVERY route, `[unlocked]`/`[locked]` marks, the inherited
 * route marked separately, and every stored subset route absent from the
 * catalog reported instead of silently dropped.
 */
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

/** Failure copy: exact detail plus what to do next. */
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

/**
 * The hook-facing sync result. Deliberately tiny: the prepended
 * `agent/created` listener logs it and never aborts session creation.
 */
export interface ModelChoiceSyncResult {
  readonly synced: boolean;
  /** Short, human/loggable caveat; present on failure and partial success. */
  readonly reason?: string;
}

/** Build a sync result without leaking an `undefined` optional field. */
function syncResult(
  synced: boolean,
  reason?: string,
): ModelChoiceSyncResult {
  return reason === undefined || reason === ""
    ? { synced }
    : { synced, reason };
}

/**
 * The in-process write gate for ONE accessor instance. `tail` serializes
 * explicit unlock/lock actions; `pending` lets sync skip instead of queueing
 * behind a long action; `allSync`/`subsetSync` coalesce duplicate syncs.
 */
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

/**
 * Queue one write sequence behind every earlier write on the same accessor.
 * The tail swallows rejections because a failed task must not break the queue
 * for the next action; the returned promise still rejects to its caller.
 */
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

/**
 * Start a sync only when nothing else owns the gate. Concurrent syncs of the
 * same kind share the first result (bounded work); a sync arriving during an
 * unlock/lock returns immediately with a reason instead of blocking.
 */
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

/**
 * Derive, validate, re-check the mode, then write the live catalog as the
 * all-mode projection. Runs INSIDE the accessor gate.
 */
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
  // Requirement: never overwrite a projection that belongs to a newer mode.
  // Check IMMEDIATELY before the write; this is the last synchronous gate.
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
    // Record the fingerprint of the row we just wrote. Only when it differs:
    // an unchanged catalog must not rewrite the audit fields on every new
    // session. Never overwrite a newer mode with this same-mode hash update.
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

/**
 * Live all-mode projection repair. Safe to call from a prepended
 * `agent/created` listener: it reads the stored mode synchronously first,
 * returns without I/O for any other mode, never throws, never blocks on a
 * missing settings service, and skips (with a reason) while another
 * model-choice write is in flight.
 *
 * Only all mode writes: subset and locked are never overwritten. The mode is
 * re-read immediately before the settings write and the write is abandoned if
 * it is no longer `all`.
 */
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

/**
 * Relock a subset whose chosen routes are all gone, optionally writing the
 * readable live routes as a locked visibility projection first.
 */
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
  // If we wrote the locked visibility projection, its hash is the new row
  // fingerprint; otherwise the untouched row's old hash is still current.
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

/**
 * Reconcile a subset with the live catalog: state keeps every chosen route,
 * the settings row gets only the chosen routes that are live. If none is
 * live, relock with a plain reason (and repair the row to live routes when
 * the catalog still has some) so a new session never samples dead routes.
 * Runs INSIDE the accessor gate.
 */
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
  // Record the fingerprint of the row we just wrote. State keeps ALL chosen
  // routes; only the hash moves to the projection.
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

/**
 * Live subset projection repair: keeps the user's chosen list in state while
 * projecting only the live chosen routes to the settings row. Never throws.
 */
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

/** One catalog read for display, with the failure text kept honest. */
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

/** Deduplicate warning sentences so two seams do not repeat one failure. */
function warningText(reasons: readonly (string | undefined)[]): string | undefined {
  const unique = [
    ...new Set(reasons.filter((reason): reason is string => reason !== undefined && reason !== "")),
  ];
  return unique.length === 0 ? undefined : unique.join(" ");
}

/**
 * Run the live projection sync that belongs to `mode` and return the reasons
 * worth showing. Never throws: sync failures are warnings on status/list.
 */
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

/** A validated live catalog for an unlock-all write, or the refusal copy. */
type DerivedAllRoutes =
  | {
      readonly ok: true;
      readonly routes: readonly ModelChoiceRouteLike[];
      readonly unreadableProviders: readonly string[];
      readonly duplicates: number;
    }
  | { readonly ok: false; readonly detail: string; readonly nextStep: string };

/**
 * Read and validate the live catalog for an all-mode unlock. Called twice:
 * once for the early refusal, then again IMMEDIATELY before the settings
 * write, so a catalog that changed during validation is never written stale.
 */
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

/**
 * Derive every live route, re-derive it immediately before the write, write
 * exactly those routes, then set all mode with their exact fingerprint. The
 * all route list is never stored in state.
 */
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
  // Re-derive IMMEDIATELY before the write. The first read only decides the
  // early refusal; the write and the recorded fingerprint must describe the
  // catalog as it is now, not the generation that was validated moments ago.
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
  // The required ordering: all-mode sync runs BEFORE the unlock write. It is
  // the in-gate variant on purpose: the public sync would skip the gate and
  // report "busy", which is useless inside an action that already owns it.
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

/** Chosen routes still live at the moment of the write. */
type RevalidatedChosenRoutes =
  | {
      readonly ok: true;
      readonly routes: readonly ModelChoiceRouteLike[];
      readonly dropped: readonly ModelChoiceRouteLike[];
    }
  | { readonly ok: false; readonly detail: string; readonly nextStep: string };

/**
 * Re-read the live catalog and keep only the chosen routes it lists as live
 * RIGHT NOW. Called immediately before the subset settings write so the row
 * and its fingerprint describe the same catalog generation. An unreadable
 * provider fails closed; a chosen route that vanished is dropped from the
 * write; zero surviving routes is a refusal, never an enabled-empty write.
 */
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

/** Validate an explicit subset list against the live catalog and write it. */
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
  // Re-validate IMMEDIATELY before the write: the catalog may have changed
  // since the validation above. Write only the chosen routes live right now;
  // the durable subset and its fingerprint describe exactly that written list.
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
    // The durable subset keeps the chosen routes the user validated, even if
    // one vanished before the write; the row hash covers only the live routes
    // actually written, exactly as the subset sync lane does.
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

/** The unlock action: request routes select subset; absent selects all. */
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

/** Flip the mode off; the settings row is deliberately untouched. */
async function lock(
  actor: ModelChoiceUpdatedBy,
  deps: ModelChoiceActionDeps,
): Promise<ModelChoiceActionResult> {
  const { accessor } = deps;
  const gate = gateFor(accessor);
  return enqueue(gate, async (): Promise<ModelChoiceActionResult> => {
    // Lock leaves the settings row alone; keep its fingerprint so the
    // reconciliation lane can still tell an external edit from ours.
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

/**
 * Run one action. Never throws for a seam failure: the result carries the
 * exact failure and the stored mode stays where the accessor says it is.
 */
export async function runModelChoiceAction(
  action: ModelChoiceActionName,
  actor: ModelChoiceUpdatedBy,
  deps: ModelChoiceActionDeps,
  request: ModelChoiceActionRequest = {},
): Promise<ModelChoiceActionResult> {
  const { accessor } = deps;
  if (action === "status") {
    // Read the durable row, not a possibly stale process mirror: the human
    // command runs in ANY chat, including one where no dispatcher activation
    // ever warmed the mirror. A failed read re-locks inside the accessor.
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
      // A locked status needs no catalog for its own copy. When the host can
      // name an inherited route, read once anyway to tell whether it is still
      // live. An unreadable catalog leaves `liveRoutes` undefined, so the copy
      // never claims the route vanished; the locked copy also gains no new
      // catalog warning.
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
