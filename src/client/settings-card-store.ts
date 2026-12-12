/**
 * The plugin's configuration row: registration data + the form model behind
 * it (ticket 47).
 *
 * dsh 0.2.1 renders a plugin row's configuration from the keyed
 * `plugins.row.config` slot: the Plugins page keys the cell
 * `<package name>#<row id>` (`dsh-client-ui-plugin-manager`
 * `lib/client.js:27-29`) and passes the entry's accepted snapshot and its
 * one atomic write verb as owner props (`slot-contract.d.ts:165-169`,
 * `:202-208`). The row id, the Loader entry id, and the Host settings
 * namespace must be the same string, or the page renders no configure control.
 *
 * So the entry's `key` is `<package name>#<settings namespace>` and it edits
 * the form the page hands it — never a client service of its own.
 *
 * Honesty rules this model encodes:
 * - no form, or an `unavailable` snapshot, yields `available: false` — the
 *   card renders NOTHING, the opposite of a disabled card a user cannot act
 *   on;
 * - the rendered text is the draft, so what is on screen is exactly what a save
 *   would write;
 * - `overridden` is PRESENCE in the raw user layer, not a value comparison —
 *   an override equal to the composition default is still an override, so an
 *   empty draft means "clear" and lets the field re-inherit the composition
 *   layer;
 * - a draft the field does not accept BLOCKS the save instead of being dropped;
 * - a save is ONE `mutate(ops, revision)` call; a `false` answer or a
 *   FRESH read-back (a new snapshot AND a changed Host revision) that
 *   disagrees with what was staged keeps the drafts and says so, rather than
 *   reporting a success the document does not carry. A republished snapshot
 *   at the same revision is the same document and settles nothing;
 * - an accepted write is never called "Not saved" on the strength of the
 *   pre-save snapshot the page handed in at the last render. A plain-object
 *   `form.state` cannot read the document now, so verification defers to the
 *   next snapshot the page hands in (`attach`); a live `getSnapshot`, when a
 *   form offers one, settles it immediately.
 *
 * Pure registration data + pure model: no React, no DOM, no Cordis (tests
 * assert this module directly, offline, S8). The component factory that
 * consumes these view models lives in `settings-card.tsx`.
 */

import { CLIENT_MODULE_ID } from "./wrapper.js";
import type {
  ConfigFormSnapshotLike,
  ConfigPageFormLike,
  SettingsPathOpLike,
} from "./context.js";
import { LOCALE_NAMESPACE } from "./overlay.js";

/**
 * The shipped keyed slot for one plugin row's configuration page. dsh-owned;
 * never an invented slot name. The Plugins page declares it while its `main`
 * entry is mounted (`dsh-client-ui-plugin-manager/lib/client.js:4440-4444`).
 */
export const PLUGINS_ROW_CONFIG_SLOT = "plugins.row.config";

/**
 * Registration options for the keyed card entry. Keyed entries carry `key`
 * instead of the list entries' `id`/`order`.
 */
export interface SettingsCardRegistrationOptions {
  /** The shipped slot key this entry renders into. */
  readonly name: string;
  /** The keyed cell: `<package name>#<row id>`, both as the Host serves them. */
  readonly key: string;
  /** Locale namespace declared on the entry so the kit's `t` seat binds. */
  readonly locale: string;
}

/**
 * Build the card's `plugins.row.config` registration options. The package
 * name is the scanned module id; the row id is the plugin's settings
 * namespace, which the profile patch, the Loader entry, and the Host form all
 * share.
 */
export function settingsCardRegistration(): SettingsCardRegistrationOptions {
  return {
    name: PLUGINS_ROW_CONFIG_SLOT,
    key: `${CLIENT_MODULE_ID}#${LOCALE_NAMESPACE}`,
    locale: LOCALE_NAMESPACE,
  };
}

/** Card chrome copy keys. */
export const SETTINGS_CARD_TITLE_KEY = "settings.card.title";
export const SETTINGS_CARD_DESCRIPTION_KEY = "settings.card.description";
export const SETTINGS_CARD_EXPAND_KEY = "settings.card.expand";
export const SETTINGS_CARD_COLLAPSE_KEY = "settings.card.collapse";
export const SETTINGS_CARD_UNSAVED_KEY = "settings.card.unsaved";
export const SETTINGS_CARD_READONLY_KEY = "settings.card.readonly";
export const SETTINGS_CARD_SAVE_KEY = "settings.card.save";
export const SETTINGS_CARD_DISCARD_KEY = "settings.card.discard";
export const SETTINGS_CARD_FAILED_KEY = "settings.card.failed";

/** Per-field control copy keys (shared by both field kinds). */
export const SETTINGS_CARD_OVERRIDDEN_KEY = "settings.card.overridden";
export const SETTINGS_CARD_RESET_KEY = "settings.card.reset";
export const SETTINGS_CARD_INVALID_KEY = "settings.card.invalid";
/**
 * Round C item 5: the specific below-minimum copy. The card used to accept
 * any finite number, so a draft the Host schema rejects only failed at save
 * time with the generic "Not saved"; a below-min draft now names the floor
 * on the field itself. `{min}` is the schema's minimum.
 */
export const SETTINGS_CARD_INVALID_MIN_KEY = "settings.card.invalid.min";
/** Shown for an empty route set: empty means "Inherited", never "none". */
export const SETTINGS_CARD_INHERITED_KEY = "settings.card.inherited";
/** Shown when the live catalog answers no routes at all. */
export const SETTINGS_CARD_ROUTES_EMPTY_KEY = "settings.card.routesEmpty";
/** Suffix on a configured route the live catalog no longer offers. */
export const SETTINGS_CARD_ROUTE_UNAVAILABLE_KEY =
  "settings.card.routeUnavailable";

