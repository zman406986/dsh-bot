/**
 * Model-choice mode state: locked, all, or a subset of provider/model routes.
 *
 * The lock is the safe default: dispatchers may choose a model only while the
 * durable row says so. This module owns the state SHAPE and the fail-closed
 * read/write logic, and nothing else: it keeps no store of its own, imports no
 * dsh package, and wires no tool or command.
 *
 * The dsh adapter persists ONE row per ACTIVE DSH PROFILE in the existing
 * `multitask_dispatcher` storage domain (table `model_choice`, key
 * `profile_<base64url(profile name)>`). The domain's DSH_HOME `storages`
 * root is shared by every profile, but the key scopes the row to one profile.
 * The pre-scoping row `profile` is ignored and never migrated; a profile with
 * no scoped row starts locked. Tests drive the module through the narrow
 * {@link ModelChoiceRowStore} port.
 *
 * Fail-closed rules, in one place:
 *
 * - no row, a pre-mode row (anything without `mode`), an unreadable row, or a
 *   row whose mode/routes/metadata cannot be parsed reads as
 *   {@link LOCKED_MODEL_CHOICE};
 * - legacy `{unlocked: true}` rows are NOT migrated into an unlock: they open
 *   locked, so the live state relocks on the first restart after this change;
 * - `subset` with missing, empty, or invalid routes is the lock, never an
 *   empty (and therefore wider) route filter;
 * - `all` and `locked` store `routes: []`; routes exist only for `subset`;
 * - a synchronous {@link ModelChoiceAccessor} starts locked and only stops
 *   being locked after a READ that says `mode !== "locked"`;
 * - a failed refresh re-locks (an unverified unlock is not an unlock);
 * - a failed write rejects and leaves the mirrored state untouched, so a mode
 *   that did not reach the store is never shown as applied.
 */

import { Buffer } from "node:buffer";

import type { ModelRoute } from "./types.js";

/**
 * Who changed the state; recorded so the change is auditable. `system` is
 * for boot/reconciliation repairs, never for an agent or human action.
 */
/**
 * The name the removed human slash command used (ADR-0038). Kept as a
 * constant so tests and the audit trail can name the surface that no longer
 * exists; nothing registers it any more.
 */
export const MODEL_CHOICE_COMMAND = "model-choice";

export type ModelChoiceUpdatedBy = "dispatcher" | "human" | "system";

/** The three durable modes. */
export type ModelChoiceMode = "locked" | "all" | "subset";

/** The existing route shape (provider + model), reused rather than cloned. */
export type ModelChoiceRoute = ModelRoute;

/** The persisted shape. Legacy rows have no `mode` and never unlock. */
export type ModelChoiceState = {
  mode: ModelChoiceMode;
  /** Empty unless `mode === "subset"`. */
  routes: readonly ModelChoiceRoute[];
  updatedAt?: string;
  updatedBy?: ModelChoiceUpdatedBy;
  /** Opaque fingerprint of the last settings row written with this state. */
  settingsHash?: string;
};

/**
 * The default, and the answer whenever the durable row cannot be trusted.
 * Frozen so a caller cannot mutate the shared fail-closed mirror by accident.
 */
export const LOCKED_MODEL_CHOICE: ModelChoiceState = Object.freeze({
  mode: "locked",
  routes: Object.freeze([]) as readonly ModelChoiceRoute[],
});

const NO_ROUTES: readonly ModelChoiceRoute[] = LOCKED_MODEL_CHOICE.routes;

/**
 * Prefix of every profile-scoped row key. It deliberately cannot match the
 * pre-scoping shared row `profile`: that row is ignored, never migrated.
 */
export const MODEL_CHOICE_ROW_KEY_PREFIX = "profile_";

/**
 * Stable, injective, filesystem-safe row key for one active DSH profile.
 * Profile names may contain dots, spaces, or non-ASCII; the storage-json
 * backend only accepts `[a-zA-Z0-9_-]+` as a record key, so the UTF-8 name is
 * base64url-encoded. The `profile_` prefix keeps every scoped key away from
 * the legacy `profile` row.
 */
export function modelChoiceRowKey(profileName: string): string {
  const profile = typeof profileName === "string" ? profileName.trim() : "";
  if (profile.length === 0) {
    throw new Error("model choice profile name must be a non-empty string");
  }
  return `${MODEL_CHOICE_ROW_KEY_PREFIX}${Buffer.from(profile, "utf8").toString("base64url")}`;
}

/**
 * @deprecated Pre-profile-scoping shared row key. Kept only for the package
 * barrel's existing export; the adapter never reads or writes this row.
 */
export const MODEL_CHOICE_ROW_KEY = "profile";

/**
 * The narrow persistence port the adapter implements over the shared storage
 * domain. The key scopes the row to one active profile; a read of
 * `undefined` means "no row yet" — still the lock.
 */
