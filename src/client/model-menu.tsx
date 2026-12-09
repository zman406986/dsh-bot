










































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


export const COMPOSER_DOCK_SLOT = "conversation.composer.dock";


export const MODEL_MENU_ENTRY_ID = "multitask-dispatcher-model-menu";







export const MODEL_MENU_DOCK_ORDER = -10;


export const MODEL_MENU_PATH = "/dsh-bot/model-menu";








export const MODEL_MENU_STARTUP_RETRY_MS = [300, 900, 1800] as const;





export interface ComposerModelMenuRegistrationOptions {
  readonly name: string;
  readonly id: string;
  readonly order: number;
  readonly locale: string;
}


export function composerModelMenuRegistration(): ComposerModelMenuRegistrationOptions {
  return {
    name: COMPOSER_DOCK_SLOT,
    id: MODEL_MENU_ENTRY_ID,
    order: MODEL_MENU_DOCK_ORDER,
    locale: LOCALE_NAMESPACE,
  };
}




interface ModelRoute {
  readonly provider: string;
  readonly model: string;
  readonly reasoningEffort?: string;
}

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

interface ModelColumnSnapshot {
  readonly default: ModelRoute | null;
  readonly selected: ModelRoute | null;
  readonly options: readonly ModelRouteOption[];
}


type ModelMenuRole = "dispatcher" | "team-leader";

interface ModelMenuSnapshot {
  readonly enabled: boolean;
  readonly note: string | null;
  readonly role: ModelMenuRole;
  readonly mode: SessionMode;
  readonly canStart: boolean;
  
  readonly columnKinds: readonly ModelColumnKind[];
  readonly columns: Readonly<
    Partial<Record<ModelColumnKind, ModelColumnSnapshot>>
  >;
}

type ModelColumnKind = "dispatcher" | "worker";

type MenuNotice = "error" | "saved" | "started" | null;

type SessionMode = "inactive" | "dispatcher" | "team-leader";

type SessionStartMode = Exclude<SessionMode, "inactive">;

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
    const reasoningEfforts = parseReasoningLevels(
      record === null ? undefined : record["reasoningEfforts"],
    );
    const rawDefault =
      record === null ? undefined : record["defaultReasoningEffort"];
    const defaultReasoningEffort =
      typeof rawDefault === "string" &&
      reasoningEfforts !== undefined &&
      reasoningEfforts.some((level) => level.id === rawDefault)
        ? rawDefault
        : undefined;
    const option: ModelRouteOption = {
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
  const columns = asRecord(record["columns"]);
  if (columns === null) return null;
  const hasDispatcher = columns["dispatcher"] !== undefined;
  const hasWorker = columns["worker"] !== undefined;
  
  
  if (!hasDispatcher && !hasWorker) return null;
  const dispatcher = hasDispatcher ? parseColumn(columns["dispatcher"]) : null;
  const worker = hasWorker ? parseColumn(columns["worker"]) : null;
  if ((hasDispatcher && dispatcher === null) || (hasWorker && worker === null)) {
    return null;
  }
  const role = parseRole(record["role"], hasDispatcher);
  if (role === null) return null;
  const mode = parseSessionMode(record["mode"], eligible, role);
  if (mode === null) return null;
  const columnKinds: ModelColumnKind[] = [];
  if (dispatcher !== null) columnKinds.push("dispatcher");
  if (worker !== null) columnKinds.push("worker");
  const policy = asRecord(record["policy"]);
  const note = policy === null ? undefined : policy["note"];
  return {
    eligible,
    snapshot: {
      enabled: policy === null || policy["enabled"] !== false,
      note:
        typeof note === "string" && note.trim() !== "" ? note.trim() : null,
      role,
      mode,
      canStart: mode === "inactive",
      columnKinds,
      columns: {
        ...(dispatcher === null ? {} : { dispatcher }),
        ...(worker === null ? {} : { worker }),
      },
    },
  };
}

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

export function modelMenuControlsEnabled(
  snapshot: Pick<ModelMenuSnapshot, "columnKinds" | "columns">,
): boolean {
  return snapshot.columnKinds.some(
    (kind) => (snapshot.columns[kind]?.options.length ?? 0) > 0,
  );
}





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

const KNOWN_REASONING_LEVELS = new Set([
  "off",
  "low",
  "medium",
  "high",
  "max",
  "xhigh",
]);