/** One write a staged draft plans. An empty draft stages a clear. */
export type SettingsCardWrite =
  | { readonly kind: "set"; readonly field: string; readonly value: unknown }
  | { readonly kind: "clear"; readonly field: string };

/**
 * How one schema field converts between its stored value and its draft text.
 * `format` renders the effective value (user layer over composition layer over
 * schema default) and the empty string when there is none; `parse` returns the
 * write the draft stages, or undefined when the field does not accept it.
 */
/** The localized reason a draft is refused, plus any `{placeholder}` values. */
export interface SettingsCardInvalid {
  readonly key: string;
  readonly values?: Readonly<Record<string, string>>;
}

export interface SettingsCardFieldSpec {
  /** Field name inside the namespace section. */
  readonly field: string;
  /** Which control the card renders for this field. */
  readonly kind: "boolean" | "number" | "string" | "routes";
  /** Locale key of the visible label. */
  readonly labelKey: string;
  /** Locale key of the one-line explanation under the control. */
  readonly hintKey: string;
  /**
   * The schema's lower bound, when it declares one (`z.number().min(n)`).
   * Round C item 5: carried so a below-min draft is refused HERE with the
   * field-level copy, instead of passing the card and failing at the Host.
   */
  readonly min?: number;
  /**
   * True when the field accepts whole numbers only. Round C item 5: a
   * fractional millisecond draft is refused here, not at the Host.
   */
  readonly integer?: boolean;
  /** Render a stored value as draft text; "" when the section carries none. */
  format(value: unknown): string;
  /** The write this draft stages, or undefined when it is not accepted. */
  parse(text: string): SettingsCardWrite | undefined;
  /**
   * Why `parse` refused the draft, when it did. Absent means the generic
   * "Enter a whole number…" copy; a below-min draft names its floor instead.
   */
  reject?(text: string): SettingsCardInvalid | undefined;
}

/** Stored boolean → draft text. Anything unreadable renders as an empty draft. */
function formatBoolean(value: unknown): string {
  return typeof value === "boolean" ? (value ? "true" : "false") : "";
}

/**
 * Draft text → boolean write. The empty draft clears the field (it re-inherits
 * the composition layer) — the same convention the shipped card form uses for
 * every non-credential field (`card-form.d.ts` `numberField`/`textField`).
 */
function parseBoolean(field: string, text: string): SettingsCardWrite | undefined {
  const trimmed = text.trim();
  if (trimmed === "") return { kind: "clear", field };
  if (trimmed === "true") return { kind: "set", field, value: true };
  if (trimmed === "false") return { kind: "set", field, value: false };
  return undefined;
}

/** Stored number → draft text (only a finite number renders a draft). */
function formatNumber(value: unknown): string {
  return typeof value === "number" && Number.isFinite(value) ? String(value) : "";
}

interface NumberConstraints {
  readonly min?: number;
  readonly integer?: boolean;
}

/**
 * Round C item 5: why a number draft is not a value the schema accepts.
 * Empty is a clear (never a refusal). A below-minimum draft names its floor
 * so the field can say what to type; a non-integer or non-numeric draft keeps
 * the generic copy.
 */
function rejectNumberDraft(
  constraints: NumberConstraints,
  text: string,
): SettingsCardInvalid | undefined {
  const trimmed = text.trim();
  if (trimmed === "") return undefined;
  const value = Number(trimmed);
  if (!Number.isFinite(value)) return { key: SETTINGS_CARD_INVALID_KEY };
  if (constraints.integer === true && !Number.isInteger(value)) {
    return { key: SETTINGS_CARD_INVALID_KEY };
  }
  if (constraints.min !== undefined && value < constraints.min) {
    return {
      key: SETTINGS_CARD_INVALID_MIN_KEY,
      values: { min: String(constraints.min) },
    };
  }
  return undefined;
}

/**
 * Draft text → number write. Empty means clear; anything the field's min (and
 * whole-number requirement) refuses blocks the save rather than being
 * silently dropped, coerced, or discovered later by the Host as "Not saved".
 */
function parseNumber(
  field: string,
  text: string,
  constraints: NumberConstraints = {},
): SettingsCardWrite | undefined {
  if (rejectNumberDraft(constraints, text) !== undefined) return undefined;
  const trimmed = text.trim();
  if (trimmed === "") return { kind: "clear", field };
  return { kind: "set", field, value: Number(trimmed) };
}

/** Stored string → draft text, verbatim. Anything unreadable renders empty. */
function formatString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/**
 * Draft text → string write (ticket 113 `inboxDir`). Empty means clear; the
 * trimmed text stages verbatim otherwise — every non-empty string is a
 * string, so nothing but emptiness blocks the save.
 */
function parseString(field: string, text: string): SettingsCardWrite | undefined {
  const trimmed = text.trim();
  if (trimmed === "") return { kind: "clear", field };
  return { kind: "set", field, value: trimmed };
}

/** One route value as the card and the wire carry it. */
export interface SettingsCardRoute {
  readonly provider: string;
  readonly model: string;
  /** Stored level id; absent means "let the model resolve its own default". */
  readonly reasoningEffort?: string;
}

/** One reasoning level a model declares; never synthesized by this module. */
export interface SettingsCardReasoningLevel {
  readonly id: string;
  readonly name?: string;
  readonly description?: string;
}

/** One checkbox option in the routes control. */
export interface SettingsCardRouteOption extends SettingsCardRoute {
  readonly label?: string;
  /** False when the live catalog no longer offers the route. */
  readonly offered: boolean;
  readonly reasoningEfforts?: readonly SettingsCardReasoningLevel[];
  readonly defaultReasoningEffort?: string;
}