export interface ModelChoiceRowStore {
  /** The profile-scoped row key this store reads and writes. */
  readonly key: string;
  read():
    | ModelChoiceState
    | undefined
    | Promise<ModelChoiceState | undefined>;
  write(state: ModelChoiceState): void | Promise<void>;
}

/** What a caller knows when changing the state; the clock fills the rest. */
export interface ModelChoiceChange {
  mode: ModelChoiceMode;
  routes: readonly ModelChoiceRoute[];
  updatedBy: ModelChoiceUpdatedBy;
  /** Override for replay/import; defaults to `new Date().toISOString()`. */
  updatedAt?: string;
  settingsHash?: string;
}

function isRow(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeTimestamp(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string") {
    throw new Error("model choice.updatedAt must be a string");
  }
  const normalized = value.trim();
  if (normalized.length === 0) {
    throw new Error("model choice.updatedAt must be a non-empty string");
  }
  return normalized;
}

function normalizeActor(value: unknown): ModelChoiceUpdatedBy | undefined {
  if (value === undefined) return undefined;
  if (value !== "dispatcher" && value !== "human" && value !== "system") {
    throw new Error(
      "model choice.updatedBy must be 'dispatcher', 'human', or 'system'",
    );
  }
  return value;
}

function normalizeSettingsHash(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string") {
    throw new Error("model choice.settingsHash must be a string");
  }
  const normalized = value.trim();
  if (normalized.length === 0) {
    throw new Error("model choice.settingsHash must be a non-empty string");
  }
  return normalized;
}

function normalizeRoute(value: unknown): ModelChoiceRoute {
  if (!isRow(value)) {
    throw new Error("model choice.routes[] must be an object");
  }
  const provider =
    typeof value.provider === "string" ? value.provider.trim() : "";
  const model = typeof value.model === "string" ? value.model.trim() : "";
  if (provider.length === 0 || model.length === 0) {
    throw new Error("model choice.routes[] needs non-empty provider and model");
  }
  return Object.freeze({ provider, model });
}

/**
 * Canonical routes for a mode. `all`/`locked` must carry none; `subset`
 * must carry a non-empty list whose entries are valid. Duplicates are dropped
 * in first-seen order — deduplication narrows, it never widens.
 */
function normalizeRoutes(
  mode: ModelChoiceMode,
  value: unknown,
): readonly ModelChoiceRoute[] {
  if (mode !== "subset") {
    if (value === undefined) return NO_ROUTES;
    if (!Array.isArray(value) || value.length !== 0) {
      throw new Error(`model choice mode '${mode}' must not carry routes`);
    }
    return NO_ROUTES;
  }
  if (!Array.isArray(value) || value.length === 0) {
    throw new Error("model choice mode 'subset' needs a non-empty route list");
  }
  const routes: ModelChoiceRoute[] = [];
  const seen = new Set<string>();
  for (const entry of value) {
    const route = normalizeRoute(entry);
    const key = `${route.provider}\u0000${route.model}`;
    if (seen.has(key)) continue;
    seen.add(key);
    routes.push(route);
  }
  return Object.freeze(routes);
}

/** Build and validate a new-shape state; throws instead of guessing. */
function buildModelChoiceState(input: {
  mode: unknown;
  routes: unknown;
  updatedAt?: unknown;
  updatedBy?: unknown;
  settingsHash?: unknown;
}): ModelChoiceState {
  const mode = input.mode;
  if (mode !== "locked" && mode !== "all" && mode !== "subset") {
    throw new Error(
      "model choice.mode must be 'locked', 'all', or 'subset'",
    );
  }
  const routes = normalizeRoutes(mode, input.routes);
  const updatedAt = normalizeTimestamp(input.updatedAt);
  const updatedBy = normalizeActor(input.updatedBy);
  const settingsHash = normalizeSettingsHash(input.settingsHash);
  return Object.freeze({
    mode,
    routes,
    ...(updatedAt !== undefined ? { updatedAt } : {}),
    ...(updatedBy !== undefined ? { updatedBy } : {}),
    ...(settingsHash !== undefined ? { settingsHash } : {}),
  });
}

/**
 * Strict parse of one stored row. New mode-shaped rows are validated fully and
 * returned canonically; a pre-mode (legacy) row is accepted but ALWAYS opens
 * locked — `unlocked: true` is deliberately not evidence of an unlock any
 * more. Malformed new-shape rows throw so the domain's
 * `invalidRecords: "backup-and-skip"` policy can back them up and skip them,
 * which the core then reads as the lock.
 */
