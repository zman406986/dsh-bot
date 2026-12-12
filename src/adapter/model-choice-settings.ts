/**
 * The DSH settings write behind `model_choice` unlock and the live
 * all-mode projection sync.
 *
 * DSH's subagent model selection reads the profile entry
 * `subagent-model-selection-settings` (`enabled`, `allowedModels`) live on
 * every delegation (0.2.3 dropped the per-session policy projection); the
 * entry's two fields are volatile profile config, which is exactly what the
 * settings service's `update` writes (`dsh-settings/lib/index.js:470-473`).
 *
 * The service is read optionally, through `ctx.get("settings")`: the plugin
 * must NOT add it to its `inject` list (a deployment without the settings
 * service still loads; unlock then fails closed with the exact reason).
 * The write must be awaited before the accessor flips.
 *
 * Three seams are exported here:
 *
 * - the revision-guarded write, used by the shared model-choice action;
 * - {@link readSettings}, the row read wired into `reconcileModelChoice`
 *   for settings-row adoption / crash repair;
 * - a deliberately small, optional `describe` probe both use, so the row is
 *   never guessed when the host's settings service has no readable view.
 */

import { readFileSync } from "node:fs";

import { normalizeModelChoiceRoutes } from "../core/model-choice-action.js";
import type { ModelRoute } from "../core/types.js";
import type { AdapterContext } from "./cordis-dsh-host.js";

/** The profile entry id DSH's subagent model-selection card owns. */
export const SUBAGENT_MODEL_SELECTION_SETTINGS_NAMESPACE =
  "subagent-model-selection-settings";

/** The one settings method this write needs. */
export interface SettingsUpdateServiceLike {
  update(
    namespace: string,
    patch: object,
    expectedRevision?: number,
  ): Promise<void>;
}

/**
 * Distinct from a rejection by `update`: the service itself is absent or not
 * writable. The shared action treats this as a warning in status/list and as
 * a fail-closed refusal for unlock, so the two situations are not conflated
 * with a real write failure.
 */
export class ModelChoiceSettingsUnavailableError extends Error {
  /** Stable structural marker; the core does not import this adapter type. */
  readonly code = "settings-unavailable";

  constructor(message: string) {
    super(message);
    this.name = "ModelChoiceSettingsUnavailableError";
  }
}

/** Structural check for {@link ModelChoiceSettingsUnavailableError}. */
export function isModelChoiceSettingsUnavailable(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    (error as { readonly code?: unknown }).code === "settings-unavailable"
  );
}

/**
 * Guarded optional read of the settings service. `undefined` means the
 * deployment mounted no settings service (or no writable `update`); the
 * caller reports the exact failure rather than guessing.
 */
export function readSettingsUpdateService(
  ctx: AdapterContext,
): SettingsUpdateServiceLike | undefined {
  if (typeof ctx.get !== "function") return undefined;
  try {
    const service = ctx.get("settings");
    if (typeof service !== "object" || service === null) return undefined;
    const candidate = service as Partial<SettingsUpdateServiceLike>;
    if (typeof candidate.update !== "function") return undefined;
    return service as SettingsUpdateServiceLike;
  } catch {
    return undefined;
  }
}

/**
 * Write the profile-wide selection: `enabled: true` plus exactly the routes
 * the caller validated as `allowedModels`. Rejects with the settings
 * service's own error (or {@link ModelChoiceSettingsUnavailableError} when
 * the service is absent) so the action can report it verbatim and keep the
 * prior mode.
 */
export async function writeSubagentModelSelectionSettings(
  ctx: AdapterContext,
  routes: readonly ModelRoute[],
): Promise<void> {
  const settings = readSettingsUpdateService(ctx);
  if (settings === undefined) {
    throw new ModelChoiceSettingsUnavailableError(
      'the DSH settings service is not mounted (ctx.get("settings") has no update method)',
    );
  }
  // Last guard before the profile changes: never write enabled:true with an
  // empty, malformed or duplicated allowlist. The core already validates and
  // dedupes; a different caller must not be able to skip that.
  const checked = normalizeModelChoiceRoutes(routes);
  if (!checked.ok) {
    throw new Error(`the model route list is unusable: ${checked.detail}`);
  }
  if (checked.routes.length === 0) {
    throw new Error(
      "the model route list is empty; DSH refuses an enabled allowlist with no routes",
    );
  }
  const patch = {
    enabled: true,
    allowedModels: checked.routes.map((route) => ({
      provider: route.provider,
      model: route.model,
    })),
  };
  // `update` merges the patch; `allowedModels` is an array, so the whole
  // array is replaced (dsh-settings/lib/index.js: mergeLayers).
  //
  // A concurrent settings-page edit must not be silently clobbered: read the
  // row's revision from `describe` and send it as `expectedRevision`. One
  // conflict is retried with a fresh revision; a second conflict is reported
  // and writes nothing, so the caller keeps the prior mode.
  const attempt = async (): Promise<void> => {
    await settings.update(
      SUBAGENT_MODEL_SELECTION_SETTINGS_NAMESPACE,
      patch,
      readSettingsRevision(ctx),
    );
  };
  try {
    await attempt();
  } catch (error) {
    if (!isSettingsConflictError(error)) throw error;
    try {
      await attempt();
    } catch (retryError) {
      if (!isSettingsConflictError(retryError)) throw retryError;
      const revision = readSettingsRevision(ctx);
      throw new Error(
        `the model-selection settings row kept changing while the model choice was being written (current revision ${
          revision === undefined ? "unknown" : String(revision)
        }); nothing was written and the stored model-choice mode was left unchanged — re-read the settings and retry`,
      );
    }
  }
}

/**
 * The settings row as DSH's live model-selection reader consumes it.
 *
 * Read by {@link readSettings} and handed to `reconcileModelChoice` for
 * settings-row adoption / crash repair. Exported so callers do not re-invent
 * the namespace or field names.
 */
export interface SubagentModelSelectionRow {
  readonly enabled?: boolean;
  readonly allowedModels?: readonly ModelRoute[];
}

/** The narrow read surface a follow-up lane can probe (installed: `describe`). */
export interface SettingsDescribeServiceLike {
  describe(options?: unknown): readonly SettingsDescriptorLike[];
}

/** The descriptor fields the read seam needs; everything else is ignored. */
export interface SettingsDescriptorLike {
  readonly ns?: string;
  readonly value?: unknown;
  /**
   * Monotonic revision of the raw row (`dsh-settings` descriptor). Sent back
   * as `expectedRevision` so a stale writer is refused instead of clobbering
   * a concurrent settings-page edit.
   */
  readonly revision?: number;
}

/**
 * Guarded optional read probe for that follow-up lane. Deliberately returns
 * the raw service view rather than parsing a row: parsing without a pinned
 * read contract would be a guess. `undefined` when the host has no readable
 * settings service.
 */
export function readSettingsDescribeService(
  ctx: AdapterContext,
): SettingsDescribeServiceLike | undefined {
  if (typeof ctx.get !== "function") return undefined;
  try {
    const service = ctx.get("settings");
    if (typeof service !== "object" || service === null) return undefined;
    const candidate = service as Partial<SettingsDescribeServiceLike>;
    if (typeof candidate.describe !== "function") return undefined;
    return service as SettingsDescribeServiceLike;
  } catch {
    return undefined;
  }
}