/** Normalize one unknown candidate; undefined when it is not a route. */
function asRouteOption(value: unknown): SettingsCardRouteOption | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return undefined;
  }
  const record = value as Record<string, unknown>;
  const provider = record["provider"];
  const model = record["model"];
  if (typeof provider !== "string" || provider.trim() === "") return undefined;
  if (typeof model !== "string" || model.trim() === "") return undefined;
  const label = record["label"];
  const offered = record["offered"];
  const rawEffort = record["reasoningEffort"];
  const reasoningEffort =
    typeof rawEffort === "string" ? rawEffort.trim() : "";
  const reasoningEfforts = asReasoningLevels(record["reasoningEfforts"]);
  const rawDefault = record["defaultReasoningEffort"];
  const defaultReasoningEffort =
    typeof rawDefault === "string" &&
    reasoningEfforts !== undefined &&
    reasoningEfforts.some((level) => level.id === rawDefault)
      ? rawDefault
      : undefined;
  return {
    provider: provider.trim(),
    model: model.trim(),
    ...(typeof label === "string" && label.trim() !== ""
      ? { label: label.trim() }
      : {}),
    ...(reasoningEffort === "" ? {} : { reasoningEffort }),
    ...(reasoningEfforts === undefined ? {} : { reasoningEfforts }),
    ...(defaultReasoningEffort === undefined
      ? {}
      : { defaultReasoningEffort }),
    offered: offered !== false,
  };
}

function asReasoningLevels(
  value: unknown,
): readonly SettingsCardReasoningLevel[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const levels: SettingsCardReasoningLevel[] = [];
  const seen = new Set<string>();
  for (const candidate of value) {
    if (typeof candidate !== "object" || candidate === null) continue;
    const record = candidate as Record<string, unknown>;
    const id = typeof record["id"] === "string" ? record["id"].trim() : "";
    if (id === "" || seen.has(id)) continue;
    seen.add(id);
    const name = record["name"];
    const description = record["description"];
    levels.push({
      id,
      ...(typeof name === "string" && name.trim() !== ""
        ? { name: name.trim() }
        : {}),
      ...(typeof description === "string" && description.trim() !== ""
        ? { description: description.trim() }
        : {}),
    });
  }
  return levels.length === 0 ? undefined : levels;
}

/**
 * Normalize a catalog listing into checkbox options: unreadable entries are
 * dropped and duplicate routes keep the first (offered) entry.
 */
export function normalizeRouteOptions(
  value: unknown,
): readonly SettingsCardRouteOption[] {
  if (!Array.isArray(value)) return [];
  const out: SettingsCardRouteOption[] = [];
  const seen = new Set<string>();
  for (const candidate of value) {
    const option = asRouteOption(candidate);
    if (option === undefined) continue;
    const key = option.provider + "\u0000" + option.model;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(option);
  }
  return out;
}

/** Stored route array → the draft text the routes control parses back. */
function formatRoutes(value: unknown): string {
  const routes = normalizeRouteOptions(value).map((route) => ({
    provider: route.provider,
    model: route.model,
    ...(route.reasoningEffort === undefined
      ? {}
      : { reasoningEffort: route.reasoningEffort }),
  }));
  return routes.length === 0 ? "" : JSON.stringify(routes);
}

/**
 * Draft text → route-array write. The empty draft (and `[]`) means clear, so
 * the field re-inherits the settings default: empty is "Inherited". A text
 * that is not a JSON array of `{provider, model}` objects blocks the save.
 */
function parseRoutes(field: string, text: string): SettingsCardWrite | undefined {
  const trimmed = text.trim();
  if (trimmed === "" || trimmed === "[]") return { kind: "clear", field };
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return undefined;
  }
  if (!Array.isArray(parsed)) return undefined;
  const routes: SettingsCardRoute[] = [];
  const seen = new Set<string>();
  for (const candidate of parsed) {
    const option = asRouteOption(candidate);
    if (option === undefined) return undefined;
    const key = option.provider + "\u0000" + option.model;
    if (seen.has(key)) continue;
    seen.add(key);
    routes.push({
      provider: option.provider,
      model: option.model,
      ...(option.reasoningEffort === undefined
        ? {}
        : { reasoningEffort: option.reasoningEffort }),
    });
  }
  if (routes.length === 0) return { kind: "clear", field };
  return { kind: "set", field, value: routes };
}

/** Stable checkbox key for one route. */
export function routeOptionKey(route: SettingsCardRoute): string {
  return route.provider + "\u0000" + route.model;
}

/** Rebuild a selected (possibly stale) route from its key. */
function routeOptionFromKey(
  key: string,
  level?: string,
): SettingsCardRouteOption {
  const [provider = "", model = ""] = key.split("\u0000");
  return {
    provider,
    model,
    ...(level === undefined ? {} : { reasoningEffort: level }),
    offered: false,
  };
}

/**
 * The routes a draft currently ticks. An unreadable draft ticks nothing here;
 * it still blocks the save (`invalid`), it is never silently dropped.
 */
export function draftRouteKeys(text: string): readonly string[] {
  const write = parseRoutes("", text);
  if (write === undefined || write.kind === "clear") return [];
  return (write.value as readonly SettingsCardRoute[]).map(
    (route) => route.provider + "\u0000" + route.model,
  );
}

/**
 * Toggle one route checkbox in a draft. Selected routes keep their draft
 * order; unticking the last one leaves the empty draft, which saves as a
 * clear (= Inherited) and therefore falls back to the settings default.
 * Unchanged rows keep their stored reasoning level.
 */
export function toggleRouteDraft(
  text: string,
  key: string,
  checked: boolean,
): string {
  const keys = draftRouteKeys(text);
  const existing = new Map<string, SettingsCardRoute>();
  for (const route of draftRouteValues(text)) {
    existing.set(routeOptionKey(route), route);
  }
  const next = checked
    ? [...keys.filter((candidate) => candidate !== key), key]
    : keys.filter((candidate) => candidate !== key);
  if (next.length === 0) return "";
  return JSON.stringify(
    next.map((candidate) => {
      const route = existing.get(candidate);
      if (route !== undefined) return route;
      const [provider = "", model = ""] = candidate.split("\u0000");
      return { provider, model };
    }),
  );
}