export function parseModelChoiceState(raw: unknown): ModelChoiceState {
  if (!isRow(raw)) {
    throw new Error("model choice row must be an object");
  }
  if (raw.mode === undefined) return LOCKED_MODEL_CHOICE;
  return buildModelChoiceState({
    mode: raw.mode,
    routes: raw.routes,
    updatedAt: raw.updatedAt,
    updatedBy: raw.updatedBy,
    settingsHash: raw.settingsHash,
  });
}

/**
 * Shape-check one stored row. Anything that cannot be parsed — malformed mode,
 * routes, or audit metadata included — is corrupt by definition and answers
 * the lock instead of guessing.
 */
export function normalizeModelChoiceState(raw: unknown): ModelChoiceState {
  try {
    return parseModelChoiceState(raw);
  } catch {
    return LOCKED_MODEL_CHOICE;
  }
}

/**
 * Read the state. A store failure is the lock, not an error to propagate: the
 * caller of a lock check must get an answer, and the safe answer is "locked".
 */
export async function readModelChoiceState(
  store: ModelChoiceRowStore,
): Promise<ModelChoiceState> {
  try {
    return normalizeModelChoiceState(await store.read());
  } catch {
    return LOCKED_MODEL_CHOICE;
  }
}

/**
 * Persist one change and return the row as written. The write must resolve
 * before the new state is returned; a rejection means the store still holds
 * the old row (or none), so callers keep the state they had.
 */
export async function writeModelChoiceState(
  store: ModelChoiceRowStore,
  change: ModelChoiceChange,
  now: () => Date = () => new Date(),
): Promise<ModelChoiceState> {
  const state = buildModelChoiceState({
    mode: change.mode,
    routes: change.routes,
    updatedAt: change.updatedAt ?? now().toISOString(),
    updatedBy: change.updatedBy,
    settingsHash: change.settingsHash,
  });
  await store.write(state);
  return state;
}

/**
 * The synchronous half of the seam: a process-local mirror of the durable
 * row for the ACTIVE profile. The plugin keeps ONE of these in its closure,
 * warmed per activation beside the other durable mirrors, so a lock check
 * never awaits a store read. Until the first successful read the mirror says
 * locked.
 */
export interface ModelChoiceAccessor {
  /** Synchronous mode; "locked" until a read proves otherwise. */
  mode(): ModelChoiceMode;
  /** Synchronous canonical routes; empty unless the mode is "subset". */
  routes(): readonly ModelChoiceRoute[];
  /** Synchronous, fail-closed answer; false until a read proves otherwise. */
  isUnlocked(): boolean;
  /** Last known row (the locked default before a successful read). */
  state(): ModelChoiceState;
  /** Re-read the durable row into the mirror. Never rejects; a failure locks. */
  refresh(): Promise<ModelChoiceState>;
  /**
   * Resolve after the FIRST durable read has settled. Bridge and tool gates
   * await this before consulting {@link isUnlocked}, so a cold process never
   * answers from the fail-closed initial mirror while the row is still loading.
   * Coalesced; never rejects (a failed read stays locked).
   */
  whenReady(): Promise<void>;
  /**
   * Persist and mirror. Validates first; a failed validation or write rejects
   * and keeps the old mirror.
   */
  setMode(
    mode: ModelChoiceMode,
    routes: readonly ModelChoiceRoute[],
    updatedBy: ModelChoiceUpdatedBy,
    settingsHash?: string,
  ): Promise<ModelChoiceState>;
}

/** Build the synchronous accessor over the durable row store. */
export function createModelChoiceAccessor(
  store: ModelChoiceRowStore,
): ModelChoiceAccessor {
  let current: ModelChoiceState = LOCKED_MODEL_CHOICE;
  let ready: Promise<void> | undefined;

  const refresh = async (): Promise<ModelChoiceState> => {
    // `readModelChoiceState` already maps a store failure to the lock; a
    // refresh that could not verify the row must not keep a stale unlock.
    current = await readModelChoiceState(store);
    return current;
  };

  return {
    mode(): ModelChoiceMode {
      return current.mode;
    },

    routes(): readonly ModelChoiceRoute[] {
      return current.routes;
    },

    isUnlocked(): boolean {
      return current.mode !== "locked";
    },

    state(): ModelChoiceState {
      return current;
    },

    refresh,

    whenReady(): Promise<void> {
      ready ??= refresh().then(() => undefined);
      return ready;
    },

    async setMode(
      mode: ModelChoiceMode,
      routes: readonly ModelChoiceRoute[],
      updatedBy: ModelChoiceUpdatedBy,
      settingsHash?: string,
    ): Promise<ModelChoiceState> {
      // Write first: a rejection leaves `current` exactly as it was.
      const next = await writeModelChoiceState(store, {
        mode,
        routes,
        updatedBy,
        ...(settingsHash !== undefined ? { settingsHash } : {}),
      });
      current = next;
      return next;
    },
  };
}
