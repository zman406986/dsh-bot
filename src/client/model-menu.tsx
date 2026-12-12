/**
 * Composer-dock model menu: a 20px button in the stock composer's dock that
 * opens a role-scoped picker for the CURRENT session: a root dispatcher sees
 * its team-leader route beside its subagent route, while a spawned team
 * leader sees only the subagent route it controls.
 *
 * ## Where it lives
 *
 * The stock conversation client renders the additive list slot
 * `conversation.composer.dock` inside its composer card wrapper
 * (`dsh-client-ui-conversation/lib/client.js:22219`), so every entry below the
 * composer card is session-scoped and the component receives `sessionId` in
 * its props. Our seat renders ONE button; the stock context meter is rendered
 * by the wrapper after the slot list, so the button is leftmost without
 * reordering anything the stock composer already draws.
 *
 * ## It is hosted in EVERY session, and it can start one
 *
 * The component asks `GET /dsh-bot/model-menu?session=<id>` once for the
 * session. A chat nothing has been started in answers with `mode:"inactive"`,
 * `canStart:true` and both columns, so the dock also exists BEFORE `/dsh-bot`:
 * the routes picked there are what the chat's first summons will use. Only an
 * unknown session (404), a network failure or a malformed payload hides the
 * dock. Above the columns sit the chat's current mode and the two start
 * buttons, which POST the same route and return the fresh state (or the
 * host's refusal sentence, shown in the notice slot). The host is the
 * authority on whether a pick is valid (a summoned team leader may set its
 * worker default only), so this component never second-guesses the payload
 * beyond shape checks.
 *
 * ## Why a native <dialog>
 *
 * The docked composer clips its own overflow, so a plain absolutely
 * positioned menu would be cut off; the contract's guidance is to portal a
 * fixed overlay to the body. This bundle has no `react-dom` seed word (only
 * `react` and `react/jsx-runtime` are external in `package.json`), so
 * `createPortal` is unavailable. A native `<dialog>` opened with
 * `showModal()` is promoted to the browser's top layer (escaping ancestor
 * clipping and stacking) without an extra package; the backdrop is kept
 * transparent so the picker reads as a popover, and clicking it closes.
 * jsdom implements neither method, so the effect falls back to `show()`
 * where it exists, then to the `open` attribute for static markup checks;
 * browsers take the top-layer path. Position is fixed coordinates measured
 * from the button rect (above the composer, clamped to the viewport) and is
 * re-measured on resize and on capture-phase scroll.
 */

import { useEffect, useId, useRef, useState } from "react";
import type { JSX } from "react";

import {
  DispatcherComposerIcon,
  TeamLeaderComposerIcon,
  WorkerComposerIcon,
} from "./session-kind.js";
import {
  LOCALE_NAMESPACE,
  type SlotRegistrationOptions,
  type TranslateFn,
} from "./overlay.js";

/** The stock composer dock's additive list slot (session-scoped). */
export const COMPOSER_DOCK_SLOT = "conversation.composer.dock";

/** Unique entry id (`multitask-dispatcher-` prefix). */
export const MODEL_MENU_ENTRY_ID = "multitask-dispatcher-model-menu";

/**
 * Sort position within the dock list. Low on purpose, matching the roster's
 * `-10` "sort early in an additive list" convention: the button is the
 * leftmost dock entry when any other plugin adds one, and stock contents are
 * untouched.
 */
export const MODEL_MENU_DOCK_ORDER = -10;

/** Host HTTP surface for this session's model-menu state. */
export const MODEL_MENU_PATH = "/dsh-bot/model-menu";

/**
 * Bounded retry delays for the dock's first eligibility read. A restored
 * dispatcher session can be on screen before the host has resumed its agent
 * into the live dispatcher set, so the first GET answers 404 (nothing live). The
 * retries cover that startup window; an ordinary chat answers on the first
 * read with `mode:"inactive"`, so the budget costs it nothing.
 */
export const MODEL_MENU_STARTUP_RETRY_MS = [300, 900, 1800] as const;

/**
 * One list-slot entry's registration options (the shape the stock schedule
 * and subagent packages use: `name` + unique `id` + `order` + `locale`).
 */
export interface ComposerModelMenuRegistrationOptions {
  readonly name: string;
  readonly id: string;
  readonly order: number;
  readonly locale: string;
}

/** Build the composer dock's registration options. */
export function composerModelMenuRegistration(): ComposerModelMenuRegistrationOptions {
  return {
    name: COMPOSER_DOCK_SLOT,
    id: MODEL_MENU_ENTRY_ID,
    order: MODEL_MENU_DOCK_ORDER,
    locale: LOCALE_NAMESPACE,
  };
}

// ── Host payload (validated defensively; see the contract in the ticket) ──

/** A route is `{provider, model}` plus an optional stored reasoning level. */
interface ModelRoute {
  readonly provider: string;
  readonly model: string;
  /** Stored level id; absent means "let the model resolve its own default". */
  readonly reasoningEffort?: string;
}

/** One reasoning level the model itself declares. */
interface ModelReasoningLevel {
  readonly id: string;
  readonly name?: string;
  readonly description?: string;
}

interface ModelRouteOption extends ModelRoute {
  readonly label?: string;
  readonly reasoningEfforts?: readonly ModelReasoningLevel[];
  readonly defaultReasoningEffort?: string;
}

type ColumnSource = "session" | "settings" | "inherited";

interface ModelColumnSnapshot {
  /** The route a summon starts on (the inherited single route). */
  readonly default: ModelRoute | null;
  /**
   * The EFFECTIVE allowed set: ticked routes; empty means inherited only.
   * Derived from the plugin settings when this chat has no per-session set.
   */
  readonly selected: readonly ModelRoute[];
  /** Where the set came from (older hosts omit it: derive from `selected`). */
  readonly source: ColumnSource;
  readonly options: readonly ModelRouteOption[];
}

/** Which summon routes the acting session controls; the host decides. */
type ModelMenuRole = "dispatcher" | "team-leader";

type ModelMenuTeamState = "on" | "off" | "unavailable" | "unknown";
type ModelMenuTeamReason = "root-only" | "read-only" | "unreadable";

/**
 * The Agent teamwork status row (0.3.0). `canToggle` is host-gated: only the
 * tree root may call the stock `setEnabled`; every other position stays
 * status-only with a reason.
 */
interface ModelMenuTeamSnapshot {
  readonly state: ModelMenuTeamState;
  readonly canToggle: boolean;
  readonly reason?: ModelMenuTeamReason;
}

interface ModelMenuSnapshot {
  readonly enabled: boolean;
  readonly note: string | null;
  readonly role: ModelMenuRole;
  /**
   * The mode this chat is in RIGHT NOW, as the host reports it. It drives the
   * status row and the two start buttons, and it is the reason the dock is
   * hosted in every session (not only after `/dsh-bot`).
   */
  readonly mode: SessionMode;
  /** True while this chat can still be started in either mode. */
  readonly canStart: boolean;
  /** Only the columns the host sent, in display order (one or two). */
  readonly columnKinds: readonly ModelColumnKind[];
  readonly columns: Readonly<
    Partial<Record<ModelColumnKind, ModelColumnSnapshot>>
  >;
  /** Null when the host did not send the row (older host / not probed). */
  readonly team: ModelMenuTeamSnapshot | null;
}

type ModelColumnKind = "dispatcher" | "worker";

type SessionMode = "inactive" | "dispatcher" | "team-leader";
type SessionStartMode = Exclude<SessionMode, "inactive">;

type MenuNotice = "error" | "saved" | "started" | null;

interface MenuPosition {
  readonly left: number;
  readonly bottom: number;
  readonly width: number;
  readonly maxHeight: number;
}

type MenuLoadOutcome =
  | { readonly kind: "ready"; readonly snapshot: ModelMenuSnapshot }
  | { readonly kind: "ineligible" }
  | { readonly kind: "unavailable" };

type MenuPickOutcome =
  | { readonly kind: "ready"; readonly snapshot: ModelMenuSnapshot }
  | { readonly kind: "ineligible" }
  | {
      readonly kind: "failed";
      /**
       * The host's own sentence when it refused for a stated reason (a start
       * the activation path declined, a write the policy refused), so the
       * popover can show why instead of a generic failure.
       */
      readonly message?: string;
    };