/** Parse a draft's selected routes, levels included; unreadable drafts are empty. */
export function draftRouteValues(text: string): readonly SettingsCardRoute[] {
  const write = parseRoutes("", text);
  if (write === undefined || write.kind === "clear") return [];
  return write.value as readonly SettingsCardRoute[];
}

/**
 * Store (or clear) one route's reasoning level in a draft. Picking a level on
 * an unticked row ticks (appends) it, mirroring the composer popover; an empty
 * level on an unticked row is a no-op, and on a ticked row removes the field,
 * which saves as "model default".
 */
export function setRouteReasoningDraft(
  text: string,
  key: string,
  level: string,
): string {
  const trimmed = level.trim();
  const current = draftRouteValues(text);
  let matched = false;
  const routes = current.map((route) => {
    if (routeOptionKey(route) !== key) return route;
    matched = true;
    return trimmed === ""
      ? { provider: route.provider, model: route.model }
      : {
          provider: route.provider,
          model: route.model,
          reasoningEffort: trimmed,
        };
  });
  if (!matched) {
    if (trimmed === "") return text;
    const [provider = "", model = ""] = key.split("\u0000");
    routes.push({ provider, model, reasoningEffort: trimmed });
  }
  return routes.length === 0 ? "" : JSON.stringify(routes);
}

/** One routes field spec (step 4), bound to its own field name. */
function routesFieldSpec(
  field: string,
  labelKey: string,
  hintKey: string,
): SettingsCardFieldSpec {
  return {
    field,
    kind: "routes",
    labelKey,
    hintKey,
    format: formatRoutes,
    parse: (text) => parseRoutes(field, text),
  };
}

/** One draft-text field spec of the given kind, bound to its own field name. */
function booleanFieldSpec(
  field: string,
  labelKey: string,
  hintKey: string,
): SettingsCardFieldSpec {
  return {
    field,
    kind: "boolean",
    labelKey,
    hintKey,
    format: formatBoolean,
    parse: (text) => parseBoolean(field, text),
  };
}

/** One number field spec, bound to its own field name and schema bounds. */
function numberFieldSpec(
  field: string,
  labelKey: string,
  hintKey: string,
  constraints: NumberConstraints = {},
): SettingsCardFieldSpec {
  return {
    field,
    kind: "number",
    labelKey,
    hintKey,
    ...(constraints.min !== undefined ? { min: constraints.min } : {}),
    ...(constraints.integer === true ? { integer: true } : {}),
    format: formatNumber,
    parse: (text) => parseNumber(field, text, constraints),
    reject: (text) => rejectNumberDraft(constraints, text),
  };
}

/** One string field spec (ticket 113), bound to its own field name. */
function stringFieldSpec(
  field: string,
  labelKey: string,
  hintKey: string,
): SettingsCardFieldSpec {
  return {
    field,
    kind: "string",
    labelKey,
    hintKey,
    format: formatString,
    parse: (text) => parseString(field, text),
  };
}

/**
 * The schema fields this card edits — EXACTLY the seven fields of the host
 * half's `Config` (`src/plugin.ts`: `enabled`,
 * `wakeCoalesceWindowMs`, `inboxEnabled`, `inboxDir`,
 * `inboxRescanIntervalMs`, `defaultTeamLeaderRoutes`,
 * `defaultSubagentRoutes`), in schema order. The pair
 * is pinned offline against `Config.dict`, so a field added to the schema
 * without a control fails the suite instead of silently rendering an editable
 * card that hides part of the namespace.
 *
 * The `enabled` hint phrases the flag as the SETTING: a saved change lands in
 * NEW chats, and a chat that is already the dispatcher keeps its flag (round C
 * item 1 made the flag live for the next activation, not a toggle of a running
 * session).
 */
export const SETTINGS_CARD_FIELDS: readonly SettingsCardFieldSpec[] = [
  booleanFieldSpec(
    "enabled",
    "settings.card.field.enabled.label",
    "settings.card.field.enabled.hint",
  ),
  // Round C item 5: schema bounds ride the spec. `min(0)` is the schema floor;
  // the unit is whole milliseconds, so a fractional draft is refused too.
  numberFieldSpec(
    "wakeCoalesceWindowMs",
    "settings.card.field.wakeCoalesceWindowMs.label",
    "settings.card.field.wakeCoalesceWindowMs.hint",
    { min: 0, integer: true },
  ),
  booleanFieldSpec(
    "inboxEnabled",
    "settings.card.field.inboxEnabled.label",
    "settings.card.field.inboxEnabled.hint",
  ),
  stringFieldSpec(
    "inboxDir",
    "settings.card.field.inboxDir.label",
    "settings.card.field.inboxDir.hint",
  ),
  // Round C item 5: the schema's `min(1000)` is carried, so 500 is refused on
  // the field with the below-minimum copy instead of failing at the Host.
  numberFieldSpec(
    "inboxRescanIntervalMs",
    "settings.card.field.inboxRescanIntervalMs.label",
    "settings.card.field.inboxRescanIntervalMs.hint",
    { min: 1000, integer: true },
  ),
  // Step 4 (ADR-0038): the cross-session allowed-route defaults. A route array
  // is one value; the card renders it as a checkbox multi-select of the live
  // catalog. Empty reads as "Inherited" because an empty set is exactly that.
  routesFieldSpec(
    "defaultTeamLeaderRoutes",
    "settings.card.field.defaultTeamLeaderRoutes.label",
    "settings.card.field.defaultTeamLeaderRoutes.hint",
  ),
  routesFieldSpec(
    "defaultSubagentRoutes",
    "settings.card.field.defaultSubagentRoutes.label",
    "settings.card.field.defaultSubagentRoutes.hint",
  ),
];