function reasoningLevelName(
  level: ModelReasoningLevel,
  t: TranslateFn,
): string {
  if (KNOWN_REASONING_LEVELS.has(level.id)) {
    return t("model.menu.reasoning." + level.id);
  }
  return level.name ?? level.id;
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
    
    
    
    if (!response.ok) {
      return response.status === 403 || response.status === 404
        ? { kind: "ineligible" }
        : { kind: "unavailable" };
    }
    const payload: unknown = await response.json();
    const parsed = parseModelMenuPayload(payload, sessionId);
    if (parsed === null) return { kind: "unavailable" };
    if (parsed.snapshot === null) {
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
    
    
    
    if (!response.ok) {
      return response.status === 403 || response.status === 404
        ? { kind: "ineligible" }
        : { kind: "failed" };
    }
    const payload: unknown = await response.json();
    const parsed = parseModelMenuPayload(payload, sessionId);
    if (parsed === null) return { kind: "failed" };
    if (parsed.snapshot === null) {
      return { kind: "ineligible" };
    }
    return { kind: "ready", snapshot: parsed.snapshot };
  } catch {
    return { kind: "failed" };
  }
}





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







function readSessionReadyHook(props: unknown): SessionReadyHook | null {
  const record = asRecord(props);
  if (record === null) return null;
  const hook = record["useSession"];
  return typeof hook === "function" ? (hook as SessionReadyHook) : null;
}


function sessionIsOpen(session: unknown): boolean {
  const record = asRecord(session);
  return record !== null && record["openState"] === "open";
}






