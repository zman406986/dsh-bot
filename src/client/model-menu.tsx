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
 * ## It renders nothing unless the host says this session can use it
 *
 * The component asks `GET /dsh-bot/model-menu?session=<id>` once for the
 * session. Ordinary chats/workers answer `eligible:false`; older hosts answer
 * 404; a network failure or a malformed payload is treated the same way. In
 * all of those cases the component returns `null` and the composer stays
 * untouched. The host is the authority on whether a pick is valid (a summoned
 * team leader may set its worker default only), so this component never
 * second-guesses the payload beyond shape checks.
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
 * into the live dispatcher set, so the first GET answers ineligible/404. The
 * retries cover that startup window; a genuine ordinary/worker chat settles
 * back to hidden once the budget is spent.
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

/** A route is exactly `{provider, model}`. */
interface ModelRoute {
  readonly provider: string;
  readonly model: string;
}

interface ModelRouteOption extends ModelRoute {
  readonly label?: string;
}

interface ModelColumnSnapshot {
  readonly default: ModelRoute | null;
  readonly selected: ModelRoute | null;
  readonly options: readonly ModelRouteOption[];
}

/** Which summon routes the acting session controls; the host decides. */
type ModelMenuRole = "dispatcher" | "team-leader";

interface ModelMenuSnapshot {
  readonly enabled: boolean;
  readonly note: string | null;
  readonly role: ModelMenuRole;
  /** Only the columns the host sent, in display order (one or two). */
  readonly columnKinds: readonly ModelColumnKind[];
  readonly columns: Readonly<
    Partial<Record<ModelColumnKind, ModelColumnSnapshot>>
  >;
}

type ModelColumnKind = "dispatcher" | "worker";

type MenuNotice = "error" | "saved" | null;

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
  | { readonly kind: "failed" };

interface MenuPickPatch {
  readonly dispatcher?: ModelRoute | null;
  readonly worker?: ModelRoute | null;
}

const MENU_WIDTH = 432;
const MENU_SINGLE_WIDTH = 264;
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
  return { provider, model };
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
    const option: ModelRouteOption =
      typeof label === "string" && label.trim() !== ""
        ? { provider: route.provider, model: route.model, label }
        : route;
    const key = routeKey(option);
    if (seen.has(key)) continue;
    seen.add(key);
    options.push(option);
  }
  return options;
}

function parseColumn(value: unknown): ModelColumnSnapshot | null {
  const record = asRecord(value);
  if (record === null) return null;
  const fallback = parseOptionalRoute(record["default"]);
  const selected = parseOptionalRoute(record["selected"]);
  const options = parseOptions(record["options"]);
  if (fallback === undefined || selected === undefined || options === null) {
    return null;
  }
  return { default: fallback, selected, options };
}

/**
 * Validate one `GET`/`POST` payload. Returns `null` for a malformed body
 * (the caller hides the surface or shows the inline error), `{eligible:false}`
 * for an honest "not for this session", and the usable snapshot otherwise.
 * `policy` is read only for `enabled`; the other contract fields are for the
 * host's own display and are deliberately ignored here.
 */