/**
 * The form-side input the model reads. Structural, and every descriptive
 * field is optional so a minimal form still works: an absent `writable` is
 * treated as not writable — never as permission.
 * Mirrors `ConfigFormSnapshotLike` in `context.ts`.
 */
export interface SettingsCardSnapshotInput {
  /** `loading` until the first accepted section; `unavailable` when the entry is not served. */
  readonly status: "loading" | "ready" | "unavailable";
  /** Last accepted schema-resolved section; undefined before the first acceptance. */
  readonly value?: unknown;
  /** Composition layer the Host resolved `value` over — what a cleared field reverts to. */
  readonly base?: unknown;
  /** Raw user layer as stored; a field's PRESENCE here marks it overridden. */
  readonly user?: unknown;
  /** Whether the Host document accepts writes. */
  readonly writable?: boolean;
}

/** One field as the card's control renders it. */
export interface SettingsCardFieldBox {
  readonly field: string;
  readonly kind: "boolean" | "number" | "string" | "routes";
  readonly labelKey: string;
  readonly hintKey: string;
  /** Draft text the control renders. */
  readonly text: string;
  /**
   * Checkbox state for a `boolean` field: what a save would leave there, or the
   * composition default after a staged clear. Null when nothing readable backs
   * either — the control renders indeterminate rather than asserting `false`.
   */
  readonly checked: boolean | null;
  /** Whether the raw user layer carries this field (presence, not comparison). */
  readonly overridden: boolean;
  /** Whether the draft is not a value this field accepts, which blocks the save. */
  readonly invalid: boolean;
  /**
   * Locale key of the reason when `invalid` is true. Usually the generic
   * number copy; a below-minimum number draft names its floor (round C 5).
   */
  readonly invalidKey: string;
  /** Placeholder values for `invalidKey` (e.g. `{ min }`). */
  readonly invalidValues: Readonly<Record<string, string>>;
  /**
   * Checkbox options for a `routes` field: the live catalog's routes plus any
   * configured route the catalog no longer offers (`offered: false`), so a
   * stale default stays visible and removable. Empty for other kinds.
   */
  readonly routeOptions: readonly SettingsCardRouteOption[];
  /** `provider\u0000model` keys the draft ticks; empty means Inherited. */
  readonly selectedKeys: readonly string[];
  /** The draft's selected routes, levels included. */
  readonly selectedRoutes: readonly SettingsCardRoute[];
}

/** The card's whole render model. */
export interface SettingsCardView {
  /** False while the namespace is not served or has accepted no section: render nothing. */
  readonly available: boolean;
  /** Whether the Host document accepts writes (memory mode never does). */
  readonly writable: boolean;
  /** Whether every draft is a value its field accepts. */
  readonly valid: boolean;
  readonly fields: readonly SettingsCardFieldBox[];
}

/** Empty view for the states that render nothing. */
const UNAVAILABLE_VIEW: SettingsCardView = {
  available: false,
  writable: false,
  valid: true,
  fields: [],
};

/** Narrow to a plain object record (arrays are not records here). */
function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return null;
  }
  return value as Record<string, unknown>;
}

/** Whether the raw user layer carries a field (PRESENCE is the override marker). */
function carries(resource: unknown, field: string): boolean {
  const record = asRecord(resource);
  return record !== null && Object.prototype.hasOwnProperty.call(record, field);
}

/**
 * Build the card's render model from one scope snapshot and the staged drafts.
 *
 * `available: false` (render nothing) covers `unavailable` — the namespace is
 * not exposed to this client, so there is nothing honest to edit — and a
 * `value` that is absent or not an object, i.e. a section the Host has not
 * accepted yet or one that does not carry our schema's shape. `writable`
 * requires the snapshot to say so; an absent flag is not permission.
 */
export function describeSettingsCard(
  snapshot: SettingsCardSnapshotInput,
  staged: ReadonlyMap<string, string>,
  routeOptionsInput: readonly SettingsCardRouteOption[] = [],
): SettingsCardView {
  if (snapshot.status === "unavailable") return UNAVAILABLE_VIEW;
  const section = asRecord(snapshot.value);
  if (section === null) return UNAVAILABLE_VIEW;

  const offeredOptions = normalizeRouteOptions(routeOptionsInput);
  const offeredKeys = new Set(offeredOptions.map((option) => routeOptionKey(option)));

  const fields: SettingsCardFieldBox[] = [];
  let valid = true;
  for (const spec of SETTINGS_CARD_FIELDS) {
    const draft = staged.get(spec.field);
    const effective = section[spec.field];
    const text = draft !== undefined ? draft : spec.format(effective);
    const write = spec.parse(text);
    if (write === undefined) valid = false;

    // What the control would show after a save: the staged write's value, the
    // composition default for a staged clear, the effective value when nothing
    // is staged. Null when none of those is a boolean — never a guessed `false`.
    let preview: unknown;
    if (draft === undefined) {
      preview = effective;
    } else if (write === undefined) {
      preview = undefined;
    } else {
      preview =
        write.kind === "set" ? write.value : asRecord(snapshot.base)?.[spec.field];
    }

    const selectedKeys = spec.kind === "routes" ? draftRouteKeys(text) : [];
    const selectedRoutes = spec.kind === "routes" ? draftRouteValues(text) : [];
    const selectedLevels = new Map(
      selectedRoutes.map((route) => [
        routeOptionKey(route),
        route.reasoningEffort,
      ]),
    );
    const routeOptions =
      spec.kind === "routes"
        ? [
            ...offeredOptions,
            ...selectedKeys
              .filter((key) => !offeredKeys.has(key))
              .map((key) => routeOptionFromKey(key, selectedLevels.get(key))),
          ]
        : [];

    // Round C item 5: a refused number draft can name the exact rule it broke
    // (the minimum), so the field says what to type instead of only that the
    // save is blocked. Every other refusal keeps the generic copy.
    const reject = write === undefined ? spec.reject?.(text) : undefined;
    const invalid = write === undefined;
    fields.push({
      field: spec.field,
      kind: spec.kind,
      labelKey: spec.labelKey,
      hintKey: spec.hintKey,
      text,
      checked: typeof preview === "boolean" ? preview : null,
      overridden: carries(snapshot.user, spec.field),
      invalid,
      invalidKey: reject?.key ?? SETTINGS_CARD_INVALID_KEY,
      invalidValues: reject?.values ?? {},
      routeOptions,
      selectedKeys,
      selectedRoutes,
    });
  }

  return {
    available: true,
    writable: snapshot.writable === true,
    valid,
    fields,
  };
}