interface MenuPickPatch {
  /** The allowed SET for that class; an empty array means inherited only. */
  readonly dispatcher?: readonly ModelRoute[];
  readonly worker?: readonly ModelRoute[];
  readonly teamEnabled?: boolean;
  /** The start buttons: an activation of this chat, never a menu write. */
  readonly mode?: SessionStartMode;
}

const MENU_WIDTH = 560;
const MENU_SINGLE_WIDTH = 360;
const MENU_GAP = 8;

function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return null;
  }
  return value as Record<string, unknown>;
}

function parseRoute(value: unknown): ModelRoute | null {
  const record = asRecord(value);
  if (record === null) return null;
  const provider = record["provider"];
  const model = record["model"];
  if (typeof provider !== "string" || provider.trim() === "") return null;
  if (typeof model !== "string" || model.trim() === "") return null;
  const rawEffort = record["reasoningEffort"];
  const reasoningEffort =
    typeof rawEffort === "string" ? rawEffort.trim() : "";
  return {
    provider,
    model,
    ...(reasoningEffort === "" ? {} : { reasoningEffort }),
  };
}

function parseOptionalRoute(value: unknown): ModelRoute | null | undefined {
  if (value === null || value === undefined) return null;
  return parseRoute(value) ?? undefined;
}

function parseOptions(value: unknown): readonly ModelRouteOption[] | null {
  if (!Array.isArray(value)) return null;
  const options: ModelRouteOption[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    const route = parseRoute(item);
    if (route === null) continue;
    const record = asRecord(item);
    const label = record === null ? undefined : record["label"];
    const reasoningEfforts =
      record === null ? undefined : parseReasoningLevels(record["reasoningEfforts"]);
    const rawDefault =
      record === null ? undefined : record["defaultReasoningEffort"];
    const defaultReasoningEffort =
      typeof rawDefault === "string" &&
      reasoningEfforts !== undefined &&
      reasoningEfforts.some((level) => level.id === rawDefault)
        ? rawDefault
        : undefined;
    const option: ModelRouteOption =
      {
        provider: route.provider,
        model: route.model,
        ...(typeof label === "string" && label.trim() !== ""
          ? { label: label.trim() }
          : {}),
        ...(reasoningEfforts === undefined ? {} : { reasoningEfforts }),
        ...(defaultReasoningEffort === undefined
          ? {}
          : { defaultReasoningEffort }),
      };
    const key = routeKey(option);
    if (seen.has(key)) continue;
    seen.add(key);
    options.push(option);
  }
  return options;
}