export function parseModelMenuPayload(
  payload: unknown,
  sessionId: string,
): { readonly eligible: boolean; readonly snapshot: ModelMenuSnapshot | null } | null {
  const record = asRecord(payload);
  if (record === null || record["ok"] !== true) return null;
  const returnedSession = record["sessionId"];
  if (typeof returnedSession === "string" && returnedSession !== sessionId) {
    return null;
  }
  const eligible = record["eligible"];
  if (typeof eligible !== "boolean") return null;
  if (!eligible) return { eligible: false, snapshot: null };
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
  const columnKinds: ModelColumnKind[] = [];
  if (dispatcher !== null) columnKinds.push("dispatcher");
  if (worker !== null) columnKinds.push("worker");
  const policy = asRecord(record["policy"]);
  const note = policy === null ? undefined : policy["note"];
  return {
    eligible: true,
    snapshot: {
      enabled: policy === null || policy["enabled"] !== false,
      note:
        typeof note === "string" && note.trim() !== "" ? note.trim() : null,
      role,
      columnKinds,
      columns: {
        ...(dispatcher === null ? {} : { dispatcher }),
        ...(worker === null ? {} : { worker }),
      },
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

function routeKey(route: ModelRoute): string {
  return route.provider + "\u0000" + route.model;
}

function pendingKey(kind: ModelColumnKind, route: ModelRoute | null): string {
  return kind + ":" + (route === null ? "default" : routeKey(route));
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
    // must not hide a menu that is already on screen.
    if (!response.ok) {
      return response.status === 403 || response.status === 404
        ? { kind: "ineligible" }
        : { kind: "unavailable" };
    }
    const payload: unknown = await response.json();
    const parsed = parseModelMenuPayload(payload, sessionId);
    if (parsed === null) return { kind: "unavailable" };
    if (!parsed.eligible || parsed.snapshot === null) {
      return { kind: "ineligible" };
    }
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
    // The session can stop being an eligible dispatcher between the GET and
    // this POST (403) or disappear (404): drop the dock instead of offering
    // a retry that can never succeed. 503 keeps the menu open for a retry.
    if (!response.ok) {
      return response.status === 403 || response.status === 404
        ? { kind: "ineligible" }
        : { kind: "failed" };
    }
    const payload: unknown = await response.json();
    const parsed = parseModelMenuPayload(payload, sessionId);
    if (parsed === null) return { kind: "failed" };
    if (!parsed.eligible || parsed.snapshot === null) {
      return { kind: "ineligible" };
    }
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
.${MODEL_MENU_CLASS}__column{display:flex;flex:1 1 0;flex-direction:column;gap:4px;min-width:0;padding:6px;border:1px solid var(--dsw-alias-border-l3);border-radius:10px;background:var(--dsw-alias-bg-layer-2)}
.${MODEL_MENU_CLASS}__head{display:flex;align-items:center;gap:6px;padding:2px 4px;font-size:11px;font-weight:600;color:var(--dsw-alias-label-secondary)}
.${MODEL_MENU_CLASS}__head-icon{display:inline-flex;flex:none;color:var(--dsw-alias-label-tertiary)}
.${MODEL_MENU_CLASS}__list{display:flex;flex-direction:column;gap:2px;max-height:300px;overflow-y:auto;overscroll-behavior:contain}
.${MODEL_MENU_CLASS}__option{display:flex;align-items:center;gap:6px;width:100%;min-width:0;padding:5px 6px;border:0;border-radius:8px;background:transparent;color:inherit;font:inherit;font-size:12px;text-align:left;cursor:pointer}
.${MODEL_MENU_CLASS}__option:hover{background:var(--dsw-alias-interactive-bg-hover)}
.${MODEL_MENU_CLASS}__option[aria-pressed="true"]{background:var(--dsw-alias-interactive-bg-hover)}
.${MODEL_MENU_CLASS}__option--current{box-shadow:inset 2px 0 0 var(--dsw-alias-state-business-primary)}
.${MODEL_MENU_CLASS}__option:disabled{cursor:default;opacity:.55}
.${MODEL_MENU_CLASS}__option:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:-2px}
.${MODEL_MENU_CLASS}__check{flex:none;width:14px;font-size:11px;line-height:1;color:var(--dsw-alias-state-business-primary)}
.${MODEL_MENU_CLASS}__texts{display:flex;flex-direction:column;gap:1px;min-width:0}
.${MODEL_MENU_CLASS}__provider{overflow:hidden;font-size:10px;color:var(--dsw-alias-label-tertiary);text-overflow:ellipsis;white-space:nowrap}
.${MODEL_MENU_CLASS}__model{overflow:hidden;font-size:12px;color:var(--dsw-alias-label-primary);text-overflow:ellipsis;white-space:nowrap}
.${MODEL_MENU_CLASS}__pending{margin-left:auto;color:var(--dsw-alias-label-tertiary)}
.${MODEL_MENU_CLASS}__empty{margin:4px 6px;font-size:11px;color:var(--dsw-alias-label-tertiary)}
.${MODEL_MENU_CLASS}__stale{display:flex;align-items:center;gap:6px;padding:5px 6px;border:1px dashed var(--dsw-alias-border-l2);border-radius:8px;color:var(--dsw-alias-label-secondary)}
.${MODEL_MENU_CLASS}__stale-mark{flex:none;width:14px;font-size:11px;line-height:1;color:var(--dsw-alias-state-warn-primary)}
.${MODEL_MENU_CLASS}__stale-tag{margin-left:auto;flex:none;font-size:10px;color:var(--dsw-alias-state-warn-primary)}
.${MODEL_MENU_CLASS}__note{margin:0;padding:2px 4px;font-size:10px;line-height:1.45;color:var(--dsw-alias-label-tertiary)}
.${MODEL_MENU_CLASS}__foot{display:flex;align-items:center;gap:8px;min-height:14px;padding:6px 4px 2px;font-size:11px}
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
  readonly onPick: (kind: ModelColumnKind, route: ModelRoute | null) => void;
}

function ModelColumn(props: ModelColumnProps): JSX.Element {
  const headingId = useId();
  const { column, kind, pending, t } = props;
  const busy = pending !== null;
  const selected = column.selected;
  const effective = selected ?? column.default;
  const effectiveKey = effective === null ? null : routeKey(effective);
  const selectedKey = selected === null ? null : routeKey(selected);
  const defaultActive = selected === null;
  // Lock/catalog changes can leave a selected override outside the current
  // options. Keep it visible as stale instead of silently clearing it.
  const staleRoute =
    selected !== null &&
    !column.options.some((option) => routeKey(option) === selectedKey)
      ? selected
      : null;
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
      <div className={`${MODEL_MENU_CLASS}__list`}>
        <button
          type="button"
          className={`${MODEL_MENU_CLASS}__option`}
          aria-pressed={defaultActive}
          disabled={!props.enabled || busy}
          title={t("model.menu.default")}
          onClick={() => props.onPick(kind, null)}
        >
          <span className={`${MODEL_MENU_CLASS}__check`} aria-hidden="true">
            {defaultActive ? "✓" : ""}
          </span>
          <span className={`${MODEL_MENU_CLASS}__texts`}>
            <span className={`${MODEL_MENU_CLASS}__model`}>
              {t("model.menu.default")}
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
        {staleRoute === null ? null : (
          <div
            className={`${MODEL_MENU_CLASS}__stale`}
            role="note"
            title={staleRoute.provider + "/" + staleRoute.model}
          >
            <span
              className={`${MODEL_MENU_CLASS}__stale-mark`}
              aria-hidden="true"
            >
              !
            </span>
            <span className={`${MODEL_MENU_CLASS}__texts`}>
              <span className={`${MODEL_MENU_CLASS}__provider`}>
                {staleRoute.provider}
              </span>
              <span className={`${MODEL_MENU_CLASS}__model`}>
                {staleRoute.model}
              </span>
            </span>
            <span className={`${MODEL_MENU_CLASS}__stale-tag`}>
              {t("model.menu.stale")}
            </span>
          </div>
        )}
        {column.options.length === 0 ? (
          <p className={`${MODEL_MENU_CLASS}__empty`} role="note">
            {props.loading ? t("model.menu.loading") : t("model.menu.empty")}
          </p>
        ) : (
          column.options.map((option) => {
            const key = routeKey(option);
            const chosen = selectedKey === key;
            const current = effectiveKey === key;
            return (
              <button
                key={key}
                type="button"
                className={
                  current
                    ? `${MODEL_MENU_CLASS}__option ${MODEL_MENU_CLASS}__option--current`
                    : `${MODEL_MENU_CLASS}__option`
                }
                aria-pressed={chosen}
                aria-current={current ? "true" : undefined}
                disabled={!props.enabled || busy}
                title={option.provider + "/" + option.model}
                onClick={() =>
                  props.onPick(kind, {
                    provider: option.provider,
                    model: option.model,
                  })
                }
              >
                <span
                  className={`${MODEL_MENU_CLASS}__check`}
                  aria-hidden="true"
                >
                  {chosen ? "✓" : ""}
                </span>
                <span className={`${MODEL_MENU_CLASS}__texts`}>
                  <span className={`${MODEL_MENU_CLASS}__provider`}>
                    {option.provider}
                  </span>
                  <span className={`${MODEL_MENU_CLASS}__model`}>
                    {option.label ?? option.model}
                  </span>
                </span>
                {pending === pendingKey(kind, option) ? (
                  <span
                    className={`${MODEL_MENU_CLASS}__pending`}
                    aria-hidden="true"
                  >
                    …
                  </span>
                ) : null}
              </button>
            );
          })
        )}
      </div>
    </section>
  );
}

/**
 * Build the dock component for a bound translate seat. The returned component
 * is a plain function; the slot registry receives it directly.
 */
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
    const [refreshing, setRefreshing] = useState(false);
    const [loadGeneration, setLoadGeneration] = useState(0);
    const seatRef = useRef<HTMLSpanElement | null>(null);
    const buttonRef = useRef<HTMLButtonElement | null>(null);
    const dialogRef = useRef<HTMLDialogElement | null>(null);
    const refreshRef = useRef<AbortController | null>(null);
    const postRef = useRef<AbortController | null>(null);
    const loadedSessionRef = useRef<string | null>(null);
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
        setSnapshot(null);
        setOpen(false);
        setNotice(null);
      }
      const load = (): void => {
        void fetchMenuState(sessionId, controller.signal).then((outcome) => {
          if (!active) return;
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
          if (!active) return;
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

    const pick = (kind: ModelColumnKind, route: ModelRoute | null): void => {
      if (pending !== null || !controlsEnabled) return;
      // A pick must win over the open-time refresh: otherwise a slow GET
      // answered before the POST could put the old selection back.
      refreshRef.current?.abort();
      const controller = new AbortController();
      postRef.current?.abort();
      postRef.current = controller;
      setPending(pendingKey(kind, route));
      setNotice(null);
      const patch: MenuPickPatch =
        kind === "dispatcher" ? { dispatcher: route } : { worker: route };
      void postMenuChoice(sessionId, patch, controller.signal)
        .then((outcome) => {
          if (controller.signal.aborted) return;
          if (outcome.kind === "ready") {
            setSnapshot(outcome.snapshot);
            setNotice("saved");
            return;
          }
          if (outcome.kind === "ineligible") {
            setSnapshot(null);
            setOpen(false);
            setNotice(null);
            return;
          }
          setNotice("error");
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
                />
              ))}
            </div>
            {snapshot.note === null ? null : (
              <p className={`${MODEL_MENU_CLASS}__note`}>{snapshot.note}</p>
            )}
            <div
              className={`${MODEL_MENU_CLASS}__foot`}
              role="status"
              aria-live="polite"
            >
              {notice === "error" ? (
                <span className={`${MODEL_MENU_CLASS}__error`}>
                  {t("model.menu.error")}
                </span>
              ) : null}
              {notice === "saved" ? (
                <span className={`${MODEL_MENU_CLASS}__saved`}>
                  {t("model.menu.saved")}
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