/** What one save would write. */
export type SettingsCardPlan =
  | { readonly kind: "invalid"; readonly field: string }
  | { readonly kind: "writes"; readonly writes: readonly SettingsCardWrite[] };

/**
 * Plan the writes the staged drafts would perform, in field order. An
 * unaccepted draft yields the `invalid` plan — the save refuses rather than
 * dropping the edit. A staged field whose draft is empty plans a clear.
 */
export function planSettingsCardWrites(
  staged: ReadonlyMap<string, string>,
): SettingsCardPlan {
  const writes: SettingsCardWrite[] = [];
  for (const spec of SETTINGS_CARD_FIELDS) {
    const draft = staged.get(spec.field);
    if (draft === undefined) continue;
    const write = spec.parse(draft);
    if (write === undefined) return { kind: "invalid", field: spec.field };
    writes.push(write);
  }
  return { kind: "writes", writes };
}

/** Box handed to React's `useSyncExternalStore`. */
export interface SettingsCardBox {
  readonly view: SettingsCardView;
  /** Whether the form holds edits a save would write. */
  readonly dirty: boolean;
  /** Whether a save is crossing the wire. */
  readonly saving: boolean;
  /** Whether the last save did not land as staged; cleared by the next edit or save. */
  readonly failed: boolean;
  readonly version: number;
}

/**
 * The card's data path (ticket 47): one slot-supplied form in, one render
 * model out, plus the staging/save actions the component calls. The form is
 * the page's own (`plugins.row.config` owner props); the card never reaches
 * for a service of its own.
 */
export interface SettingsCardStore {
  /** Stable getter for `useSyncExternalStore`. */
  getBox(): SettingsCardBox;
  /** Subscribe to box replacements; returns the unsubscribe disposer. */
  subscribe(listener: () => void): () => void;
  /**
   * Bind the form handed in by the slot owner. The snapshot is read at once:
   * a page opened after the first accepted section already stands at `ready`.
   * A new form OBJECT is a same-entry refresh (the shipped page wraps its
   * cached entry controller in a fresh plain wrapper each render), so it keeps
   * the staged drafts, any in-flight save's outcome, and any deferred
   * verification. Only an unbind — `detach`, `attachUnavailable`, or
   * `attach(undefined)` — is the logical-entry switch signal; the owner props
   * carry no entry key.
   */
  attach(form: ConfigPageFormLike | undefined): void;
  /** No form was handed in: no card, no error surface (a logical-entry switch). */
  attachUnavailable(): void;
  /** Stop reading and forget the staged drafts (the logical-entry switch signal). */
  detach(): void;
  /**
   * Supply the live catalog's routes for the two route multi-selects. Safe to
   * call before or after `attach`; a later call republishes the same drafts
   * with the new checkbox options.
   */
  setRouteOptions(options: readonly SettingsCardRouteOption[]): void;
  /** Stage draft text for one field (no wire write). */
  edit(field: string, text: string): void;
  /** Stage a clear, so saving lets the field re-inherit the composition layer. */
  reset(field: string): void;
  /** Drop every staged draft. */
  discard(): void;
  /**
   * Submit every staged draft as ONE atomic `mutate(ops, revision)`, then
   * re-seed from what the form reads back. An accepted write whose fresh
   * snapshot is not readable yet is verified on the next `attach` (the page's
   * re-render), never against the pre-save snapshot.
   */
  save(): Promise<void>;
}

const IDLE_VIEW: SettingsCardView = UNAVAILABLE_VIEW;

/**
 * One accepted write set waiting for a FRESH snapshot before it can be
 * verified. The shipped page hands `form.state` as a plain object captured at
 * the render that produced it, so the object still in hand immediately after
 * `mutate` resolves is the PRE-SAVE document; comparing against it reported a
 * successful save as "Not saved" (the live defect). The drafts are parked
 * here so a dropped write can put them back for correction when the page
 * re-renders.
 */
interface PendingVerification {
  readonly writes: readonly SettingsCardWrite[];
  readonly stale: ConfigFormSnapshotLike;
  readonly drafts: ReadonlyMap<string, string>;
}

/** A snapshot stand-in for a form whose state read is malformed or throws. */
const UNAVAILABLE_SNAPSHOT: ConfigFormSnapshotLike = { status: "unavailable" };

/** Narrow a value to a snapshot object (anything else is unreadable). */
function asSnapshot(value: unknown): ConfigFormSnapshotLike | undefined {
  return typeof value === "object" && value !== null
    ? (value as ConfigFormSnapshotLike)
    : undefined;
}

/**
 * The freshest snapshot a handed-in form offers, and whether it is live.
 * Both reads are guarded: a form whose `state` getter throws (or returns a
 * non-object) is an unreadable document, never an escaped exception.
 */