function measureMenuPosition(
  button: HTMLButtonElement | null,
  columnCount: number,
): MenuPosition | null {
  if (button === null || typeof window === "undefined") return null;
  const rect = button.getBoundingClientRect();
  const viewportWidth = window.innerWidth;
  const viewportHeight = window.innerHeight;
  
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







export const MODEL_MENU_CSS = `
.${MODEL_MENU_CLASS}{display:inline-flex;align-items:center;flex:none;order:0;height:20px;margin-left:2px;line-height:0}
.${MODEL_MENU_CLASS}__button{display:inline-flex;align-items:center;justify-content:center;width:20px;height:20px;padding:0;margin:0;border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-label-tertiary,currentColor);cursor:pointer;line-height:0;transition:background-color .12s ease,color .12s ease}
.${MODEL_MENU_CLASS}__button:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-secondary)}
.${MODEL_MENU_CLASS}__button[aria-expanded="true"]{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-secondary)}
.${MODEL_MENU_CLASS}__button:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:1px}
.${MODEL_MENU_CLASS}__surface{position:fixed;inset:auto;margin:0;padding:10px;box-sizing:border-box;border:1px solid var(--dsw-alias-border-l2);border-radius:12px;background:var(--dsw-alias-bg-layer-3);color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;line-height:1.35;max-width:none;overflow:auto;overscroll-behavior:contain}
.${MODEL_MENU_CLASS}__surface::backdrop{background:transparent}
.${MODEL_MENU_CLASS}__title{padding:0 2px 6px;font-size:11px;font-weight:600;letter-spacing:.02em;color:var(--dsw-alias-label-tertiary)}
.${MODEL_MENU_CLASS}__mode{display:flex;align-items:center;flex-wrap:wrap;gap:6px;padding:4px 2px 8px;border-bottom:1px solid var(--dsw-alias-border-l3);margin-bottom:8px}
.${MODEL_MENU_CLASS}__mode-label{flex:none;font-size:10px;font-weight:600;letter-spacing:.02em;color:var(--dsw-alias-label-tertiary)}
.${MODEL_MENU_CLASS}__mode-value{flex:none;font-size:12px;font-weight:600;color:var(--dsw-alias-label-primary)}
.${MODEL_MENU_CLASS}__actions{display:flex;align-items:center;gap:4px;margin-left:auto}
.${MODEL_MENU_CLASS}__start{padding:3px 7px;border:1px solid var(--dsw-alias-border-l2);border-radius:7px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:11px;cursor:pointer}
.${MODEL_MENU_CLASS}__start:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}
.${MODEL_MENU_CLASS}__start:disabled{opacity:.5;cursor:default}
.${MODEL_MENU_CLASS}__start[aria-pressed="true"]{border-color:var(--dsw-alias-state-business-primary);color:var(--dsw-alias-state-business-primary)}
.${MODEL_MENU_CLASS}__mode-hint{flex-basis:100%;font-size:10px;color:var(--dsw-alias-label-tertiary)}
.${MODEL_MENU_CLASS}__columns{display:flex;align-items:flex-start;gap:10px}
.${MODEL_MENU_CLASS}__column{display:flex;flex:1 1 0;flex-direction:column;gap:4px;min-width:0;padding:6px;border:1px solid var(--dsw-alias-border-l3);border-radius:10px;background:var(--dsw-alias-bg-layer-2)}
.${MODEL_MENU_CLASS}__head{display:flex;align-items:center;gap:6px;padding:2px 4px;font-size:11px;font-weight:600;color:var(--dsw-alias-label-secondary)}
.${MODEL_MENU_CLASS}__head-icon{display:inline-flex;flex:none;color:var(--dsw-alias-label-tertiary)}
.${MODEL_MENU_CLASS}__list{display:flex;flex-direction:column;gap:2px;max-height:300px;overflow-y:auto;overscroll-behavior:contain}
.${MODEL_MENU_CLASS}__option{display:flex;align-items:center;gap:6px;width:100%;min-width:0;padding:5px 6px;border:0;border-radius:8px;background:transparent;color:inherit;font:inherit;font-size:12px;text-align:left}
.${MODEL_MENU_CLASS}__option-main{display:flex;align-items:center;gap:6px;flex:1 1 auto;min-width:0;padding:0;border:0;border-radius:0;background:transparent;color:inherit;font:inherit;font-size:12px;text-align:left;cursor:pointer}
.${MODEL_MENU_CLASS}__option:hover{background:var(--dsw-alias-interactive-bg-hover)}
.${MODEL_MENU_CLASS}__option--current{box-shadow:inset 2px 0 0 var(--dsw-alias-state-business-primary)}
.${MODEL_MENU_CLASS}__option--ticked{background:var(--dsw-alias-interactive-bg-hover)}
.${MODEL_MENU_CLASS}__option--disabled{opacity:.55}
.${MODEL_MENU_CLASS}__option-main:disabled{cursor:default}
.${MODEL_MENU_CLASS}__option-main:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:-2px}
.${MODEL_MENU_CLASS}__check{flex:none;width:14px;font-size:11px;line-height:1;color:var(--dsw-alias-state-business-primary)}
.${MODEL_MENU_CLASS}__texts{display:flex;flex-direction:column;gap:1px;min-width:0}
.${MODEL_MENU_CLASS}__provider{overflow:hidden;font-size:10px;color:var(--dsw-alias-label-tertiary);text-overflow:ellipsis;white-space:nowrap}
.${MODEL_MENU_CLASS}__model{overflow:hidden;font-size:12px;color:var(--dsw-alias-label-primary);text-overflow:ellipsis;white-space:nowrap}
.${MODEL_MENU_CLASS}__pending{margin-left:auto;color:var(--dsw-alias-label-tertiary)}
.${MODEL_MENU_CLASS}__level{flex:none;min-width:68px;max-width:108px;padding:1px 3px;border:1px solid var(--dsw-alias-border-l2);border-radius:6px;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:10px;cursor:pointer}
.${MODEL_MENU_CLASS}__level:hover:enabled{border-color:var(--dsw-alias-state-business-primary)}
.${MODEL_MENU_CLASS}__level:disabled{cursor:default;opacity:.55}
.${MODEL_MENU_CLASS}__level:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:1px}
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
  const selected = column.selected;
  const effective = selected ?? column.default;
  const effectiveKey = effective === null ? null : routeKey(effective);
  const selectedKey = selected === null ? null : routeKey(selected);
  const defaultActive = selected === null;
  
  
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
            const storedLevel = chosen ? selected?.reasoningEffort : undefined;
            const levelValue =
              storedLevel !== undefined &&
              option.reasoningEfforts?.some((level) => level.id === storedLevel)
                ? storedLevel
                : "";
            const defaultLevel = option.reasoningEfforts?.find(
              (level) => level.id === option.defaultReasoningEffort,
            );
            const defaultLabel =
              defaultLevel === undefined
                ? t("model.menu.reasoning.default")
                : t("model.menu.reasoning.defaultNamed").replace(
                    "{level}",
                    reasoningLevelName(defaultLevel, t),
                  );
            return (
              <div
                key={key}
                className={[
                  `${MODEL_MENU_CLASS}__option`,
                  current ? `${MODEL_MENU_CLASS}__option--current` : "",
                  chosen ? `${MODEL_MENU_CLASS}__option--ticked` : "",
                  !props.enabled || busy
                    ? `${MODEL_MENU_CLASS}__option--disabled`
                    : "",
                ]
                  .filter((piece) => piece !== "")
                  .join(" ")}
                title={option.provider + "/" + option.model}
              >
                <button
                  type="button"
                  className={`${MODEL_MENU_CLASS}__option-main`}
                  aria-pressed={chosen}
                  aria-current={current ? "true" : undefined}
                  disabled={!props.enabled || busy}
                  onClick={() =>
                    props.onPick(kind, {
                      provider: option.provider,
                      model: option.model,
                      ...(chosen && levelValue !== ""
                        ? { reasoningEffort: levelValue }
                        : {}),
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
                </button>
                {option.reasoningEfforts === undefined ||
                option.reasoningEfforts.length === 0 ? null : (
                  <select
                    className={`${MODEL_MENU_CLASS}__level`}
                    value={levelValue}
                    disabled={!props.enabled || busy}
                    aria-label={t("model.menu.reasoning.ariaLabel").replace(
                      "{model}",
                      option.provider + "/" + (option.label ?? option.model),
                    )}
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

const MODE_LABEL_KEY: Record<SessionMode, string> = {
  inactive: "model.menu.mode.inactive",
  dispatcher: "model.menu.mode.dispatcher",
  "team-leader": "model.menu.mode.team-leader",
};

interface SessionModeRowProps {
  readonly mode: SessionMode;
  readonly canStart: boolean;
  readonly enabled: boolean;
  readonly t: (key: string) => string;
  readonly onStart: (mode: SessionStartMode) => void;
}

function SessionModeRow(props: SessionModeRowProps): JSX.Element {
  const disabled = !props.canStart || !props.enabled;
  return (
    <div className={`${MODEL_MENU_CLASS}__mode`}>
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
          
          
          dialog.setAttribute("open", "");
        }
      }
      
      
      const first = dialog.querySelector<HTMLElement>(
        "button:not(:disabled), [tabindex]:not([tabindex='-1'])",
      );
      if (modal && first !== null) {
        first.focus();
      } else if (!modal) {
        dialog.focus();
      }
      
      
      const onCancel = (event: Event): void => {
        event.preventDefault();
        setOpen(false);
        buttonRef.current?.focus();
      };
      
      
      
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

    
    
    const setRouteReasoning = (
      kind: ModelColumnKind,
      route: ModelRoute,
      level: string,
    ): void => {
      if (pending !== null || !controlsEnabled) return;
      const column = snapshot.columns[kind];
      if (column === undefined) return;
      const trimmed = level.trim();
      if (trimmed === "") {
        if (
          column.selected === null ||
          routeKey(column.selected) !== routeKey(route)
        ) {
          return;
        }
        pick(kind, { provider: route.provider, model: route.model });
        return;
      }
      pick(kind, {
        provider: route.provider,
        model: route.model,
        reasoningEffort: trimmed,
      });
    };

    const start = (mode: SessionStartMode): void => {
      if (pending !== null || !snapshot.canStart) return;
      refreshRef.current?.abort();
      const controller = new AbortController();
      postRef.current?.abort();
      postRef.current = controller;
      setPending(pendingKey("dispatcher", null));
      setNotice(null);
      void postMenuChoice(sessionId, { mode }, controller.signal)
        .then((outcome) => {
          if (controller.signal.aborted) return;
          if (outcome.kind === "ready") {
            setSnapshot(outcome.snapshot);
            setNotice("started");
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
              mode={snapshot.mode}
              canStart={snapshot.canStart}
              enabled={pending === null}
              t={t}
              onStart={start}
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
                  onSetReasoning={setRouteReasoning}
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
              {notice === "started" ? (
                <span className={`${MODEL_MENU_CLASS}__saved`}>
                  {t("model.menu.started")}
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