/**
 * The current `subagent-model-selection-settings` descriptor, or `undefined`
 * when the settings service or the row is absent/malformed. Total: a throwing
 * `describe` reads as absent, never as an error the caller must handle.
 */
function readSubagentModelSelectionDescriptor(
  ctx: AdapterContext,
): SettingsDescriptorLike | undefined {
  const settings = readSettingsDescribeService(ctx);
  if (settings === undefined) return undefined;
  try {
    const rows = settings.describe();
    if (!Array.isArray(rows)) return undefined;
    return rows.find(
      (row) => row?.ns === SUBAGENT_MODEL_SELECTION_SETTINGS_NAMESPACE,
    );
  } catch {
    return undefined;
  }
}

/** The row's current revision, when `describe` exposes a usable one. */
function readSettingsRevision(ctx: AdapterContext): number | undefined {
  const revision = readSubagentModelSelectionDescriptor(ctx)?.revision;
  return typeof revision === "number" &&
    Number.isSafeInteger(revision) &&
    revision >= 0
    ? revision
    : undefined;
}

/**
 * `dsh-settings`'s `SettingsConflictError`, matched structurally so this
 * adapter does not take a dependency on the host package.
 */
function isSettingsConflictError(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const candidate = error as { readonly name?: unknown; readonly code?: unknown };
  return (
    candidate.name === "SettingsConflictError" ||
    candidate.code === "SETTINGS_CONFLICT"
  );
}

/**
 * Read the live profile row as DSH's subagent model-selection card holds it.
 *
 * Total by contract: absent service, absent row, a non-object value, an empty
 * `allowedModels`, or a throwing `describe` all answer `undefined`; the
 * caller treats that as "no row to adopt" and never guesses a policy.
 */
export async function readSettings(
  ctx: AdapterContext,
): Promise<{ readonly routes: readonly ModelRoute[] } | undefined> {
  const row = readSubagentModelSelectionDescriptor(ctx);
  if (row === undefined) return undefined;
  const value = row.value;
  if (typeof value !== "object" || value === null) return undefined;
  const routes = (value as SubagentModelSelectionRow).allowedModels;
  if (!Array.isArray(routes) || routes.length === 0) return undefined;
  return { routes };
}


/**
 * ADR-0038: the live profile row as the model menu reports it — the `enabled`
 * flag plus the raw allowed list, without the "non-empty" normalization
 * {@link readSettings} applies (the menu must be able to say "disabled").
 * Total: an absent service/row or a malformed value answers `present: false`.
 */
export function readSettingsPolicy(ctx: AdapterContext): {
  readonly present: boolean;
  readonly enabled: boolean;
  readonly allowedModels: readonly ModelRoute[];
} {
  const row = readSubagentModelSelectionDescriptor(ctx);
  if (row === undefined) {
    return { present: false, enabled: false, allowedModels: [] };
  }
  const value = row.value;
  if (typeof value !== "object" || value === null) {
    return { present: false, enabled: false, allowedModels: [] };
  }
  const record = value as SubagentModelSelectionRow;
  const checked = checkNativeAllowedModels(record.allowedModels ?? []);
  return {
    present: true,
    enabled: record.enabled === true,
    allowedModels: checked.ok ? checked.routes : [],
  };
}

/**
 * ADR-0038: does the INSTALLED subagent runtime read the allowance live on
 * every subagent call (0.2.2-rc.3) instead of snapshotting it into a session
 * projection at session creation (0.2.2-rc.1)?
 *
 * The observable difference is the public `allowedRoutes()` method the live
 * service exposes; the old projection service does not have it. The menu
 * reports this honestly (`policy.live`) and the settings-sync hook uses it to
 * skip the per-session reconcile that only the snapshot runtime needs.
 */
export function subagentRuntimeReadsPolicyLive(ctx: AdapterContext): boolean {
  if (typeof ctx.get !== "function") return false;
  try {
    const service = ctx.get("subagentModelSelection");
    if (typeof service !== "object" || service === null) return false;
    return (
      typeof (service as { allowedRoutes?: unknown }).allowedRoutes === "function"
    );
  } catch {
    return false;
  }
}

/**
 * One exact enabled + allowedModels pair as the native consumer samples it.
 * enabled: false may still list routes (inert); enabled: true must never be
 * empty.
 */
export interface SubagentModelSelectionPayload {
  readonly enabled: boolean;
  readonly allowedModels: readonly ModelRoute[];
}

/** The inert row: native accepts it and grants nothing. */
export const NEUTRAL_SUBAGENT_MODEL_SELECTION_SETTINGS: SubagentModelSelectionPayload =
  { enabled: false, allowedModels: [] };

/**
 * Validate a route list exactly as the native consumer does: array,
 * non-empty string provider/model, no duplicate provider/model pair.
 * Unlike normalizeModelChoiceRoutes this does not trim or dedupe: a row that
 * native would refuse is classified invalid instead of silently rewritten.
 */
function checkNativeAllowedModels(
  routes: readonly unknown[],
):
  | { readonly ok: true; readonly routes: readonly ModelRoute[] }
  | { readonly ok: false; readonly detail: string } {
  if (!Array.isArray(routes)) {
    return { ok: false, detail: "the route list is not an array" };
  }
  const seen = new Set<string>();
  const checked: ModelRoute[] = [];
  for (let index = 0; index < routes.length; index += 1) {
    const raw = routes[index];
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
      return { ok: false, detail: "route at index " + String(index) + " is not an object" };
    }
    const record = raw as Record<string, unknown>;
    const provider = typeof record.provider === "string" ? record.provider : "";
    const model = typeof record.model === "string" ? record.model : "";
    if (provider.length === 0 || model.length === 0) {
      return {
        ok: false,
        detail:
          "route at index " + String(index) +
          " is malformed (provider and model must be non-empty strings)",
      };
    }
    const key = provider + "\u0000" + model;
    if (seen.has(key)) {
      return {
        ok: false,
        detail: "route at index " + String(index) + " repeats " + provider + "/" + model,
      };
    }
    seen.add(key);
    checked.push({ provider, model });
  }
  return { ok: true, routes: checked };
}

function settingsErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Failures that are worth retrying OUTSIDE dsh's config-editor transaction.
 * The first is the host's HMR guard: every settings write attempted from
 * inside a plugin dispose is nested in the plugin-manager transaction, and
 * configEditor rejects it before it reaches the row. The second is this
 * module's own exhausted-conflict text: after the one immediate conflict
 * retry the editor is still racing, which is transient, not a broken row.
 */
const RETRYABLE_RESTORE_WRITE_ERROR_TEXTS = [
  "HMR transactions cannot be nested",
  "kept changing while the model choice was being written",
] as const;

function isRetryableRestoreWriteError(error: unknown): boolean {
  const message = settingsErrorMessage(error);
  return RETRYABLE_RESTORE_WRITE_ERROR_TEXTS.some((text) =>
    message.includes(text),
  );
}