function readFormState(candidate: ConfigPageFormLike): {
  readonly snapshot: ConfigFormSnapshotLike;
  readonly live: boolean;
} {
  const reader = (candidate as { getSnapshot?: unknown }).getSnapshot;
  if (typeof reader === "function") {
    try {
      const snapshot = asSnapshot(
        (reader as () => unknown).call(candidate),
      );
      if (snapshot !== undefined) {
        return { snapshot, live: true };
      }
    } catch {
      // A throwing reader is not a verdict: fall back to the handed snapshot.
    }
  }
  let state: unknown;
  try {
    state = candidate.state;
  } catch {
    // A throwing state read is an unreadable document, not a crash.
    state = undefined;
  }
  return { snapshot: asSnapshot(state) ?? UNAVAILABLE_SNAPSHOT, live: false };
}

/**
 * Whether a read-back is newer than the snapshot a save was planned from.
 * Freshness requires BOTH evidence axes: a new snapshot (a live reader, or a
 * different object) AND a changed Host revision. A republished object at the
 * same revision is the same document, and an absent revision cannot prove
 * anything — neither may be read as a landed (or dropped) write.
 */
function isFreshReadBack(
  readBack: { readonly snapshot: ConfigFormSnapshotLike; readonly live: boolean },
  before: ConfigFormSnapshotLike,
): boolean {
  const identityFresh = readBack.live || readBack.snapshot !== before;
  const beforeRevision = before.revision;
  const nextRevision = readBack.snapshot.revision;
  const revisionFresh =
    beforeRevision !== undefined &&
    nextRevision !== undefined &&
    nextRevision !== beforeRevision;
  return identityFresh && revisionFresh;
}

/**
 * Whether two plain-JSON config values are the SAME VALUE. The document that
 * comes back from the host is decoded from its settings view, so every value
 * that crossed the read-back is a fresh object/array even when it is a
 * byte-identical echo of what was written: an identity check cannot tell a
 * landed write from a dropped one (the live "Not saved" defect on the two
 * route-set fields). Scalars still compare by value; arrays and records
 * compare structurally, with the same key set on both sides so a normalising
 * difference cannot read as landed.
 */
function sameJsonValue(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right)) return false;
    if (left.length !== right.length) return false;
    return left.every((item, index) => sameJsonValue(item, right[index]));
  }
  const leftRecord = asRecord(left);
  const rightRecord = asRecord(right);
  if (leftRecord === null || rightRecord === null) return false;
  const leftKeys = Object.keys(leftRecord);
  const rightKeys = Object.keys(rightRecord);
  if (leftKeys.length !== rightKeys.length) return false;
  return leftKeys.every(
    (key) =>
      Object.prototype.hasOwnProperty.call(rightRecord, key) &&
      sameJsonValue(leftRecord[key], rightRecord[key]),
  );
}

/** The fields whose value is one route SET (`{provider, model}[]`). */
const ROUTE_SET_FIELDS: ReadonlySet<string> = new Set(
  SETTINGS_CARD_FIELDS.filter((spec) => spec.kind === "routes").map(
    (spec) => spec.field,
  ),
);

/**
 * One route-set value normalised to its comparable keys, or null when the
 * value is not a route set. Both sides of a verification go through this, so a
 * host that trims or reorders on the way through the settings document still
 * matches the set that was written - and a genuinely different set never does.
 */
function routeSetValueKeys(value: unknown): readonly string[] | null {
  if (!Array.isArray(value)) return null;
  const keys: string[] = [];
  for (const candidate of value) {
    const option = asRouteOption(candidate);
    if (option === undefined) return null;
    keys.push(routeOptionKey(option));
  }
  return keys.sort();
}

/** Whether one staged value is present in the document the read-back shows. */
function writeValueLanded(
  field: string,
  stored: unknown,
  written: unknown,
): boolean {
  if (!ROUTE_SET_FIELDS.has(field)) return sameJsonValue(stored, written);
  const storedKeys = routeSetValueKeys(stored);
  const writtenKeys = routeSetValueKeys(written);
  if (storedKeys === null || writtenKeys === null) return false;
  return (
    storedKeys.length === writtenKeys.length &&
    storedKeys.every((key, index) => key === writtenKeys[index])
  );
}

/** Whether an accepted write set is absent from the document `landed` read. */
function writeSetMissing(
  landed: ConfigFormSnapshotLike | undefined,
  writes: readonly SettingsCardWrite[],
): boolean {
  const section = asRecord(landed?.value);
  return writes.some((write) => {
    if (write.kind === "set") {
      return (
        section === null ||
        !writeValueLanded(write.field, section[write.field], write.value)
      );
    }
    return carries(landed?.user, write.field);
  });
}