/** Read only the model's own declared levels; never synthesize one. */
function parseReasoningLevels(
  value: unknown,
): readonly ModelReasoningLevel[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const levels: ModelReasoningLevel[] = [];
  const seen = new Set<string>();
  for (const candidate of value) {
    const record = asRecord(candidate);
    if (record === null) continue;
    const rawId = record["id"];
    const id = typeof rawId === "string" ? rawId.trim() : "";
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
 * The allowed SET (ADR-0038 multi-select). An array is the wire shape; a lone
 * route is tolerated as a one-route set, and null/absent is the empty set
 * ("inherited only"), so an older host's payload still parses.
 */
function parseSelectedSet(value: unknown): readonly ModelRoute[] | null {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) {
    const single = parseRoute(value);
    return single === null ? null : [single];
  }
  const set: ModelRoute[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    const route = parseRoute(item);
    if (route === null) return null;
    const key = routeKey(route);
    if (seen.has(key)) continue;
    seen.add(key);
    set.push(route);
  }
  return set;
}

function parseColumn(value: unknown): ModelColumnSnapshot | null {
  const record = asRecord(value);
  if (record === null) return null;
  const fallback = parseOptionalRoute(record["default"]);
  const selected = parseSelectedSet(record["selected"]);
  const options = parseOptions(record["options"]);
  if (fallback === undefined || selected === null || options === null) {
    return null;
  }
  const rawSource = record["source"];
  let source: ColumnSource;
  if (rawSource === undefined) {
    // Older host: a set was a per-session choice by definition.
    source = selected.length > 0 ? "session" : "inherited";
  } else if (
    rawSource === "session" ||
    rawSource === "settings" ||
    rawSource === "inherited"
  ) {
    source = rawSource;
  } else {
    return null;
  }
  return { default: fallback, selected, source, options };
}

function parseTeamSnapshot(value: unknown): ModelMenuTeamSnapshot | null {
  const record = asRecord(value);
  if (record === null) return null;
  const state = record["state"];
  if (state !== "on" && state !== "off" &&
      state !== "unavailable" && state !== "unknown") {
    return null;
  }
  if (typeof record["canToggle"] !== "boolean") return null;
  const reason = record["reason"];
  if (reason !== undefined && reason !== "root-only" &&
      reason !== "read-only" && reason !== "unreadable") {
    return null;
  }
  return {
    state,
    canToggle: record["canToggle"],
    ...(reason === undefined ? {} : { reason }),
  };
}

/**
 * Validate one `GET`/`POST` payload. Returns `null` for a malformed body
 * (the caller hides the surface or shows the inline error) and the usable
 * snapshot otherwise - including for a chat that has not been activated yet,
 * whose snapshot carries `mode:"inactive"`. `eligible` still reports the
 * host's own answer (is this an activated dispatcher) but no longer decides
 * whether the dock is drawn.
 * `policy` is read only for `enabled`; the other contract fields are for the
 * host's own display and are deliberately ignored here.
 */
export function parseModelMenuPayload(
  payload: unknown,
  sessionId: string,
): { readonly eligible: boolean; readonly snapshot: ModelMenuSnapshot } | null {
  const record = asRecord(payload);
  if (record === null || record["ok"] !== true) return null;
  const returnedSession = record["sessionId"];
  if (typeof returnedSession === "string" && returnedSession !== sessionId) {
    return null;
  }
  const eligible = record["eligible"];
  if (typeof eligible !== "boolean") return null;
  const columns = asRecord(record["columns"]);
  if (columns === null) return null;
  const hasDispatcher = columns["dispatcher"] !== undefined;
  const hasWorker = columns["worker"] !== undefined;
  // A role-scoped host sends at least one column: both for a root dispatcher,
  // `worker` alone for a spawned team leader. An empty record is malformed.
  if (!hasDispatcher && !hasWorker) return null;
  const dispatcher = hasDispatcher ? parseColumn(columns["dispatcher"]) : null;
  const worker = hasWorker ? parseColumn(columns["worker"]) : null;
  if ((hasDispatcher && dispatcher === null) || (hasWorker && worker === null)) {
    return null;
  }
  const role = parseRole(record["role"], hasDispatcher);
  if (role === null) return null;
  // A chat that has not been started yet is a first-class menu host: the
  // routes picked there are the ones its first summons will use. An older
  // host has no `mode` field; its `eligible` answer is the closest fact.
  const mode = parseSessionMode(record["mode"], eligible, role);
  if (mode === null) return null;
  const columnKinds: ModelColumnKind[] = [];
  if (dispatcher !== null) columnKinds.push("dispatcher");
  if (worker !== null) columnKinds.push("worker");
  const policy = asRecord(record["policy"]);
  const note = policy === null ? undefined : policy["note"];
  const team = record["team"] === undefined
    ? null
    : parseTeamSnapshot(record["team"]);
  return {
    eligible,
    snapshot: {
      enabled: policy === null || policy["enabled"] !== false,
      note:
        typeof note === "string" && note.trim() !== "" ? note.trim() : null,
      role,
      mode,
      canStart: record["canStart"] === true,
      columnKinds,
      columns: {
        ...(dispatcher === null ? {} : { dispatcher }),
        ...(worker === null ? {} : { worker }),
      },
      team,
    },
  };
}

/**
 * Whether the menu board has anything to pick. Options are the unlock surface:
 * a readable catalog can offer routes while the profile is locked, and a stale
 * host may still report `enabled:false`. The routes, not that legacy flag,
 * decide whether the controls are usable.
 */
export function modelMenuControlsEnabled(
  snapshot: Pick<ModelMenuSnapshot, "columnKinds" | "columns">,
): boolean {
  return snapshot.columnKinds.some(
    (kind) => (snapshot.columns[kind]?.options.length ?? 0) > 0,
  );
}

/**
 * The host's role field, or - for an older host that predates it - the role
 * implied by the columns it sent. An unknown role string is malformed.
 */
function parseRole(
  value: unknown,
  hasDispatcherColumn: boolean,
): ModelMenuRole | null {
  if (value === undefined) {
    return hasDispatcherColumn ? "dispatcher" : "team-leader";
  }
  return value === "dispatcher" || value === "team-leader" ? value : null;
}

/**
 * The host's mode field. Absent on an older host, where "did the host call this
 * an eligible dispatcher" is the only fact available - and an eligible session
 * is either class, so the role decides. A present but unknown mode is
 * malformed (the wire is closed, like every other enum here).
 */
export function parseSessionMode(
  value: unknown,
  eligible: boolean,
  role: ModelMenuRole,
): SessionMode | null {
  if (value === undefined) {
    if (!eligible) return "inactive";
    return role === "team-leader" ? "team-leader" : "dispatcher";
  }
  return value === "inactive" ||
    value === "dispatcher" ||
    value === "team-leader"
    ? value
    : null;
}

function routeKey(route: ModelRoute): string {
  return route.provider + "\u0000" + route.model;
}

/** Natural label: i18n for the known level ids, else the model's own name/id. */
function reasoningLevelName(
  level: ModelReasoningLevel,
  t: TranslateFn,
): string {
  if (KNOWN_REASONING_LEVELS.has(level.id)) {
    return t("model.menu.reasoning." + level.id);
  }
  return level.name ?? level.id;
}

const KNOWN_REASONING_LEVELS = new Set([
  "off",
  "low",
  "medium",
  "high",
  "max",
  "xhigh",
]);

/** Compare route sets including their optional stored levels, in order. */
function sameRouteSelection(
  left: readonly ModelRoute[],
  right: readonly ModelRoute[],
): boolean {
  if (left.length !== right.length) return false;
  return left.every((route, index) => {
    const other = right[index];
    return (
      other !== undefined &&
      route.provider === other.provider &&
      route.model === other.model &&
      (route.reasoningEffort ?? "") === (other.reasoningEffort ?? "")
    );
  });
}

function pendingKey(kind: ModelColumnKind, route: ModelRoute | null): string {
  return kind + ":" + (route === null ? "default" : routeKey(route));
}

/** The host's own refusal sentence, when it sent one on a failed POST. */
async function refusalText(
  response: Response,
): Promise<{ readonly message?: string }> {
  try {
    const record = asRecord(await response.json());
    const error = record === null ? undefined : record["error"];
    if (typeof error === "string" && error.trim() !== "") {
      return { message: error.trim() };
    }
  } catch {
    // A body that is not our JSON carries no sentence to show.
  }
  return {};
}

async function fetchMenuState(
  sessionId: string,
  signal: AbortSignal,
): Promise<MenuLoadOutcome> {
  if (typeof fetch !== "function") return { kind: "unavailable" };
  try {
    const response = await fetch(
      MODEL_MENU_PATH + "?session=" + encodeURIComponent(sessionId),
      {
        method: "GET",
        credentials: "same-origin",
        cache: "no-store",
        headers: { accept: "application/json" },
        signal,
      },
    );
    // 404 is an unknown session and 403 is a session that may not use the
    // menu; both mean "not eligible". A 5xx/network failure is transient and
    // must not hide a menu that is already on screen. A live chat that has not
    // been started is NOT ineligible any more - it answers with full state.
    if (!response.ok) {
      return response.status === 403 || response.status === 404
        ? { kind: "ineligible" }
        : { kind: "unavailable" };
    }
    const payload: unknown = await response.json();
    const parsed = parseModelMenuPayload(payload, sessionId);
    if (parsed === null) return { kind: "unavailable" };
    return { kind: "ready", snapshot: parsed.snapshot };
  } catch {
    return { kind: "unavailable" };
  }
}

async function postMenuChoice(
  sessionId: string,
  patch: MenuPickPatch,
  signal: AbortSignal,
): Promise<MenuPickOutcome> {
  try {
    const response = await fetch(MODEL_MENU_PATH, {
      method: "POST",
      credentials: "same-origin",
      cache: "no-store",
      headers: {
        accept: "application/json",
        "content-type": "application/json",
      },
      body: JSON.stringify({ sessionId, ...patch }),
      signal,
    });
    // On a WRITE, 403 is overloaded: "session is not a live chat", a teamwork
    // refusal and the core's write refusal all use it, and each is a stated
    // refusal of a chat that is still here. Keep the dock and show the host's
    // sentence - the same treatment 503 already got; only a 404 (the session
    // is gone) drops the dock. A GET 403 is a different fact - this host will
    // not describe this session - and stays ineligible (see `fetchMenuState`).
    if (!response.ok) {
      if (response.status === 404) return { kind: "ineligible" };
      return { kind: "failed", ...(await refusalText(response)) };
    }
    const payload: unknown = await response.json();
    const parsed = parseModelMenuPayload(payload, sessionId);
    if (parsed === null) return { kind: "failed" };
    return { kind: "ready", snapshot: parsed.snapshot };
  } catch {
    return { kind: "failed" };
  }
}

/**
 * Read the session id out of the slot owner payload. Defensive: a missing or
 * malformed prop yields `null` and the component renders nothing.
 */
function readSessionId(props: unknown): string | null {
  const record = asRecord(props);
  if (record === null) return null;
  const direct = record["sessionId"];
  if (typeof direct === "string" && direct.trim() !== "") return direct;
  const session = asRecord(record["session"]);
  const id = session === null ? undefined : session["id"];
  if (typeof id === "string" && id.trim() !== "") return id;
  return null;
}

type SessionReadyHook = (
  selector: (session: unknown) => boolean,
) => boolean;

/**
 * The slot's standard `useSession` selector. The slot contract always supplies
 * it; the fallback to "ready" exists for bare harnesses that render the
 * component directly. The presence of the prop is fixed for a mount, so the
 * conditional hook call never changes the hook order.
 */
function readSessionReadyHook(props: unknown): SessionReadyHook | null {
  const record = asRecord(props);
  if (record === null) return null;
  const hook = record["useSession"];
  return typeof hook === "function" ? (hook as SessionReadyHook) : null;
}

/** The client marks a fully opened session log with `openState: "open"`. */
function sessionIsOpen(session: unknown): boolean {
  const record = asRecord(session);
  return record !== null && record["openState"] === "open";
}

/**
 * Fixed viewport coordinates for the menu: above the button, left-aligned to
 * it, clamped to the viewport, with the available space above the composer as
 * the height cap so the top layer never climbs off-screen.
 */
function measureMenuPosition(
  button: HTMLButtonElement | null,
  columnCount: number,
): MenuPosition | null {
  if (button === null || typeof window === "undefined") return null;
  const rect = button.getBoundingClientRect();
  const viewportWidth = window.innerWidth;
  const viewportHeight = window.innerHeight;
  // One column gets a narrower surface; the two-column board keeps its width.
  const preferredWidth = columnCount > 1 ? MENU_WIDTH : MENU_SINGLE_WIDTH;
  const width = Math.max(240, Math.min(preferredWidth, viewportWidth - 16));
  const maxLeft = Math.max(MENU_GAP, viewportWidth - width - MENU_GAP);
  return {
    left: Math.min(Math.max(MENU_GAP, rect.left), maxLeft),
    bottom: Math.max(MENU_GAP, viewportHeight - rect.top + 6),
    width,
    maxHeight: Math.max(140, Math.min(360, rect.top - 16)),
  };
}

const MODEL_MENU_CLASS = "multitask-dispatcher-model-menu";

const TEAM_STATE_KEY: Readonly<Record<ModelMenuTeamState, string>> = {
  on: "model.menu.teamwork.on",
  off: "model.menu.teamwork.off",
  unavailable: "model.menu.teamwork.unavailable",
  unknown: "model.menu.teamwork.unknown",
};

const TEAM_REASON_KEY: Readonly<Record<ModelMenuTeamReason, string>> = {
  "root-only": "model.menu.teamwork.rootOnly",
  "read-only": "model.menu.teamwork.readOnly",
  unreadable: "model.menu.teamwork.unreadable",
};

/**
 * Style surface for the dock seat and the role-scoped popover. Colours resolve
 * only through the host's `--dsw-alias-*` token layer (no raw literals), so
 * both shipped themes work unchanged. The surface is `position:fixed` with
 * `inset:auto`: the inline coordinates from the button rect do the placing.
 */
export const MODEL_MENU_CSS = `
.${MODEL_MENU_CLASS}{display:inline-flex;align-items:center;flex:none;order:0;height:20px;margin-left:2px;line-height:0}
.${MODEL_MENU_CLASS}__button{display:inline-flex;align-items:center;justify-content:center;width:20px;height:20px;padding:0;margin:0;border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-label-tertiary,currentColor);cursor:pointer;line-height:0;transition:background-color .12s ease,color .12s ease}
.${MODEL_MENU_CLASS}__button:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-secondary)}
.${MODEL_MENU_CLASS}__button[aria-expanded="true"]{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-secondary)}
.${MODEL_MENU_CLASS}__button:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:1px}
.${MODEL_MENU_CLASS}__surface{position:fixed;inset:auto;margin:0;padding:10px;box-sizing:border-box;border:1px solid var(--dsw-alias-border-l2);border-radius:12px;background:var(--dsw-alias-bg-layer-3);color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;line-height:1.35;max-width:none;overflow:auto;overscroll-behavior:contain}
.${MODEL_MENU_CLASS}__surface::backdrop{background:transparent}
.${MODEL_MENU_CLASS}__title{padding:0 2px 6px;font-size:11px;font-weight:600;letter-spacing:.02em;color:var(--dsw-alias-label-tertiary)}
.${MODEL_MENU_CLASS}__columns{display:flex;align-items:flex-start;gap:10px}
.${MODEL_MENU_CLASS}__team{display:flex;align-items:center;gap:8px;margin-top:8px;padding:6px;border:1px solid var(--dsw-alias-border-l3);border-radius:10px;background:var(--dsw-alias-bg-layer-2);font-size:11px}
.${MODEL_MENU_CLASS}__team-label{font-weight:600;color:var(--dsw-alias-label-secondary)}
.${MODEL_MENU_CLASS}__team-status{color:var(--dsw-alias-label-primary)}
.${MODEL_MENU_CLASS}__team-hint{margin-left:auto;text-align:right;font-size:10px;color:var(--dsw-alias-label-tertiary)}
.${MODEL_MENU_CLASS}__team-switch{margin-left:auto;padding:2px 8px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:11px;cursor:pointer}
.${MODEL_MENU_CLASS}__team-switch[aria-checked="true"]{border-color:var(--dsw-alias-state-success-primary);color:var(--dsw-alias-state-success-primary)}
.${MODEL_MENU_CLASS}__team-switch:disabled{cursor:default;opacity:.55}
.${MODEL_MENU_CLASS}__team-switch:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:1px}
.${MODEL_MENU_CLASS}__mode{display:flex;align-items:center;flex-wrap:wrap;gap:6px;padding:0 2px 6px;border-bottom:1px solid var(--dsw-alias-border-l3);font-size:11px;color:var(--dsw-alias-label-secondary)}
.${MODEL_MENU_CLASS}__mode-label{color:var(--dsw-alias-label-tertiary)}
.${MODEL_MENU_CLASS}__mode-value{font-weight:600;color:var(--dsw-alias-label-primary)}
.${MODEL_MENU_CLASS}__mode-hint{flex:1 1 100%;color:var(--dsw-alias-label-tertiary)}
.${MODEL_MENU_CLASS}__actions{display:flex;flex-wrap:wrap;gap:6px;margin-left:auto}
.${MODEL_MENU_CLASS}__start{padding:3px 9px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:11px;cursor:pointer}
.${MODEL_MENU_CLASS}__start:hover:enabled{background:var(--dsw-alias-interactive-bg-hover)}
.${MODEL_MENU_CLASS}__start[aria-pressed="true"]{border-color:var(--dsw-alias-state-success-primary);color:var(--dsw-alias-state-success-primary)}
.${MODEL_MENU_CLASS}__start:disabled{cursor:default;opacity:.55}
.${MODEL_MENU_CLASS}__start:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:1px}
.${MODEL_MENU_CLASS}__column{display:flex;flex:1 1 0;flex-direction:column;gap:4px;min-width:0;padding:6px;border:1px solid var(--dsw-alias-border-l3);border-radius:10px;background:var(--dsw-alias-bg-layer-2)}
.${MODEL_MENU_CLASS}__head{display:flex;align-items:center;gap:6px;padding:2px 4px;font-size:11px;font-weight:600;color:var(--dsw-alias-label-secondary)}
.${MODEL_MENU_CLASS}__head-icon{display:inline-flex;flex:none;color:var(--dsw-alias-label-tertiary)}
.${MODEL_MENU_CLASS}__list{display:flex;flex-direction:column;gap:2px;max-height:300px;overflow-y:auto;overscroll-behavior:contain}
.${MODEL_MENU_CLASS}__option{display:flex;align-items:center;gap:6px;width:100%;min-width:0;padding:5px 6px;border:0;border-radius:8px;background:transparent;color:inherit;font:inherit;font-size:12px;text-align:left}
.${MODEL_MENU_CLASS}__option-main{display:flex;align-items:center;gap:6px;flex:1 1 auto;min-width:0;cursor:pointer}
.${MODEL_MENU_CLASS}__option:hover{background:var(--dsw-alias-interactive-bg-hover)}
.${MODEL_MENU_CLASS}__option[aria-pressed="true"]{background:var(--dsw-alias-interactive-bg-hover)}
.${MODEL_MENU_CLASS}__option--current{box-shadow:inset 2px 0 0 var(--dsw-alias-state-business-primary)}
.${MODEL_MENU_CLASS}__option:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:-2px}
.${MODEL_MENU_CLASS}__check{flex:none;width:14px;font-size:11px;line-height:1;color:var(--dsw-alias-state-business-primary)}
.${MODEL_MENU_CLASS}__option--ticked{background:var(--dsw-alias-interactive-bg-hover)}
.${MODEL_MENU_CLASS}__option--disabled{cursor:default;opacity:.55}
.${MODEL_MENU_CLASS}__option--disabled .${MODEL_MENU_CLASS}__option-main{cursor:default}
.${MODEL_MENU_CLASS}__option--stale{border:1px dashed var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-2)}
.${MODEL_MENU_CLASS}__box{flex:none;width:13px;height:13px;margin:0;accent-color:var(--dsw-alias-state-business-primary);cursor:pointer}
.${MODEL_MENU_CLASS}__box:disabled{cursor:default}
.${MODEL_MENU_CLASS}__starts{flex:none;margin-left:auto;font-size:10px;color:var(--dsw-alias-state-business-primary)}
.${MODEL_MENU_CLASS}__level{flex:none;min-width:68px;max-width:108px;padding:1px 3px;border:1px solid var(--dsw-alias-border-l2);border-radius:6px;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:10px;cursor:pointer}
.${MODEL_MENU_CLASS}__level:hover:enabled{border-color:var(--dsw-alias-state-business-primary)}
.${MODEL_MENU_CLASS}__level:disabled{cursor:default;opacity:.55}
.${MODEL_MENU_CLASS}__level:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:1px}
.${MODEL_MENU_CLASS}__texts{display:flex;flex-direction:column;gap:1px;min-width:0}
.${MODEL_MENU_CLASS}__provider{overflow:hidden;font-size:10px;color:var(--dsw-alias-label-tertiary);text-overflow:ellipsis;white-space:nowrap}
.${MODEL_MENU_CLASS}__model{overflow:hidden;font-size:12px;color:var(--dsw-alias-label-primary);text-overflow:ellipsis;white-space:nowrap}
.${MODEL_MENU_CLASS}__pending{margin-left:auto;color:var(--dsw-alias-label-tertiary)}
.${MODEL_MENU_CLASS}__empty{margin:4px 6px;font-size:11px;color:var(--dsw-alias-label-tertiary)}
.${MODEL_MENU_CLASS}__stale-tag{margin-left:auto;flex:none;font-size:10px;color:var(--dsw-alias-state-warn-primary)}
.${MODEL_MENU_CLASS}__note{margin:0;padding:2px 4px;font-size:10px;line-height:1.45;color:var(--dsw-alias-label-tertiary)}
.${MODEL_MENU_CLASS}__foot{position:sticky;bottom:0;display:flex;flex-wrap:wrap;align-items:center;gap:8px;min-height:14px;padding:6px 4px 2px;font-size:11px;background:var(--dsw-alias-bg-layer-3)}
.${MODEL_MENU_CLASS}__foot--notice{border-top:1px solid var(--dsw-alias-border-l3)}
.${MODEL_MENU_CLASS}__error{color:var(--dsw-alias-state-error-primary)}
.${MODEL_MENU_CLASS}__saved{color:var(--dsw-alias-state-success-primary)}
.${MODEL_MENU_CLASS}__hint{color:var(--dsw-alias-label-tertiary)}
`;

interface ModelColumnProps {
  readonly kind: ModelColumnKind;
  readonly title: string;
  readonly icon: JSX.Element;
  readonly column: ModelColumnSnapshot;
  readonly enabled: boolean;
  readonly pending: string | null;
  readonly loading: boolean;
  readonly t: TranslateFn;
  /** Replace the class's allowed set (empty = inherited only). */
  readonly onPick: (kind: ModelColumnKind, route: readonly ModelRoute[]) => void;
  /** Tick/untick one route in the class's allowed set. */
  readonly onToggle: (kind: ModelColumnKind, route: ModelRoute) => void;
  /** Store/clear one route's reasoning level (empty string = model default). */
  readonly onSetReasoning: (
    kind: ModelColumnKind,
    route: ModelRoute,
    level: string,
  ) => void;
}

function ModelColumn(props: ModelColumnProps): JSX.Element {
  const headingId = useId();
  const { column, kind, pending, t } = props;
  const busy = pending !== null;
  // ADR-0038 multi-select: `selected` is the ALLOWED SET. Nothing ticked is
  // "inherited only" - the session has no opinion and the live policy decides.
  const allowed = column.selected;
  const allowedKeys = new Set(allowed.map((route) => routeKey(route)));
  const inheritsOnly = allowed.length === 0;
  // Step 4: a settings default fills the set when this chat has no explicit
  // one. The routes stay ticked; the note says where they came from, and the
  // "Inherited only" row would be misleading (clearing the dock writes an
  // empty per-session set, which resolves back to these settings defaults).
  const fromSettings = column.source === "settings";
  // The ONE route a summon starts on: the first allowed route, else the
  // inherited default. Shown as "starts here" so ticking several routes still
  // leaves the human knowing where a summon begins.
  const startRoute = allowed.length > 0 ? (allowed[0] ?? null) : column.default;
  const startKey = startRoute === null ? null : routeKey(startRoute);
  // Lock/catalog changes can leave an allowed route outside the current
  // options. Keep every one visible as stale instead of silently dropping it.
  const staleRoutes = allowed.filter(
    (route) => !column.options.some((option) => routeKey(option) === routeKey(route)),
  );
  const defaultSubtitle =
    column.default === null
      ? null
      : column.default.provider + " · " + column.default.model;

  return (
    <section
      className={`${MODEL_MENU_CLASS}__column`}
      aria-labelledby={headingId}
      aria-busy={busy}
    >
      <div className={`${MODEL_MENU_CLASS}__head`} id={headingId}>
        <span className={`${MODEL_MENU_CLASS}__head-icon`} aria-hidden="true">
          {props.icon}
        </span>
        <span>{props.title}</span>
      </div>
      <p className={`${MODEL_MENU_CLASS}__note`}>{t("model.menu.allowedHint")}</p>
      {fromSettings ? (
        <p
          className={`${MODEL_MENU_CLASS}__note ${MODEL_MENU_CLASS}__note--settings`}
          data-from-settings="true"
        >
          {t("model.menu.fromSettings")}
        </p>
      ) : null}
      <div className={`${MODEL_MENU_CLASS}__list`}>
        {fromSettings ? null : (
          <button
            type="button"
            className={`${MODEL_MENU_CLASS}__option`}
            aria-pressed={inheritsOnly}
            disabled={!props.enabled || busy}
            title={t("model.menu.inheritedOnly")}
            onClick={() => props.onPick(kind, [])}
          >
            <span className={`${MODEL_MENU_CLASS}__check`} aria-hidden="true">
              {inheritsOnly ? "✓" : ""}
            </span>
            <span className={`${MODEL_MENU_CLASS}__texts`}>
              <span className={`${MODEL_MENU_CLASS}__model`}>
                {t("model.menu.inheritedOnly")}
              </span>
              {defaultSubtitle === null ? null : (
                <span className={`${MODEL_MENU_CLASS}__provider`}>
                  {defaultSubtitle}
                </span>
              )}
            </span>
            {pending === pendingKey(kind, null) ? (
              <span className={`${MODEL_MENU_CLASS}__pending`} aria-hidden="true">
                …
              </span>
            ) : null}
          </button>
        )}
        {staleRoutes.map((staleRoute) => {
          const staleKey = routeKey(staleRoute);
          const staleLabel = staleRoute.provider + "/" + staleRoute.model;
          // A route the catalog no longer offers stays part of the set until
          // the human drops it, so it must stay a REAL checkbox: unticking is
          // the only way to remove a provider that left the profile. Without
          // this the whole column answers 400 forever (the set is re-sent on
          // every tick and level change with the dead member still in it).
          return (
            <div
              key={staleKey}
              className={[
                `${MODEL_MENU_CLASS}__option`,
                `${MODEL_MENU_CLASS}__option--ticked`,
                `${MODEL_MENU_CLASS}__option--stale`,
                !props.enabled || busy ? `${MODEL_MENU_CLASS}__option--disabled` : "",
              ]
                .filter((part) => part !== "")
                .join(" ")}
              data-stale="true"
              title={staleLabel}
            >
              <label
                className={`${MODEL_MENU_CLASS}__option-main`}
                title={t("model.menu.stale.remove")}
              >
                <input
                  type="checkbox"
                  className={`${MODEL_MENU_CLASS}__box`}
                  checked
                  disabled={!props.enabled || busy}
                  aria-label={staleLabel + " — " + t("model.menu.stale.remove")}
                  onChange={() => props.onToggle(kind, staleRoute)}
                />
                <span className={`${MODEL_MENU_CLASS}__texts`}>
                  <span className={`${MODEL_MENU_CLASS}__provider`}>
                    {staleRoute.provider}
                  </span>
                  <span className={`${MODEL_MENU_CLASS}__model`}>
                    {staleRoute.model}
                  </span>
                </span>
              </label>
              <span className={`${MODEL_MENU_CLASS}__stale-tag`}>
                {t("model.menu.stale")}
              </span>
              {pending === pendingKey(kind, staleRoute) ? (
                <span className={`${MODEL_MENU_CLASS}__pending`} aria-hidden="true">
                  …
                </span>
              ) : null}
            </div>
          );
        })}
        {column.options.length === 0 ? (
          <p className={`${MODEL_MENU_CLASS}__empty`} role="note">
            {props.loading ? t("model.menu.loading") : t("model.menu.empty")}
          </p>
        ) : (
          column.options.map((option) => {
            const key = routeKey(option);
            const ticked = allowedKeys.has(key);
            const current = startKey === key;
            const stored = allowed.find((route) => routeKey(route) === key);
            const storedLevel = stored?.reasoningEffort;
            const levelValue =
              storedLevel !== undefined &&
              option.reasoningEfforts?.some((level) => level.id === storedLevel)
                ? storedLevel
                : "";
            const defaultLevel =
              option.defaultReasoningEffort === undefined
                ? null
                : option.reasoningEfforts?.find(
                    (level) => level.id === option.defaultReasoningEffort,
                  ) ?? null;
            const defaultLabel =
              defaultLevel === null
                ? t("model.menu.reasoning.default")
                : t("model.menu.reasoning.defaultNamed", {
                    level: reasoningLevelName(defaultLevel, t),
                  });
            return (
              <div
                key={key}
                className={[
                  `${MODEL_MENU_CLASS}__option`,
                  ticked ? `${MODEL_MENU_CLASS}__option--ticked` : "",
                  current ? `${MODEL_MENU_CLASS}__option--current` : "",
                  !props.enabled || busy ? `${MODEL_MENU_CLASS}__option--disabled` : "",
                ]
                  .filter((part) => part !== "")
                  .join(" ")}
                title={option.provider + "/" + option.model}
              >
                <label className={`${MODEL_MENU_CLASS}__option-main`}>
                  <input
                    type="checkbox"
                    className={`${MODEL_MENU_CLASS}__box`}
                    checked={ticked}
                    disabled={!props.enabled || busy}
                    aria-label={option.provider + "/" + (option.label ?? option.model)}
                    aria-current={current ? "true" : undefined}
                    onChange={() =>
                      props.onToggle(kind, {
                        provider: option.provider,
                        model: option.model,
                      })
                    }
                  />
                  <span className={`${MODEL_MENU_CLASS}__texts`}>
                    <span className={`${MODEL_MENU_CLASS}__provider`}>
                      {option.provider}
                    </span>
                    <span className={`${MODEL_MENU_CLASS}__model`}>
                      {option.label ?? option.model}
                    </span>
                  </span>
                </label>
                {current ? (
                  <span className={`${MODEL_MENU_CLASS}__starts`}>
                    {t("model.menu.startsHere")}
                  </span>
                ) : null}
                {option.reasoningEfforts === undefined ||
                option.reasoningEfforts.length === 0 ? null : (
                  <select
                    className={`${MODEL_MENU_CLASS}__level`}
                    value={levelValue}
                    disabled={!props.enabled || busy}
                    aria-label={t("model.menu.reasoning.ariaLabel", {
                      model:
                        option.provider + "/" + (option.label ?? option.model),
                    })}
                    title={t("model.menu.reasoning.label")}
                    onChange={(event) =>
                      props.onSetReasoning(
                        kind,
                        {
                          provider: option.provider,
                          model: option.model,
                        },
                        event.currentTarget.value,
                      )
                    }
                  >
                    <option value="">{defaultLabel}</option>
                    {option.reasoningEfforts.map((level) => (
                      <option key={level.id} value={level.id}>
                        {reasoningLevelName(level, t)}
                      </option>
                    ))}
                  </select>
                )}
                {pending === pendingKey(kind, option) ? (
                  <span
                    className={`${MODEL_MENU_CLASS}__pending`}
                    aria-hidden="true"
                  >
                    …
                  </span>
                ) : null}
              </div>
            );
          })
        )}
      </div>
    </section>
  );
}

/**
 * The Agent teamwork row: one status read, and the stock toggle only when the
 * host's root gate says it is safe. A status-only row always carries its
 * honest reason, so a team leader never appears broken.
 */
function TeamStatusRow(props: {
  t: TranslateFn;
  team: ModelMenuTeamSnapshot;
  pending: boolean;
  onToggle: () => void;
}): JSX.Element {
  const { t, team } = props;
  const reasonKey =
    team.reason === undefined ? null : TEAM_REASON_KEY[team.reason];
  return (
    <div
      className={`${MODEL_MENU_CLASS}__team`}
      data-team-state={team.state}
      data-team-can-toggle={team.canToggle ? "true" : "false"}
    >
      <span className={`${MODEL_MENU_CLASS}__team-label`}>
        {t("model.menu.teamwork")}
      </span>
      {team.canToggle ? (
        <button
          type="button"
          role="switch"
          aria-checked={team.state === "on"}
          aria-label={t("model.menu.teamwork.toggle")}
          className={`${MODEL_MENU_CLASS}__team-switch`}
          disabled={props.pending}
          onClick={props.onToggle}
        >
          {t(TEAM_STATE_KEY[team.state])}
          {props.pending ? (
            <span className={`${MODEL_MENU_CLASS}__pending`} aria-hidden="true">
              …
            </span>
          ) : null}
        </button>
      ) : (
        <span className={`${MODEL_MENU_CLASS}__team-status`}>
          {t(TEAM_STATE_KEY[team.state])}
        </span>
      )}
      {team.canToggle || reasonKey === null ? null : (
        <span className={`${MODEL_MENU_CLASS}__team-hint`}>
          {t(reasonKey)}
        </span>
      )}
    </div>
  );
}

/**
 * Build the dock component for a bound translate seat. The returned component
 * is a plain function; the slot registry receives it directly.
 */
const MODE_LABEL_KEY: Record<SessionMode, string> = {
  inactive: "model.menu.mode.inactive",
  dispatcher: "model.menu.mode.dispatcher",
  "team-leader": "model.menu.mode.team-leader",
};

/**
 * The chat's MODE row: where this session stands right now, plus the two
 * buttons that start one. This is why the dock exists in every session - the
 * routes a user picks here are the ones a later activation will summon with.
 *
 * An active chat keeps both buttons visible but disabled: the class and the
 * policy of an activation are fixed for its life (ADR-0005/ADR-0034), so the
 * hint says so instead of offering a start that would be refused.
 */
function SessionModeRow(props: {
  t: TranslateFn;
  mode: SessionMode;
  canStart: boolean;
  pending: boolean;
  onStart: (mode: SessionStartMode) => void;
}): JSX.Element {
  const disabled = !props.canStart || props.pending;
  return (
    <div className={`${MODEL_MENU_CLASS}__mode`} data-mode={props.mode}>
      <span className={`${MODEL_MENU_CLASS}__mode-label`}>
        {props.t("model.menu.mode")}
      </span>
      <span className={`${MODEL_MENU_CLASS}__mode-value`}>
        {props.t(MODE_LABEL_KEY[props.mode])}
      </span>
      <span className={`${MODEL_MENU_CLASS}__actions`}>
        <button
          type="button"
          className={`${MODEL_MENU_CLASS}__start`}
          disabled={disabled}
          aria-pressed={props.mode === "dispatcher"}
          onClick={() => props.onStart("dispatcher")}
        >
          {props.t("model.menu.start.dispatcher")}
        </button>
        <button
          type="button"
          className={`${MODEL_MENU_CLASS}__start`}
          disabled={disabled}
          aria-pressed={props.mode === "team-leader"}
          onClick={() => props.onStart("team-leader")}
        >
          {props.t("model.menu.start.team-leader")}
        </button>
      </span>
      {props.canStart ? null : (
        <span className={`${MODEL_MENU_CLASS}__mode-hint`}>
          {props.t("model.menu.start.fixed")}
        </span>
      )}
    </div>
  );
}

export function createComposerModelMenu(
  t: TranslateFn,
): (props?: unknown) => JSX.Element | null {
  return function ComposerModelMenu(props?: unknown): JSX.Element | null {
    const sessionId = readSessionId(props);
    const useSession = readSessionReadyHook(props);
    // The dock mounts before a restored session's log has finished opening;
    // that transition is the authoritative "host is ready" signal here.
    const sessionReady = useSession === null ? true : useSession(sessionIsOpen);
    const [snapshot, setSnapshot] = useState<ModelMenuSnapshot | null>(null);
    const [open, setOpen] = useState(false);
    const [position, setPosition] = useState<MenuPosition | null>(null);
    const [pending, setPending] = useState<string | null>(null);
    const [notice, setNotice] = useState<MenuNotice>(null);
    // The host's own sentence for a refusal (a start the activation path
    // declined). Null falls back to the generic error copy.
    const [noticeText, setNoticeText] = useState<string | null>(null);
    const [refreshing, setRefreshing] = useState(false);
    const [loadGeneration, setLoadGeneration] = useState(0);
    const seatRef = useRef<HTMLSpanElement | null>(null);
    const buttonRef = useRef<HTMLButtonElement | null>(null);
    const dialogRef = useRef<HTMLDialogElement | null>(null);
    const refreshRef = useRef<AbortController | null>(null);
    const postRef = useRef<AbortController | null>(null);
    const loadedSessionRef = useRef<string | null>(null);
    /**
     * The session prop as of the LATEST render, for async continuations. It is
     * assigned during render on purpose: a passive-effect copy would still
     * hold the old id while an in-flight response's microtask runs against a
     * just-committed session switch.
     */
    const liveSessionRef = useRef<string | null>(sessionId);
    liveSessionRef.current = sessionId;
    const readySeenRef = useRef(sessionReady);

    // Revalidate once the session reaches `open`. Without this, the first GET
    // can land while a restored dispatcher's agent is still being resumed and
    // the component would stay hidden until the user switches sessions.
    useEffect(() => {
      if (readySeenRef.current === sessionReady) return undefined;
      readySeenRef.current = sessionReady;
      if (sessionReady) setLoadGeneration((value) => value + 1);
      return undefined;
    }, [sessionReady]);

    useEffect(() => {
      if (sessionId === null) {
        setSnapshot(null);
        setOpen(false);
        setNotice(null);
        return undefined;
      }
      const controller = new AbortController();
      let active = true;
      let attempt = 0;
      let timer: ReturnType<typeof setTimeout> | null = null;
      // A readiness revalidation must not blank a menu that is already on
      // screen; only an actual session switch resets the dock.
      if (loadedSessionRef.current !== sessionId) {
        loadedSessionRef.current = sessionId;
        // A write in flight belongs to the chat it was sent for. Aborting on
        // the switch (not only on unmount) keeps a late 200 from installing
        // the previous chat's state; the live-session checks in every
        // continuation cover a response that slipped past the abort anyway.
        postRef.current?.abort();
        postRef.current = null;
        setPending(null);
        setSnapshot(null);
        setOpen(false);
        setNotice(null);
        setNoticeText(null);
      }
      const load = (): void => {
        void fetchMenuState(sessionId, controller.signal).then((outcome) => {
          // A late read belongs to the chat it was requested for: compare the
          // response's session with the CURRENT prop, not only with `active`.
          if (!active || liveSessionRef.current !== sessionId) return;
          if (outcome.kind === "ready") {
            setSnapshot(outcome.snapshot);
            return;
          }
          // A restored dispatcher can be selected before the host's live
          // dispatcher set contains it. Retry the startup miss a bounded
          // number of times (the readiness effect restarts the budget with an
          // immediate read), and settle back to hidden for a genuine
          // ordinary/worker chat. A transient transport failure keeps any
          // menu already on screen.
          if (attempt < MODEL_MENU_STARTUP_RETRY_MS.length) {
            const delay = MODEL_MENU_STARTUP_RETRY_MS[attempt];
            attempt += 1;
            timer = setTimeout(() => {
              timer = null;
              if (active) load();
            }, delay);
            return;
          }
          if (outcome.kind === "ineligible") {
            setSnapshot(null);
            setOpen(false);
            setNotice(null);
          }
        });
      };
      load();
      return () => {
        active = false;
        if (timer !== null) clearTimeout(timer);
        controller.abort();
      };
    }, [sessionId, loadGeneration]);

    useEffect(() => {
      if (!open || sessionId === null) return undefined;
      const controller = new AbortController();
      let active = true;
      refreshRef.current = controller;
      setRefreshing(true);
      void fetchMenuState(sessionId, controller.signal)
        .then((outcome) => {
          if (!active || liveSessionRef.current !== sessionId) return;
          if (outcome.kind === "ready") {
            setSnapshot(outcome.snapshot);
          } else if (outcome.kind === "ineligible") {
            setSnapshot(null);
            setOpen(false);
            setNotice(null);
          }
        })
        .finally(() => {
          if (active) setRefreshing(false);
        });
      return () => {
        active = false;
        controller.abort();
        if (refreshRef.current === controller) refreshRef.current = null;
        setRefreshing(false);
      };
    }, [open, sessionId]);

    useEffect(() => {
      if (!open) return undefined;
      const dialog = dialogRef.current;
      if (dialog === null) return undefined;
      let modal = false;
      if (!dialog.open) {
        if (typeof dialog.showModal === "function") {
          try {
            dialog.showModal();
            modal = true;
          } catch {
            dialog.setAttribute("open", "");
          }
        } else if (typeof dialog.show === "function") {
          try {
            dialog.show();
          } catch {
            dialog.setAttribute("open", "");
          }
        } else {
          // jsdom has neither method: the open attribute is enough for
          // static markup checks.
          dialog.setAttribute("open", "");
        }
      }
      // showModal() focuses the first focusable descendant itself; keep the
      // fallback path keyboard-reachable too.
      const first = dialog.querySelector<HTMLElement>(
        "button:not(:disabled), [tabindex]:not([tabindex='-1'])",
      );
      if (modal && first !== null) {
        first.focus();
      } else if (!modal) {
        dialog.focus();
      }
      // Escape is handled by the document keydown listener for both modes;
      // cancel also keeps a native close from desynchronising React state.
      const onCancel = (event: Event): void => {
        event.preventDefault();
        setOpen(false);
        buttonRef.current?.focus();
      };
      // A modal dialog reports a backdrop press as a click on the dialog
      // itself. Close only when the pointer is outside the surface rect, so
      // pressing the surface padding does not dismiss it.
      const onClick = (event: MouseEvent): void => {
        if (event.target !== dialog || event.detail === 0) return;
        const rect = dialog.getBoundingClientRect();
        const outside =
          event.clientX < rect.left ||
          event.clientX > rect.right ||
          event.clientY < rect.top ||
          event.clientY > rect.bottom;
        if (outside) setOpen(false);
      };
      dialog.addEventListener("cancel", onCancel);
      dialog.addEventListener("click", onClick);
      return () => {
        dialog.removeEventListener("cancel", onCancel);
        dialog.removeEventListener("click", onClick);
        if (typeof dialog.close === "function" && dialog.open) {
          try {
            dialog.close();
            return;
          } catch {
            // fall through to the attribute fallback
          }
        }
        dialog.removeAttribute("open");
      };
    }, [open]);

    useEffect(() => {
      if (!open) return undefined;
      const update = (): void => {
        const next = measureMenuPosition(
          buttonRef.current,
          snapshot?.columnKinds.length ?? 0,
        );
        if (next === null) return;
        setPosition((previous) =>
          previous !== null &&
          previous.left === next.left &&
          previous.bottom === next.bottom &&
          previous.width === next.width &&
          previous.maxHeight === next.maxHeight
            ? previous
            : next,
        );
      };
      update();
      window.addEventListener("resize", update);
      document.addEventListener("scroll", update, true);
      return () => {
        window.removeEventListener("resize", update);
        document.removeEventListener("scroll", update, true);
      };
    }, [open, snapshot?.columnKinds.length]);

    useEffect(() => {
      if (!open) return undefined;
      const onPointerDown = (event: PointerEvent): void => {
        const seat = seatRef.current;
        const target = event.target as Node | null;
        if (seat !== null && target !== null && seat.contains(target)) return;
        setOpen(false);
      };
      const onKeyDown = (event: KeyboardEvent): void => {
        if (event.key !== "Escape") return;
        event.stopPropagation();
        setOpen(false);
        buttonRef.current?.focus();
      };
      document.addEventListener("pointerdown", onPointerDown, true);
      document.addEventListener("keydown", onKeyDown, true);
      return () => {
        document.removeEventListener("pointerdown", onPointerDown, true);
        document.removeEventListener("keydown", onKeyDown, true);
      };
    }, [open]);

    useEffect(() => {
      return () => {
        postRef.current?.abort();
      };
    }, []);

    if (sessionId === null || snapshot === null) return null;

    const buttonLabel = t("model.menu.button");
    const menuTitle = t("model.menu.title");
    const busy = pending !== null;
    // The routes are the unlock surface. The host's `enabled` flag is only a
    // legacy hint: a readable catalog can offer routes under a locked profile,
    // and a stale host may still say false. Enable exactly when there is a
    // route to pick; only a genuinely empty board shows the disabled hint.
    const controlsEnabled = modelMenuControlsEnabled(snapshot);

    const toggle = (): void => {
      if (open) {
        setOpen(false);
        return;
      }
      const next = measureMenuPosition(
        buttonRef.current,
        snapshot.columnKinds.length,
      );
      if (next === null) return;
      setPosition(next);
      setNotice(null);
      setOpen(true);
    };

    const pick = (
      kind: ModelColumnKind,
      routes: readonly ModelRoute[],
      clickedRoute: ModelRoute | null = null,
    ): void => {
      if (pending !== null || !controlsEnabled) return;
      // Send under the live session prop, read at send time: the click handler
      // can belong to a render the switch has already superseded.
      const target = liveSessionRef.current;
      if (target === null) return;
      // A pick must win over the open-time refresh: otherwise a slow GET
      // answered before the POST could put the old selection back.
      refreshRef.current?.abort();
      const controller = new AbortController();
      postRef.current?.abort();
      postRef.current = controller;
      // The pending mark rides the CLICKED row, not the selection's first
      // route: ticking APPENDS, so routes[0] is usually a different row (and
      // unticking the only route would put the mark on "Inherited only").
      setPending(pendingKey(kind, clickedRoute));
      setNotice(null);
      setNoticeText(null);
      const patch: MenuPickPatch =
        kind === "dispatcher" ? { dispatcher: routes } : { worker: routes };
      void postMenuChoice(target, patch, controller.signal)
        .then((outcome) => {
          if (controller.signal.aborted) return;
          // The session moved on while this write was in flight: the answer
          // belongs to another chat and must not touch this one's board.
          if (liveSessionRef.current !== target) return;
          if (outcome.kind === "ready") {
            setSnapshot(outcome.snapshot);
            setNotice("saved");
            setNoticeText(null);
            return;
          }
          if (outcome.kind === "ineligible") {
            setSnapshot(null);
            setOpen(false);
            setNotice(null);
            setNoticeText(null);
            return;
          }
          // The host stated why it refused (a 400/403/503 body): show ITS
          // sentence, and keep the generic copy only for an empty one.
          setNotice("error");
          setNoticeText(outcome.message ?? null);
        })
        .catch(() => {
          if (!controller.signal.aborted) setNotice("error");
        })
        .finally(() => {
          if (!controller.signal.aborted) setPending(null);
      });
    };

    /**
     * Tick or untick ONE route (ADR-0038 multi-select). Ticking APPENDS, so the
     * first ticked route keeps its place as the route a summon starts on;
     * unticking removes it, and unticking the last one leaves the empty set,
     * which means "inherited only".
     */
    const toggleRoute = (kind: ModelColumnKind, route: ModelRoute): void => {
      if (pending !== null || !controlsEnabled) return;
      const column = snapshot.columns[kind];
      if (column === undefined) return;
      const key = routeKey(route);
      const next = column.selected.some((kept) => routeKey(kept) === key)
        ? column.selected.filter((kept) => routeKey(kept) !== key)
        : [...column.selected, route];
      pick(kind, next, route);
    };

    /**
     * Store (or clear) one route's reasoning level. A level can only ride a
     * route that is part of this chat's allowed set, so choosing one on an
     * unticked row ticks it; clearing a level keeps the route and leaves the
     * stored shape without `reasoningEffort`, meaning "model default".
     */
    const setRouteReasoning = (
      kind: ModelColumnKind,
      route: ModelRoute,
      level: string,
    ): void => {
      if (pending !== null || !controlsEnabled) return;
      const column = snapshot.columns[kind];
      if (column === undefined) return;
      const key = routeKey(route);
      const index = column.selected.findIndex(
        (kept) => routeKey(kept) === key,
      );
      const trimmed = level.trim();
      if (trimmed === "") {
        if (index < 0) return;
      }
      const next = column.selected.map((kept, position) =>
        position === index
          ? trimmed === ""
            ? { provider: kept.provider, model: kept.model }
            : {
                provider: kept.provider,
                model: kept.model,
                reasoningEffort: trimmed,
              }
          : kept,
      );
      if (index < 0) {
        next.push({
          provider: route.provider,
          model: route.model,
          reasoningEffort: trimmed,
        });
      }
      if (sameRouteSelection(column.selected, next)) return;
      pick(kind, next, route);
    };

    const toggleTeamwork = (): void => {
      const team = snapshot.team;
      if (team === null || !team.canToggle || pending !== null) return;
      const target = liveSessionRef.current;
      if (target === null) return;
      refreshRef.current?.abort();
      const controller = new AbortController();
      postRef.current?.abort();
      postRef.current = controller;
      setPending("team");
      setNotice(null);
      setNoticeText(null);
      void postMenuChoice(
        target,
        { teamEnabled: team.state !== "on" },
        controller.signal,
      )
        .then((outcome) => {
          if (controller.signal.aborted) return;
          if (liveSessionRef.current !== target) return;
          if (outcome.kind === "ready") {
            setSnapshot(outcome.snapshot);
            setNotice("saved");
            setNoticeText(null);
            return;
          }
          if (outcome.kind === "ineligible") {
            setSnapshot(null);
            setOpen(false);
            setNotice(null);
            setNoticeText(null);
            return;
          }
          // The host's own sentence, e.g. the root-only teamwork refusal.
          setNotice("error");
          setNoticeText(outcome.message ?? null);
        })
        .catch(() => {
          if (!controller.signal.aborted) setNotice("error");
        })
        .finally(() => {
          if (!controller.signal.aborted) setPending(null);
        });
    };

    // Start one mode for this chat: the same thing the user would otherwise
    // type. The host runs the activation (and, for `/dsh-bot`, the command
    // itself through its own command runtime), then answers with the new
    // state, so the status row and the disabled buttons follow immediately.
    const startMode = (mode: SessionStartMode): void => {
      if (pending !== null || !snapshot.canStart) return;
      const target = liveSessionRef.current;
      if (target === null) return;
      refreshRef.current?.abort();
      const controller = new AbortController();
      postRef.current?.abort();
      postRef.current = controller;
      setPending("mode");
      setNotice(null);
      setNoticeText(null);
      void postMenuChoice(target, { mode }, controller.signal)
        .then((outcome) => {
          if (controller.signal.aborted) return;
          if (liveSessionRef.current !== target) return;
          if (outcome.kind === "ready") {
            setSnapshot(outcome.snapshot);
            setNotice("started");
            setNoticeText(null);
            return;
          }
          if (outcome.kind === "ineligible") {
            setSnapshot(null);
            setOpen(false);
            setNotice(null);
            setNoticeText(null);
            return;
          }
          setNotice("error");
          setNoticeText(outcome.message ?? null);
        })
        .catch(() => {
          if (!controller.signal.aborted) setNotice("error");
        })
        .finally(() => {
          if (!controller.signal.aborted) setPending(null);
        });
    };

    // The board is built from the columns the host actually sent: one column
    // for a team leader, two for a root dispatcher. No blank filler column.
    const columnViews = snapshot.columnKinds.flatMap((kind) => {
      const column = snapshot.columns[kind];
      if (column === undefined) return [];
      return [
        {
          kind,
          column,
          title: t(
            kind === "dispatcher"
              ? "model.menu.teamLeaders"
              : "model.menu.subagents",
          ),
          icon:
            kind === "dispatcher" ? (
              <TeamLeaderComposerIcon size={16} />
            ) : (
              <WorkerComposerIcon size={16} />
            ),
        },
      ];
    });

    return (
      <span className={MODEL_MENU_CLASS} ref={seatRef}>
        <style>{MODEL_MENU_CSS}</style>
        <button
          type="button"
          ref={buttonRef}
          className={`${MODEL_MENU_CLASS}__button`}
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-label={buttonLabel}
          title={buttonLabel}
          onClick={toggle}
        >
          {snapshot.role === "team-leader" ? (
            <TeamLeaderComposerIcon size={16} />
          ) : (
            <DispatcherComposerIcon size={16} />
          )}
        </button>
        {open && position !== null ? (
          <dialog
            ref={dialogRef}
            className={`${MODEL_MENU_CLASS}__surface`}
            tabIndex={-1}
            aria-label={menuTitle}
            style={{
              left: position.left,
              bottom: position.bottom,
              width: position.width,
              maxHeight: position.maxHeight,
            }}
          >
            <div className={`${MODEL_MENU_CLASS}__title`}>{menuTitle}</div>
            <SessionModeRow
              t={t}
              mode={snapshot.mode}
              canStart={snapshot.canStart}
              pending={busy}
              onStart={startMode}
            />
            <div
              className={`${MODEL_MENU_CLASS}__columns`}
              data-columns={columnViews.length}
            >
              {columnViews.map((view) => (
                <ModelColumn
                  key={view.kind}
                  kind={view.kind}
                  title={view.title}
                  icon={view.icon}
                  column={view.column}
                  enabled={controlsEnabled}
                  pending={pending}
                  loading={refreshing}
                  t={t}
                  onPick={pick}
                  onToggle={toggleRoute}
                  onSetReasoning={setRouteReasoning}
                />
              ))}
            </div>
            {snapshot.team === null ? null : (
              <TeamStatusRow
                t={t}
                team={snapshot.team}
                pending={pending === "team"}
                onToggle={toggleTeamwork}
              />
            )}
            {snapshot.note === null ? null : (
              <p className={`${MODEL_MENU_CLASS}__note`}>{snapshot.note}</p>
            )}
            <div
              className={
                `${MODEL_MENU_CLASS}__foot` +
                (notice === null ? "" : ` ${MODEL_MENU_CLASS}__foot--notice`)
              }
              role="status"
              aria-live="polite"
            >
              {notice === "error" ? (
                <span className={`${MODEL_MENU_CLASS}__error`}>
                  {noticeText ?? t("model.menu.error")}
                </span>
              ) : null}
              {notice === "saved" ? (
                <span className={`${MODEL_MENU_CLASS}__saved`}>
                  {t("model.menu.saved")}
                </span>
              ) : null}
              {notice === "started" ? (
                <span className={`${MODEL_MENU_CLASS}__saved`}>
                  {t("model.menu.mode.started")}
                </span>
              ) : null}
              {controlsEnabled ? null : (
                <span className={`${MODEL_MENU_CLASS}__hint`}>
                  {t("model.menu.disabled")}
                </span>
              )}
            </div>
          </dialog>
        ) : null}
      </span>
    );
  };
}