/**
 * The one write used by the plugin-level choke point. Validation is native
 * exact; a second conflict rejects without writing (the caller reports it).
 * Returns the revision observed after the successful write when readable.
 */
async function writePayloadThroughService(
  settings: SettingsUpdateServiceLike,
  payload: SubagentModelSelectionPayload,
  revisionOf: () => number | undefined,
): Promise<number | undefined> {
  if (typeof payload.enabled !== "boolean") {
    throw new Error("the model-selection settings payload has no boolean enabled");
  }
  const checked = checkNativeAllowedModels(payload.allowedModels);
  if (!checked.ok) {
    throw new Error("the model route list is unusable: " + checked.detail);
  }
  if (payload.enabled && checked.routes.length === 0) {
    throw new Error(
      "the model route list is empty; DSH refuses an enabled allowlist with no routes",
    );
  }
  const patch = {
    enabled: payload.enabled,
    allowedModels: checked.routes.map((route) => ({
      provider: route.provider,
      model: route.model,
    })),
  };
  const attempt = async (): Promise<void> => {
    await settings.update(
      SUBAGENT_MODEL_SELECTION_SETTINGS_NAMESPACE,
      patch,
      revisionOf(),
    );
  };
  try {
    await attempt();
  } catch (error) {
    if (!isSettingsConflictError(error)) throw error;
    try {
      await attempt();
    } catch (retryError) {
      if (!isSettingsConflictError(retryError)) throw retryError;
      const revision = revisionOf();
      throw new Error(
        "the model-selection settings row kept changing while the model choice was being written (current revision " +
          (revision === undefined ? "unknown" : String(revision)) +
          "); nothing was written and the stored model-choice mode was left unchanged — re-read the settings and retry",
      );
    }
  }
  return revisionOf();
}

/**
 * The live row as the lifecycle needs it: absence and malformation are
 * different, because an absent row is inert while an invalid one makes the
 * native agent/created listener throw.
 */
export type SubagentModelSelectionSnapshot =
  | { readonly status: "absent" }
  | {
      readonly status: "valid";
      readonly payload: SubagentModelSelectionPayload;
      readonly revision?: number;
    }
  | {
      readonly status: "invalid";
      readonly detail: string;
      readonly revision?: number;
    }
  | { readonly status: "unreadable"; readonly detail: string };

function usableRevision(revision: unknown): number | undefined {
  return typeof revision === "number" &&
    Number.isSafeInteger(revision) &&
    revision >= 0
    ? revision
    : undefined;
}

/** Spread-friendly optional field: exactOptionalPropertyTypes-safe. */
function revisionField(
  revision: number | undefined,
): { readonly revision?: number } {
  return revision === undefined ? {} : { revision };
}

function snapshotOfRow(
  row: SettingsDescriptorLike | undefined,
): SubagentModelSelectionSnapshot {
  if (row === undefined) return { status: "absent" };
  const revision = usableRevision(row.revision);
  const value = row.value;
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return {
      status: "invalid",
      detail: "the row value is not an object",
      ...revisionField(revision),
    };
  }
  const record = value as Record<string, unknown>;
  const enabledRaw = record.enabled;
  if (enabledRaw !== undefined && typeof enabledRaw !== "boolean") {
    return {
      status: "invalid",
      detail: "enabled is not a boolean",
      ...revisionField(revision),
    };
  }
  const routesRaw = record.allowedModels;
  if (routesRaw !== undefined && !Array.isArray(routesRaw)) {
    return {
      status: "invalid",
      detail: "allowedModels is not an array",
      ...revisionField(revision),
    };
  }
  const checked = checkNativeAllowedModels(routesRaw ?? []);
  if (!checked.ok) {
    return {
      status: "invalid",
      detail: checked.detail,
      ...revisionField(revision),
    };
  }
  const enabled = enabledRaw === true;
  if (enabled && checked.routes.length === 0) {
    return {
      status: "invalid",
      detail: "enabled with an empty allowlist",
      ...revisionField(revision),
    };
  }
  return {
    status: "valid",
    payload: { enabled, allowedModels: checked.routes },
    ...revisionField(revision),
  };
}

function snapshotOfService(
  service: SettingsDescribeServiceLike | undefined,
): SubagentModelSelectionSnapshot {
  if (service === undefined) {
    return {
      status: "unreadable",
      detail:
        'the DSH settings service is not mounted (ctx.get("settings") has no describe method)',
    };
  }
  try {
    const rows = service.describe();
    if (!Array.isArray(rows)) {
      return {
        status: "unreadable",
        detail: "the settings describe() view is not a row array",
      };
    }
    return snapshotOfRow(
      rows.find(
        (row) => row?.ns === SUBAGENT_MODEL_SELECTION_SETTINGS_NAMESPACE,
      ),
    );
  } catch (error) {
    return {
      status: "unreadable",
      detail: "the settings describe() probe threw: " + settingsErrorMessage(error),
    };
  }
}

/**
 * The durable patch-file view of the row.
 *
 * The settings service's `update` resolves only after its own post-write
 * `describe()` readback. A second signal hands the process over to dsh's
 * shutdown controller, which can deactivate `configEditor` in the window
 * between the atomic patch write and that readback: the write has landed, but
 * `update` rejects. This reader answers the row from the profile patch file
 * itself, so a teardown restore can tell a landed write from a lost one
 * without any live service.
 *
 * It accepts only the block style the host's config editor writes (the subset
 * covered below) and answers `unreadable` for anything else: flow
 * collections, anchors, block scalars, multiple documents, duplicate rows, or
 * a document that is not a top-level row sequence. A conservative
 * `unreadable` keeps the caller from claiming a restore it cannot see.
 */
export function readSubagentModelSelectionPatchRow(
  text: string,
): SubagentModelSelectionSnapshot {
  const documents: PatchItem[] = [];
  let current: { readonly header: string; readonly body: string[] } | undefined;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = stripYamlComment(rawLine);
    if (line.trim().length === 0) continue;
    const lead = patchLine(line);
    if (lead.indent === 0 && (lead.text === "---" || lead.text === "...")) {
      return unreadablePatchRow("the patch file holds more than one YAML document");
    }
    if (lead.indent === 0 && lead.text.startsWith("-") &&
        (lead.text.length === 1 || lead.text[1] === " ")) {
      if (current !== undefined) documents.push(current);
      current = { header: lead.text, body: [] };
      continue;
    }
    if (current === undefined) {
      // An empty patch layer is written as "[]" (or is empty / comments only).
      if (documents.length === 0 && lead.indent === 0 && lead.text === "[]") {
        return { status: "absent" };
      }
      return unreadablePatchRow(
        "the patch file is not a top-level row sequence (found " + JSON.stringify(lead.text) + ")",
      );
    }
    current.body.push(line);
  }
  if (current !== undefined) documents.push(current);

  const matches: PatchItem[] = [];
  for (const item of documents) {
    const id = patchItemId(item);
    if (id === undefined) continue;
    if (id.kind === "unreadable") return { status: "unreadable", detail: id.detail };
    if (id.value === SUBAGENT_MODEL_SELECTION_SETTINGS_NAMESPACE) matches.push(item);
  }
  if (matches.length === 0) {
    // The namespace may still exist in a shape this reader does not parse
    // (nested in a group, flow style, a comment). Never call that absent:
    // absent would let a teardown restore stay silent about a row it cannot
    // see.
    if (text.includes(SUBAGENT_MODEL_SELECTION_SETTINGS_NAMESPACE)) {
      return unreadablePatchRow(
        "the namespace appears in the patch file but not as one readable top-level row",
      );
    }
    return { status: "absent" };
  }
  if (matches.length > 1) {
    return unreadablePatchRow(
      "the patch file holds more than one row with id " +
        SUBAGENT_MODEL_SELECTION_SETTINGS_NAMESPACE,
    );
  }
  const item = matches[0];
  if (item === undefined) return { status: "absent" };
  return patchItemRow(item);
}