/** The card's own store: drafts + the handed-in form, projected into one box. */
export function createSettingsCardStore(): SettingsCardStore {
  let form: ConfigPageFormLike | null = null;
  const staged = new Map<string, string>();
  let view: SettingsCardView = IDLE_VIEW;
  let saving = false;
  let failed = false;
  let pending: PendingVerification | null = null;
  /**
   * The bind epoch: bumped ONLY by `unbind` (detach, an unavailable gap, or
   * `attach(undefined)`), never by a page re-render. The shipped Plugins page
   * builds a NEW plain wrapper around the SAME cached entry controller on
   * every render, and the owner props carry no entry key — so wrapper identity
   * cannot tell a same-entry refresh from a switch, and must not invalidate
   * an in-flight save. A save captures the epoch it started under; a
   * continuation from an older epoch never touches the current form's drafts
   * or failure flag, and may only release the `saving` flag it owns.
   */
  let bindEpoch = 0;
  /** The bind epoch whose save currently owns `saving` (null when idle). */
  let savingOwner: number | null = null;
  let routeOptions: readonly SettingsCardRouteOption[] = [];
  let version = 0;
  let box: SettingsCardBox = {
    view,
    dirty: staged.size > 0,
    saving,
    failed,
    version,
  };
  const listeners = new Set<() => void>();

  function publish(): void {
    version += 1;
    box = { view, dirty: staged.size > 0, saving, failed, version };
    // One subscriber must not be able to silence the others (or escape into
    // the host's notify loop): each call is isolated.
    for (const listener of [...listeners]) {
      try {
        listener();
      } catch {
        // contained: the next subscriber still runs
      }
    }
  }

  /**
   * Verify one accepted-but-unverifiable write set once the page hands a
   * snapshot newer than the pre-save render. Matching writes settle quietly
   * (the drafts are already cleared); a disagreement is the honest failure
   * and restores the parked drafts so the user can correct them.
   */
  function reconcilePending(): void {
    if (pending === null || form === null) return;
    const readBack = readFormState(form);
    if (!isFreshReadBack(readBack, pending.stale)) return;
    const held = pending;
    pending = null;
    if (writeSetMissing(readBack.snapshot, held.writes)) {
      failed = true;
      for (const [field, draft] of held.drafts) staged.set(field, draft);
    }
  }

  function read(): void {
    if (form === null) return;
    reconcilePending();
    const next = describeSettingsCard(
      readFormState(form).snapshot,
      staged,
      routeOptions,
    );
    // A form without a write verb cannot be written to even when the document
    // claims to accept writes: the capability, not the claim, is what counts.
    view =
      next.available && typeof form.mutate !== "function"
        ? { ...next, writable: false }
        : next;
    publish();
  }

  /**
   * No form binds: forget the drafts, the failure line, and any verification
   * parked against the form that just disappeared. The next form is a fresh
   * document and must not inherit a draft it never showed.
   */
  function unbind(): void {
    bindEpoch += 1;
    form = null;
    pending = null;
    staged.clear();
    saving = false;
    savingOwner = null;
    failed = false;
    view = UNAVAILABLE_VIEW;
    publish();
  }

  return {
    getBox() {
      return box;
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    attach(next: ConfigPageFormLike | undefined) {
      if (next === undefined) {
        unbind();
        return;
      }
      // The shipped page hands a NEW plain wrapper around the SAME cached
      // entry controller on every render, so a new form object is a refresh,
      // not a rebind. `unbind` is the ONLY logical-entry switch signal (the
      // owner props carry no entry key): a save in flight keeps its outcome,
      // and any deferred verification stays parked for reconciliation.
      form = next;
      read();
    },
    attachUnavailable() {
      unbind();
    },
    detach() {
      unbind();
    },
    setRouteOptions(options) {
      routeOptions = normalizeRouteOptions(options);
      if (form !== null) read();
    },
    edit(field: string, text: string) {
      pending = null; // a new edit supersedes any deferred read-back
      staged.set(field, text);
      failed = false;
      read();
    },
    reset(field: string) {
      pending = null;
      staged.set(field, "");
      failed = false;
      read();
    },
    discard() {
      pending = null;
      staged.clear();
      failed = false;
      read();
    },
    save(): Promise<void> {
      const bound = form;
      if (saving || bound === null || !view.writable) return Promise.resolve();
      const plan = planSettingsCardWrites(staged);
      // An unaccepted draft blocks the save: the form stays dirty and the
      // invalid control carries the reason, so nothing is dropped silently.
      if (plan.kind === "invalid") return Promise.resolve();
      if (plan.writes.length === 0) return Promise.resolve();
      const writes = plan.writes;
      const before = readFormState(bound).snapshot;
      const revision = before.revision;
      const drafts = new Map(staged);
      const ops: SettingsPathOpLike[] = writes.map((write) =>
        write.kind === "set"
          ? { op: "set", path: [write.field], value: write.value }
          : { op: "unset", path: [write.field] },
      );
      const token = bindEpoch;

      saving = true;
      savingOwner = token;
      failed = false;
      pending = null;
      publish();
      return (async () => {
        try {
          // One atomic mutation: every staged field shares one revision fence
          // and one Host validation, so a partial document cannot land.
          const accepted = await bound.mutate(ops, revision);
          // The logical entry this save belongs to has been unbound: the
          // current drafts/failure belong to someone else. Never verdict them.
          // A same-entry refresh only replaced the wrapper, so its continuation
          // still owns the outcome and reads the CURRENT snapshot.
          if (token !== bindEpoch) return;
          if (!accepted) {
            failed = true;
            return;
          }
          // The Host accepted, so the write is never reported as a failure on
          // the strength of the PRE-SAVE snapshot. The outcome is still read
          // back — from a FRESH snapshot only: a live reader, or the form the
          // page handed in after this render, AND a changed Host revision.
          // When neither is available yet (the shipped plain-object form),
          // the drafts clear and verification defers to the next `attach`;
          // claiming failure there was the live "Not saved" defect.
          failed = false;
          // Read the FORM CURRENTLY bound: a refresh during the await handed a
          // fresh wrapper carrying the new snapshot, which is the read-back.
          const readBack = readFormState(form ?? bound);
          const fresh = isFreshReadBack(readBack, before);
          if (!fresh) {
            staged.clear();
            pending = { writes, stale: before, drafts };
            return;
          }
          // The fresh read-back disagrees with what was staged: keep the
          // drafts (they still stand) and report the failure honestly.
          if (writeSetMissing(readBack.snapshot, writes)) {
            failed = true;
            return;
          }
          staged.clear();
        } catch {
          if (token === bindEpoch) failed = true;
        } finally {
          if (token === bindEpoch) {
            saving = false;
            savingOwner = null;
            read();
          } else if (savingOwner === token) {
            // Unbound underneath us: release only our own flag; the current
            // form's drafts and failure line stay untouched.
            saving = false;
            savingOwner = null;
            publish();
          }
        }
      })();
    },
  };
}