type ParsedScalar =
  | { readonly ok: true; readonly value: string }
  | { readonly ok: false; readonly detail: string };

interface PatchItem {
  readonly header: string;
  readonly body: readonly string[];
}

interface PatchLine {
  readonly indent: number;
  readonly text: string;
}

interface PatchField {
  readonly inline: string;
  /** Body lines that belong to this field's block (indent above the key). */
  readonly block: readonly PatchLine[];
}

function unreadablePatchRow(detail: string): SubagentModelSelectionSnapshot {
  return { status: "unreadable", detail: "the profile patch row is unreadable: " + detail };
}

function patchLine(raw: string): PatchLine {
  const trimmed = raw.trimStart();
  return { indent: raw.length - trimmed.length, text: trimmed };
}

/** Drop a trailing YAML comment, honoring quoted scalars. */
function stripYamlComment(raw: string): string {
  let quote: "'" | '"' | undefined;
  for (let index = 0; index < raw.length; index += 1) {
    const char = raw[index];
    if (quote !== undefined) {
      if (quote === '"' && char === "\\") {
        index += 1;
      } else if (char === quote) {
        quote = undefined;
      }
      continue;
    }
    if (char === "'" || char === '"') {
      quote = char;
      continue;
    }
    if (char === "#" && (index === 0 || raw[index - 1] === " " || raw[index - 1] === "\t")) {
      return raw.slice(0, index);
    }
  }
  return raw;
}

/** One inline scalar; rejects flow collections and block indicators. */
function parsedScalar(raw: string): ParsedScalar {
  const value = raw.trim();
  if (value.length === 0) return { ok: false, detail: "the value is empty" };
  if (value.startsWith('"')) {
    if (value.length < 2 || !value.endsWith('"')) {
      return { ok: false, detail: "the double-quoted value is not terminated" };
    }
    try {
      const decoded: unknown = JSON.parse(value);
      if (typeof decoded !== "string") {
        return { ok: false, detail: "the double-quoted value is not a string" };
      }
      return { ok: true, value: decoded };
    } catch {
      return { ok: false, detail: "the double-quoted value is not valid JSON escaping" };
    }
  }
  if (value.startsWith("'")) {
    if (value.length < 2 || !value.endsWith("'")) {
      return { ok: false, detail: "the single-quoted value is not terminated" };
    }
    return { ok: true, value: value.slice(1, -1).replace(/''/g, "'") };
  }
  if (/^[\[\]{}&*!|>%@`]/.test(value)) {
    return { ok: false, detail: "flow collections, anchors and block scalars are not read" };
  }
  return { ok: true, value };
}

/** Mapping fields of one top-level item, by their original indentation. */
function patchItemLines(item: PatchItem): PatchLine[] {
  const lines: PatchLine[] = [];
  const header = item.header.slice(1).trim();
  if (header.length > 0) {
    lines.push({ indent: 2, text: header });
  }
  for (const raw of item.body) {
    lines.push(patchLine(raw));
  }
  return lines;
}

function fieldIndices(lines: readonly PatchLine[], indent: number, key: string): number[] {
  const indices: number[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (line === undefined || line.indent !== indent) continue;
    if (line.text === key + ":" || line.text.startsWith(key + ": ")) {
      indices.push(index);
    }
  }
  return indices;
}

function fieldValue(lines: readonly PatchLine[], index: number, key: string): PatchField {
  const line = lines[index];
  const inline = line === undefined ? "" : line.text.slice(key.length + 1).trim();
  const block: PatchLine[] = [];
  for (let next = index + 1; next < lines.length; next += 1) {
    const candidate = lines[next];
    if (candidate === undefined || candidate.indent <= (line?.indent ?? 0)) break;
    block.push(candidate);
  }
  return { inline, block };
}

function patchItemId(
  item: PatchItem,
): { readonly kind: "value"; readonly value: string } | { readonly kind: "unreadable"; readonly detail: string } | undefined {
  const lines = patchItemLines(item);
  const indices = fieldIndices(lines, 2, "id");
  if (indices.length === 0) return undefined;
  if (indices.length > 1) {
    return { kind: "unreadable", detail: "the patch row repeats its id field" };
  }
  const index = indices[0];
  if (index === undefined) return undefined;
  const field = fieldValue(lines, index, "id");
  if (field.inline.length === 0) {
    return { kind: "unreadable", detail: "the patch row has an empty id" };
  }
  const parsed = parsedScalar(field.inline);
  return parsed.ok
    ? { kind: "value", value: parsed.value }
    : { kind: "unreadable", detail: "the patch row id is not a plain scalar (" + parsed.detail + ")" };
}

function patchItemRow(item: PatchItem): SubagentModelSelectionSnapshot {
  const lines = patchItemLines(item);
  const configIndices = fieldIndices(lines, 2, "config");
  if (configIndices.length === 0) {
    return unreadablePatchRow("the row has no config mapping");
  }
  if (configIndices.length > 1) {
    return unreadablePatchRow("the row repeats its config field");
  }
  const configIndex = configIndices[0];
  if (configIndex === undefined) return unreadablePatchRow("the row has no config mapping");
  const configField = fieldValue(lines, configIndex, "config");
  if (configField.inline.length > 0) {
    return unreadablePatchRow("the row's config is not a block mapping");
  }

  const config = configField.block;
  const enabledIndices = fieldIndices(config, 4, "enabled");
  const routesIndices = fieldIndices(config, 4, "allowedModels");
  if (enabledIndices.length > 1) return unreadablePatchRow("the row repeats enabled");
  if (routesIndices.length > 1) return unreadablePatchRow("the row repeats allowedModels");

  const value: Record<string, unknown> = {};
  const enabledIndex = enabledIndices[0];
  if (enabledIndex !== undefined) {
    const field = fieldValue(config, enabledIndex, "enabled");
    if (field.inline === "true") {
      value.enabled = true;
    } else if (field.inline === "false") {
      value.enabled = false;
    } else if (field.inline.length === 0) {
      value.enabled = null;
    } else {
      const parsed = parsedScalar(field.inline);
      value.enabled = parsed.ok ? parsed.value : null;
    }
  }

  const routesIndex = routesIndices[0];
  if (routesIndex !== undefined) {
    const field = fieldValue(config, routesIndex, "allowedModels");
    if (field.inline === "[]") {
      value.allowedModels = [];
    } else if (field.inline.length > 0) {
      return unreadablePatchRow("the row's allowedModels is not a block sequence or []");
    } else {
      const routes: Record<string, unknown>[] = [];
      let route: Record<string, unknown> | undefined;
      for (const line of field.block) {
        if (line.indent === 6 && line.text.startsWith("-") &&
            (line.text.length === 1 || line.text[1] === " ")) {
          route = {};
          routes.push(route);
          const rest = line.text.slice(1).trim();
          if (rest.length > 0) {
            const separator = rest.indexOf(":");
            if (separator <= 0) return unreadablePatchRow("an allowedModels item is not a mapping");
            const parsed = parsedScalar(rest.slice(separator + 1));
            if (!parsed.ok) return unreadablePatchRow("an allowedModels item is not a plain scalar");
            route[rest.slice(0, separator).trim()] = parsed.value;
          }
          continue;
        }
        if (line.indent < 8) return unreadablePatchRow("an allowedModels item has an unexpected shape");
        if (route === undefined) return unreadablePatchRow("an allowedModels item does not start with '-'");
        const separator = line.text.indexOf(":");
        if (separator <= 0) return unreadablePatchRow("an allowedModels field is not a mapping entry");
        const parsed = parsedScalar(line.text.slice(separator + 1));
        if (!parsed.ok) return unreadablePatchRow("an allowedModels field is not a plain scalar");
        route[line.text.slice(0, separator).trim()] = parsed.value;
      }
      value.allowedModels = routes;
    }
  }
  return snapshotOfRow({ ns: SUBAGENT_MODEL_SELECTION_SETTINGS_NAMESPACE, value });
}

function revisionOfService(
  service: SettingsDescribeServiceLike | undefined,
): number | undefined {
  if (service === undefined) return undefined;
  try {
    const rows = service.describe();
    if (!Array.isArray(rows)) return undefined;
    return usableRevision(
      rows.find(
        (row) => row?.ns === SUBAGENT_MODEL_SELECTION_SETTINGS_NAMESPACE,
      )?.revision,
    );
  } catch {
    return undefined;
  }
}

/**
 * A per-plugin-load settings seam that pins the service object once it is
 * successfully resolved. At teardown ctx.get("settings") may already be
 * unmounted, so the pinned handle is the only honest way to read and restore
 * the row from inside the unload cleanup.
 */
export interface SubagentModelSelectionSettingsSeam {
  /** Fresh snapshot; never throws (unreadable is a snapshot status). */
  inspect(): SubagentModelSelectionSnapshot;
  /**
   * Snapshot from the profile patch file, independent of every live service.
   * Never throws; unanswered reads are `unreadable`.
   */
  inspectDurable(): SubagentModelSelectionSnapshot;
  /** Write one payload; rejects on the second conflict. */
  write(payload: SubagentModelSelectionPayload): Promise<number | undefined>;
}

/** Facts captured while the profile services are alive (they die before a stop). */
export interface SubagentModelSelectionSeamOptions {
  /** The active profile patch file; the durable row lives there. */
  readonly patchPath?: string;
}

export function createSubagentModelSelectionSettingsSeam(
  ctx: AdapterContext,
  options: SubagentModelSelectionSeamOptions = {},
): SubagentModelSelectionSettingsSeam {
  let describeService: SettingsDescribeServiceLike | undefined;
  let updateService: SettingsUpdateServiceLike | undefined;
  const describe = (): SettingsDescribeServiceLike | undefined => {
    if (describeService === undefined) {
      describeService = readSettingsDescribeService(ctx);
    }
    return describeService;
  };
  const update = (): SettingsUpdateServiceLike | undefined => {
    if (updateService === undefined) {
      updateService = readSettingsUpdateService(ctx);
    }
    return updateService;
  };
  return {
    inspect: () => snapshotOfService(describe()),
    inspectDurable() {
      if (options.patchPath === undefined) {
        return {
          status: "unreadable",
          detail:
            "the active profile patch path was not captured while the profile context was live",
        };
      }
      try {
        return readSubagentModelSelectionPatchRow(
          readFileSync(options.patchPath, "utf8"),
        );
      } catch (error) {
        return {
          status: "unreadable",
          detail: "the profile patch could not be read: " + settingsErrorMessage(error),
        };
      }
    },
    async write(payload) {
      const settings = update();
      if (settings === undefined) {
        throw new ModelChoiceSettingsUnavailableError(
          'the DSH settings service is not mounted (ctx.get("settings") has no update method)',
        );
      }
      return writePayloadThroughService(
        settings,
        payload,
        () => revisionOfService(describe()),
      );
    },
  };
}

/** A successfully read pre-plugin row (absence included); unreadable is not one. */
export type SubagentModelSelectionBootRow = Exclude<
  SubagentModelSelectionSnapshot,
  { readonly status: "unreadable" }
>;

/** The last payload this plugin successfully wrote. */
export interface SubagentModelSelectionLastWritten {
  readonly payload: SubagentModelSelectionPayload;
  readonly revision?: number;
}

export type SubagentModelSelectionRestoreOutcome =
  | { readonly kind: "left-absent" }
  | { readonly kind: "left-unreadable"; readonly detail: string }
  | { readonly kind: "left-external-edit"; readonly detail: string }
  | { readonly kind: "left-no-writes" }
  | {
      readonly kind: "restored-boot";
      readonly payload: SubagentModelSelectionPayload;
      readonly revision?: number;
    }
  | { readonly kind: "restored-neutral"; readonly revision?: number }
  | {
      readonly kind: "healed-invalid";
      readonly detail: string;
      readonly revision?: number;
    }
  | {
      readonly kind: "write-failed";
      readonly attempted: "boot" | "neutral";
      readonly error: string;
    }
  | {
      readonly kind: "write-timeout";
      readonly attempted: "boot" | "neutral";
      readonly timeoutMs: number;
    }
  | {
      /**
       * The in-transaction write could not run (nested HMR transaction or an
       * exhausted conflict retry). A bounded background repair was scheduled;
       * it re-inspects the row and writes only if the stale value is still
       * there.
       */
      readonly kind: "deferred-restore";
      readonly attempted: "boot" | "neutral";
      readonly error: string;
    };

function payloadsEqual(
  left: SubagentModelSelectionPayload,
  right: SubagentModelSelectionPayload,
): boolean {
  if (left.enabled !== right.enabled) return false;
  if (left.allowedModels.length !== right.allowedModels.length) return false;
  return left.allowedModels.every((route, index) => {
    const other = right.allowedModels[index];
    return (
      other !== undefined &&
      route.provider === other.provider &&
      route.model === other.model
    );
  });
}

/** The durable state in one warning-safe phrase. */
function describeDurableState(row: SubagentModelSelectionSnapshot): string {
  switch (row.status) {
    case "absent":
      return "is absent";
    case "valid":
      return "holds " + describeRow(row);
    case "invalid":
      return "is invalid (" + row.detail + ")";
    case "unreadable":
      return "could not be re-read (" + row.detail + ")";
  }
}

function describeRow(row: SubagentModelSelectionSnapshot): string {
  switch (row.status) {
    case "absent":
      return "absent";
    case "valid":
      return (
        "enabled=" + String(row.payload.enabled) + ", " +
        String(row.payload.allowedModels.length) + " allowed route(s)"
      );
    case "invalid":
      return "invalid: " + row.detail;
    case "unreadable":
      return "unreadable: " + row.detail;
  }
}

/**
 * The ONE bound on the teardown restore write: unload/HMR must not hang
 * forever when the settings service never settles. Normal operation (action,
 * reconcile, boot heal) is never timed.
 */
export const RESTORE_WRITE_TIMEOUT_MS = 5000;

/** Test-only override for the bounded restore write. */
export interface SubagentModelSelectionRestoreOptions {
  readonly writeTimeoutMs?: number;
  /**
   * Durable patch-file view, used ONLY to verify a restore write that
   * rejected or timed out. The settings service can reject `update` after
   * its atomic patch write landed: the post-write `describe()` readback runs
   * on a service that a second signal's handover is concurrently tearing
   * down. That is a landed restore, not a failed one, and the profile patch
   * file is the one source that still answers after the service is dead.
   */
  readonly inspectDurable?: () => SubagentModelSelectionSnapshot;
}

class RestoreWriteTimeoutError extends Error {
  constructor(timeoutMs: number) {
    super(
      "the restore write did not finish within " + String(timeoutMs) + "ms",
    );
    this.name = "RestoreWriteTimeoutError";
  }
}

/** Total: a missing or throwing durable reader is an unreadable snapshot. */
function durableSnapshot(
  inspectDurable: (() => SubagentModelSelectionSnapshot) | undefined,
): SubagentModelSelectionSnapshot {
  if (inspectDurable === undefined) {
    return {
      status: "unreadable",
      detail: "no durable profile patch reader was supplied for the restore write",
    };
  }
  try {
    return inspectDurable();
  } catch (error) {
    return {
      status: "unreadable",
      detail: "the durable profile patch read threw: " + settingsErrorMessage(error),
    };
  }
}

type RestoreWriteResult =
  | { readonly ok: true; readonly revision?: number }
  | {
      readonly ok: false;
      readonly error: string;
      readonly timedOut: boolean;
      /**
       * The seam rejected the write before it could land because it ran
       * inside the caller's HMR transaction (or the editor raced it twice).
       * The index-level restore may still be needed, but only later.
       */
      readonly retryable: boolean;
    };

/**
 * Bound one restore write. The seam's own one-conflict retry stays inside
 * `seam.write`; only the whole operation is capped. The pending write keeps
 * its race handlers attached, so a late rejection stays observed.
 */
async function writeRestorePayload(
  seam: Pick<SubagentModelSelectionSettingsSeam, "write">,
  payload: SubagentModelSelectionPayload,
  timeoutMs: number,
): Promise<RestoreWriteResult> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(
      () => reject(new RestoreWriteTimeoutError(timeoutMs)),
      timeoutMs,
    );
  });
  try {
    const revision = await Promise.race([seam.write(payload), timeout]);
    return { ok: true, ...revisionField(revision) };
  } catch (error) {
    return {
      ok: false,
      error: settingsErrorMessage(error),
      timedOut: error instanceof RestoreWriteTimeoutError,
      retryable:
        !(error instanceof RestoreWriteTimeoutError) &&
        isRetryableRestoreWriteError(error),
    };
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

function restoreRecoveryText(): string {
  return (
    "Recovery: set " +
    SUBAGENT_MODEL_SELECTION_SETTINGS_NAMESPACE +
    " to " +
    JSON.stringify(NEUTRAL_SUBAGENT_MODEL_SELECTION_SETTINGS) +
    " in the settings page (or remove that entry)."
  );
}

/**
 * The bounded deferred repair schedule, as attempt offsets from the failed
 * in-transaction write. The gap waits are derived (0, 250, 750, 2000 ms), so
 * the fourth and final attempt is roughly 3 s after dispose returned. Four
 * attempts and no more: the HMR transaction that blocked the write is
 * expected to close in the first event-loop turn, and the later attempts
 * cover a slower reconcile.
 */
export const DEFERRED_RESTORE_RETRY_OFFSETS_MS = [0, 250, 1000, 3000] as const;

interface DeferredRestorePlan {
  /**
   * The pinned seam. It resolves the settings services once, so this closure
   * needs no Cordis context and survives the plugin's disposal.
   */
  readonly seam: Pick<SubagentModelSelectionSettingsSeam, "inspect" | "write">;
  /** The payload the interrupted restore was trying to write. */
  readonly target: SubagentModelSelectionPayload;
  /** The payload this plugin last wrote (undefined for the invalid heal). */
  readonly stale: SubagentModelSelectionPayload | undefined;
  readonly writeTimeoutMs: number;
  readonly warn: (message: string) => void;
}

type DeferredRestoreAttemptResult =
  | { readonly kind: "settled" }
  | { readonly kind: "stop" }
  | { readonly kind: "retry"; readonly error: string };

/**
 * One deferred attempt: re-inspect FIRST and write only when the plugin's own
 * write (or an invalid row) is still there. A valid external edit means the
 * row no longer needs changing and the repair stops. Writes go through the
 * ordinary seam, so every update is still guarded by the live revision.
 */
async function deferredRestoreAttempt(
  plan: DeferredRestorePlan,
): Promise<DeferredRestoreAttemptResult> {
  let row: SubagentModelSelectionSnapshot;
  try {
    row = plan.seam.inspect();
  } catch (error) {
    return { kind: "retry", error: settingsErrorMessage(error) };
  }
  if (row.status === "unreadable") {
    return { kind: "retry", error: row.detail };
  }
  if (row.status === "absent") {
    // Nothing is there to grant the stale allowlist; never create a row.
    return { kind: "stop" };
  }
  if (row.status === "valid" && payloadsEqual(row.payload, plan.target)) {
    return { kind: "settled" };
  }
  const stillNeedsRestore =
    row.status === "invalid" ||
    (plan.stale !== undefined &&
      row.status === "valid" &&
      payloadsEqual(row.payload, plan.stale));
  if (!stillNeedsRestore) {
    // A valid row this plugin did not write: an external edit wins.
    return { kind: "stop" };
  }
  const write = await writeRestorePayload(
    plan.seam,
    plan.target,
    plan.writeTimeoutMs,
  );
  return write.ok
    ? { kind: "settled" }
    : { kind: "retry", error: write.error };
}

function deferredRestoreSuccessText(
  target: SubagentModelSelectionPayload,
): string {
  return (
    "model-choice settings restore: the deferred restore write succeeded after the settings editor's HMR transaction ended; the DSH settings row " +
    SUBAGENT_MODEL_SELECTION_SETTINGS_NAMESPACE +
    " now holds " +
    JSON.stringify(target) +
    "."
  );
}

function deferredRestoreFailureText(
  attempts: number,
  lastError: string,
): string {
  return (
    "model-choice settings restore: the deferred restore write did not succeed after " +
    String(attempts) +
    " bounded attempts (" +
    lastError +
    "); the DSH settings row " +
    SUBAGENT_MODEL_SELECTION_SETTINGS_NAMESPACE +
    " may still grant the stale allowlist. " +
    restoreRecoveryText()
  );
}

/**
 * Schedule at most four background retries and resolve immediately. The
 * closure captures the pinned seam, the target/stale payloads, the timeout
 * and the log sink only — no plugin context, no live plugin state. It never
 * throws and never schedules more than the fixed offsets, so dispose stays
 * prompt and no timer outlives the bounded window.
 */
function scheduleDeferredRestore(plan: DeferredRestorePlan): void {
  const offsets = DEFERRED_RESTORE_RETRY_OFFSETS_MS;
  let finished = false;
  let lastError = "the settings row could not be re-read";
  const settle = (message: string | undefined): void => {
    if (finished) return;
    finished = true;
    if (message === undefined) return;
    try {
      plan.warn(message);
    } catch {
      // A broken log sink must never turn the deferred repair into a throw.
    }
  };
  const run = (index: number): void => {
    const wait =
      index === 0
        ? offsets[0]!
        : Math.max(0, offsets[index]! - offsets[index - 1]!);
    setTimeout(() => {
      if (finished) return;
      const failed = (error: string): void => {
        if (finished) return;
        lastError = error;
        if (index + 1 >= offsets.length) {
          settle(deferredRestoreFailureText(offsets.length, lastError));
        } else {
          run(index + 1);
        }
      };
      void deferredRestoreAttempt(plan)
        .then((result) => {
          if (finished) return;
          if (result.kind === "settled") {
            settle(deferredRestoreSuccessText(plan.target));
          } else if (result.kind === "stop") {
            settle(undefined);
          } else {
            failed(result.error);
          }
        })
        .catch((error: unknown) => failed(settingsErrorMessage(error)));
    }, wait);
  };
  run(0);
}

/**
 * After a successful restore write, do exactly ONE bounded re-inspect and at
 * most ONE correction write. A write that was already in flight can land
 * after the restore and re-widen the row; a second late landing is logged as
 * residual and accepted (no loop).
 */
async function correctLateRestoreWrite(
  seam: Pick<SubagentModelSelectionSettingsSeam, "inspect" | "write">,
  target: SubagentModelSelectionPayload,
  writeTimeoutMs: number,
  warn: (message: string) => void,
): Promise<{ readonly revision?: number }> {
  const read = (): SubagentModelSelectionSnapshot => {
    try {
      return seam.inspect();
    } catch (error) {
      return { status: "unreadable", detail: settingsErrorMessage(error) };
    }
  };
  const first = read();
  if (first.status === "valid" && payloadsEqual(first.payload, target)) {
    return {};
  }
  if (first.status === "unreadable") {
    warn(
      "model-choice settings restore: the DSH settings row " +
        SUBAGENT_MODEL_SELECTION_SETTINGS_NAMESPACE +
        " could not be re-read after restore (" +
        first.detail +
        "); a late write could not be checked.",
    );
    return {};
  }
  const landed = describeRow(first);
  const rewrite = await writeRestorePayload(seam, target, writeTimeoutMs);
  if (!rewrite.ok) {
    warn(
      "model-choice settings restore: a late settings write landed after restore (" +
        landed +
        ") but the one correction write failed (" +
        rewrite.error +
        ")" +
        (rewrite.timedOut
          ? " — timed out after " + String(writeTimeoutMs) + "ms"
          : "") +
        "; the DSH settings row " +
        SUBAGENT_MODEL_SELECTION_SETTINGS_NAMESPACE +
        " was left as it is.",
    );
    return {};
  }
  warn(
    "model-choice settings restore: a late settings write landed after restore (" +
      landed +
      "); the DSH settings row " +
      SUBAGENT_MODEL_SELECTION_SETTINGS_NAMESPACE +
      " was rewritten once to the restored value " +
      JSON.stringify(target) +
      ".",
  );
  const again = read();
  if (again.status === "valid" && payloadsEqual(again.payload, target)) {
    return { ...revisionField(rewrite.revision) };
  }
  const residual =
    again.status === "unreadable" ? "unreadable: " + again.detail : describeRow(again);
  warn(
    "model-choice settings restore: a late settings write still landed after one correction (" +
      residual +
      "); the DSH settings row " +
      SUBAGENT_MODEL_SELECTION_SETTINGS_NAMESPACE +
      " may not match the restored value; no further write was attempted.",
  );
  return { ...revisionField(rewrite.revision) };
}

/**
 * Teardown restore, extracted so the plugin only owns wiring. Reads the row
 * fresh, then:
 * - absent: nothing to do (never creates a row);
 * - invalid (native DSH would throw on it): heals the row to the neutral
 *   payload even when it differs from this plugin's last write;
 * - changed after this plugin's last write and VALID: leaves it untouched and
 *   says so (a valid external edit is respected);
 * - equal to the last write and the pre-plugin row was valid: writes that
 *   exact payload back;
 * - equal to the last write and the pre-plugin row was absent/invalid/unknown:
 *   writes the neutral payload.
 * Every write is bounded by {@link RESTORE_WRITE_TIMEOUT_MS}; a timeout logs a
 * recovery line and lets teardown continue. A rejected or timed-out write is
 * NOT taken as proof the row lost the target: a second signal's handover can
 * deactivate `configEditor` after the atomic patch write landed but before the
 * settings service's own post-write readback, so a failed `update` may still
 * have restored the row. The profile patch file is re-read first; a row that
 * already holds the target is a successful restore and stays silent. Only a
 * row the durable read shows as absent, widened, invalid, or unreadable reaches
 * the warning path, and never throws.
 *
 * If the failure is the settings editor refusing the write because it is
 * nested inside the caller's HMR transaction (or the one immediate conflict
 * retry was itself raced), the restore does NOT log manual recovery: it
 * schedules {@link DEFERRED_RESTORE_RETRY_OFFSETS_MS} background attempts
 * against the pinned seam and returns a `deferred-restore` outcome at once.
 * The unload can finish, the transaction closes, and the deferred closure
 * re-inspects the row and writes only while the plugin's own value (or an
 * invalid row) is still there. That is the only path that outlives dispose;
 * it is fixed-length, never throws, and logs exactly one success or one final
 * failure line.
 */
export async function restoreSubagentModelSelectionSettings(
  seam: Pick<SubagentModelSelectionSettingsSeam, "inspect" | "write">,
  boot: SubagentModelSelectionBootRow | undefined,
  lastWritten: SubagentModelSelectionLastWritten | undefined,
  warn: (message: string) => void,
  options: SubagentModelSelectionRestoreOptions = {},
): Promise<SubagentModelSelectionRestoreOutcome> {
  const requestedTimeout = options.writeTimeoutMs;
  const writeTimeoutMs =
    typeof requestedTimeout === "number" &&
    Number.isFinite(requestedTimeout) &&
    requestedTimeout > 0
      ? requestedTimeout
      : RESTORE_WRITE_TIMEOUT_MS;
  let row: SubagentModelSelectionSnapshot;
  try {
    row = seam.inspect();
  } catch (error) {
    row = { status: "unreadable", detail: settingsErrorMessage(error) };
  }
  if (row.status === "unreadable") {
    // A deployment with no settings service has nothing to restore and the
    // stock consumer is absent too; only warn when this plugin had proven a
    // row was readable earlier (boot snapshot / a write).
    if (boot !== undefined || lastWritten !== undefined) {
      warn(
        "model-choice settings restore: the DSH settings row " +
          SUBAGENT_MODEL_SELECTION_SETTINGS_NAMESPACE +
          " could not be read (" +
          row.detail +
          "); it was left untouched.",
      );
    }
    return { kind: "left-unreadable", detail: row.detail };
  }
  if (row.status === "absent") return { kind: "left-absent" };
  if (row.status === "invalid") {
    // Native DSH refuses explicit selection on this row until it is healed, so ending
    // teardown with it in place bricks session creation. Heal it even if the
    // plugin never wrote it or someone else last touched it.
    const heal = await writeRestorePayload(
      seam,
      NEUTRAL_SUBAGENT_MODEL_SELECTION_SETTINGS,
      writeTimeoutMs,
    );
    if (heal.ok) {
      warn(
        "model-choice settings restore: the DSH settings row " +
          SUBAGENT_MODEL_SELECTION_SETTINGS_NAMESPACE +
          " is invalid (" +
          row.detail +
          ") and native DSH refuses explicit selection on that row until it is healed; it was healed to the neutral payload " +
          JSON.stringify(NEUTRAL_SUBAGENT_MODEL_SELECTION_SETTINGS) +
          ".",
      );
      const late = await correctLateRestoreWrite(
        seam,
        NEUTRAL_SUBAGENT_MODEL_SELECTION_SETTINGS,
        writeTimeoutMs,
        warn,
      );
      return {
        kind: "healed-invalid",
        detail: row.detail,
        ...revisionField(late.revision ?? heal.revision),
      };
    }
    if (heal.retryable) {
      // The settings editor's HMR transaction is still open, so this write
      // cannot land from inside dispose. Schedule the bounded repair against
      // the pinned seam and let the unload finish so the transaction closes.
      scheduleDeferredRestore({
        seam,
        target: NEUTRAL_SUBAGENT_MODEL_SELECTION_SETTINGS,
        stale: undefined,
        writeTimeoutMs,
        warn,
      });
      return {
        kind: "deferred-restore",
        attempted: "neutral",
        error: heal.error,
      };
    }
    warn(
      "model-choice settings restore: the invalid DSH settings row " +
        SUBAGENT_MODEL_SELECTION_SETTINGS_NAMESPACE +
        " could not be healed to neutral (" +
        heal.error +
        ")" +
        (heal.timedOut
          ? " — the bounded restore write timed out after " +
            String(writeTimeoutMs) +
            "ms"
          : "") +
        "; explicit selection and model-discovery calls keep failing with INVALID_MODEL_SELECTION_SETTINGS until it is repaired. " +
        restoreRecoveryText(),
    );
    return heal.timedOut
      ? { kind: "write-timeout", attempted: "neutral", timeoutMs: writeTimeoutMs }
      : { kind: "write-failed", attempted: "neutral", error: heal.error };
  }
  if (lastWritten === undefined) {
    return { kind: "left-no-writes" };
  }
  if (!payloadsEqual(row.payload, lastWritten.payload)) {
    const detail = describeRow(row);
    warn(
      "model-choice settings restore: the DSH settings row " +
        SUBAGENT_MODEL_SELECTION_SETTINGS_NAMESPACE +
        " changed after the plugin's last write (" +
        detail +
        "); it was left untouched.",
    );
    return { kind: "left-external-edit", detail };
  }
  const restoreBoot = boot !== undefined && boot.status === "valid";
  const attempted: "boot" | "neutral" = restoreBoot ? "boot" : "neutral";
  const target = restoreBoot
    ? boot.payload
    : NEUTRAL_SUBAGENT_MODEL_SELECTION_SETTINGS;
  const write = await writeRestorePayload(seam, target, writeTimeoutMs);
  if (write.ok) {
    // One bounded late-write check: a pre-block write that was still in
    // flight can land after this restore and re-widen the row.
    const late = await correctLateRestoreWrite(
      seam,
      target,
      writeTimeoutMs,
      warn,
    );
    const revision = late.revision ?? write.revision;
    return restoreBoot
      ? { kind: "restored-boot", payload: target, ...revisionField(revision) }
      : { kind: "restored-neutral", ...revisionField(revision) };
  }
  if (write.retryable) {
    // The seam refused the write before it could reach the row (nested inside
    // the caller's HMR transaction, or the editor raced it twice). Dispose
    // must return promptly so that transaction can close; a durable read
    // cannot prove a landed write here, so schedule the bounded background
    // repair directly. It re-inspects and writes only if the stale value is
    // still there.
    scheduleDeferredRestore({
      seam,
      target,
      stale: lastWritten.payload,
      writeTimeoutMs,
      warn,
    });
    return { kind: "deferred-restore", attempted, error: write.error };
  }
  // A rejected/timed-out write is NOT proof the row lost the target payload.
  // The settings service's own post-write readback can throw after the atomic
  // patch write already landed (a second signal hands the tree to dsh's
  // shutdown controller, which deactivates configEditor). Read the durable
  // patch before claiming anything about the row: a row that already holds
  // the target is a successful restore, and an absent row grants nothing.
  const durable = durableSnapshot(options.inspectDurable);
  if (durable.status === "valid" && payloadsEqual(durable.payload, target)) {
    // The write landed; only the service-side readback failed. Report the
    // row as it is on disk and stay silent: a successful restore is not a
    // warning.
    return restoreBoot
      ? { kind: "restored-boot", payload: target }
      : { kind: "restored-neutral" };
  }
  if (durable.status === "absent") return { kind: "left-absent" };
  if (durable.status === "invalid") {
    warn(
      "model-choice settings restore: the DSH settings row " +
        SUBAGENT_MODEL_SELECTION_SETTINGS_NAMESPACE +
        " is invalid (" +
        durable.detail +
        ") after the restore write " +
        (write.timedOut
          ? "timed out after " + String(writeTimeoutMs) + "ms"
          : "failed (" + write.error + ")") +
        "; native DSH throws on that row at top-level session creation. " +
        restoreRecoveryText(),
    );
    return write.timedOut
      ? { kind: "write-timeout", attempted, timeoutMs: writeTimeoutMs }
      : { kind: "write-failed", attempted, error: write.error };
  }
  if (write.timedOut) {
    warn(
      "model-choice settings restore: writing the DSH settings row " +
        SUBAGENT_MODEL_SELECTION_SETTINGS_NAMESPACE +
        " did not finish within " +
        String(writeTimeoutMs) +
        "ms (the bounded restore write); the durable row " +
        describeDurableState(durable) +
        " and may still grant the stale allowlist. " +
        restoreRecoveryText(),
    );
    return { kind: "write-timeout", attempted, timeoutMs: writeTimeoutMs };
  }
  warn(
    "model-choice settings restore: writing the DSH settings row " +
      SUBAGENT_MODEL_SELECTION_SETTINGS_NAMESPACE +
      " failed after one conflict retry (" +
      write.error +
      "); the durable row " +
      describeDurableState(durable) +
      " and may still grant the stale allowlist. " +
      restoreRecoveryText(),
  );
  return { kind: "write-failed", attempted, error: write.error };
}
