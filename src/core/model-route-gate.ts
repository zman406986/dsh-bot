/**
 * The plugin's own model-route gate: which provider/model routes a worker or
 * a team leader may run on, chosen in the dsh-bot settings card and enforced
 * on every dsh-bot spawn path at spawn time.
 *
 * The module is pure: it keeps no store, imports no dsh package, and reads no
 * config. The adapter hands it the settings as they are NOW (a live read on
 * every spawn), so a settings change reaches sessions that already exist —
 * the property stock's own policy lacks (it snapshots the row once per chat).
 *
 * The contract, in one place:
 *
 * - An EMPTY allowed list means the gate is OFF: dsh-bot adds no route
 *   restriction of its own. Whatever gated explicit routes before (the
 *   `model_choice` command lock) keeps deciding, unchanged.
 * - A NON-EMPTY allowed list means the gate is ON and is authoritative for
 *   dsh-bot's spawn paths: an explicit route in a call must be on the list or
 *   the spawn is refused with a plain message naming the allowed routes. The
 *   command lock does not additionally refuse a route the settings allow.
 * - Resolution order for a role (worker or leader): the explicit route in the
 *   call (when allowed) -> the role's defaults, highest precedence first (a
 *   default this dispatcher was given when summoned, then the settings
 *   default for the role) -> inherit the dispatcher's own route.
 * - A default that is not on the allowed list is ignored with a one-line
 *   notice and the next default (or inheritance) applies. A default never
 *   refuses a spawn; only an explicit route can.
 * - Route identity is case-insensitive on both provider and model, matching
 *   the other model-choice surfaces.
 */

import { formatRoute } from "./model-choice-routes.js";
import type { ModelRoute } from "./types.js";

/** Which spawn the route is for. A worker runs the task; a leader runs a job. */
export type ModelRouteRole = "worker" | "leader";

/** The settings as the gate reads them, already narrowed to well-formed routes. */
export interface ModelRouteGateSettings {
  /** Settings default for workers; absent when either half is blank. */
  readonly workerDefault?: ModelRoute;
  /** Settings default for a summoned team leader; absent when either half is blank. */
  readonly leaderDefault?: ModelRoute;
  /** The allowed list. Empty means the gate is off. */
  readonly allowedRoutes: readonly ModelRoute[];
}

/** Where a resolved route came from. */
export type ModelRouteSource = "explicit" | "default";

/** What the gate decided for one spawn. */
export type ModelRouteResolution =
  | {
      readonly kind: "route";
      readonly route: ModelRoute;
      readonly source: ModelRouteSource;
      /** One-line notices worth repeating to the caller (a skipped default). */
      readonly notices: readonly string[];
    }
  | {
      /** No route applies: the child inherits the dispatcher's own route. */
      readonly kind: "inherit";
      readonly notices: readonly string[];
    }
  | {
      /** An explicit route the settings do not allow; the spawn must be refused. */
      readonly kind: "rejected";
      readonly message: string;
    };

/** The gate with nothing set: off, no defaults. */
export const NO_MODEL_ROUTE_GATE: ModelRouteGateSettings = Object.freeze({
  allowedRoutes: Object.freeze([]) as readonly ModelRoute[],
});

/** The gate is on exactly when the allowed list is non-empty. */
export function modelRouteGateActive(settings: ModelRouteGateSettings): boolean {
  return settings.allowedRoutes.length > 0;
}

/** Case-insensitive identity of one route, matching the other choice surfaces. */
function routeKey(route: ModelRoute): string {
  return route.provider.toLowerCase() + "\0" + route.model.toLowerCase();
}

/** A well-formed route: non-empty provider and model, edge-trimmed. */
export function usableModelRoute(value: unknown): ModelRoute | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const record = value as Record<string, unknown>;
  const provider = typeof record["provider"] === "string" ? record["provider"].trim() : "";
  const model = typeof record["model"] === "string" ? record["model"].trim() : "";
  return provider !== "" && model !== "" ? { provider, model } : undefined;
}

/** Whether the list carries the route (case-insensitive). */
export function routeAllowed(allowed: readonly ModelRoute[], route: ModelRoute): boolean {
  const key = routeKey(route);
  return allowed.some((candidate) => routeKey(candidate) === key);
}

/** The settings' default for one role, when set. */
export function roleDefault(
  settings: ModelRouteGateSettings,
  role: ModelRouteRole,
): ModelRoute | undefined {
  return role === "leader" ? settings.leaderDefault : settings.workerDefault;
}

/** Render the allowed list for a message: `a/b, c/d`. */
export function formatAllowedRoutes(allowed: readonly ModelRoute[]): string {
  return allowed.map((route) => formatRoute(route)).join(", ");
}

/** The refusal for an explicit value the settings do not allow (any text). */
export function valueNotAllowedMessage(value: string, allowed: readonly ModelRoute[]): string {
  return (
    `model route "${value}" is not in the dsh-bot allowed model routes. ` +
    `Allowed: ${formatAllowedRoutes(allowed)}. ` +
    "Omit provider and model to inherit the dispatcher's route, or add the route under the dsh-bot plugin settings (Allowed model routes)."
  );
}

/** The refusal for an explicit route the settings do not allow. */
export function routeNotAllowedMessage(route: ModelRoute, allowed: readonly ModelRoute[]): string {
  return valueNotAllowedMessage(formatRoute(route), allowed);
}

/** The one-line notice for a default the allowed list forced the gate to skip. */
export function defaultIgnoredNotice(route: ModelRoute, role: ModelRouteRole): string {
  return (
    `dsh-bot: the default ${role} route "${formatRoute(route)}" is not in the allowed model routes, ` +
    "so it was ignored and the next route in order applies (the inherited route if none does)."
  );
}

/**
 * Resolve the route for one spawn.
 *
 * @param settings - The gate settings as they are now.
 * @param role - Worker or leader.
 * @param explicit - The route the call names, when it names a whole one.
 * @param storedDefaults - Defaults bound to THIS dispatcher (for example the
 *   worker default it was given when summoned), highest precedence first;
 *   each is checked before the settings default for the role.
 */
export function resolveModelRoute(
  settings: ModelRouteGateSettings,
  role: ModelRouteRole,
  explicit?: ModelRoute,
  storedDefaults: readonly ModelRoute[] = [],
): ModelRouteResolution {
  const allowed = settings.allowedRoutes;
  const active = modelRouteGateActive(settings);
  if (explicit !== undefined) {
    if (!active || routeAllowed(allowed, explicit)) {
      return { kind: "route", route: explicit, source: "explicit", notices: [] };
    }
    return { kind: "rejected", message: routeNotAllowedMessage(explicit, allowed) };
  }

  const notices: string[] = [];
  const settingsDefault = roleDefault(settings, role);
  const candidates = settingsDefault === undefined
    ? storedDefaults
    : [...storedDefaults, settingsDefault];
  for (const candidate of candidates) {
    const route = usableModelRoute(candidate);
    if (route === undefined) continue;
    if (!active || routeAllowed(allowed, route)) {
      return { kind: "route", route, source: "default", notices };
    }
    notices.push(defaultIgnoredNotice(route, role));
  }
  return { kind: "inherit", notices };
}

/**
 * The raw plugin config values (volatile references, read live) as the gate
 * reads them. Every field is optional so a stub config in tests can omit it.
 */
export interface ModelRouteGateConfigLike {
  readonly workerDefaultProvider?: unknown;
  readonly workerDefaultModel?: unknown;
  readonly leaderDefaultProvider?: unknown;
  readonly leaderDefaultModel?: unknown;
  readonly allowedRoutes?: unknown;
}

/** A non-empty trimmed string, else undefined. */
function nonBlank(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;
}

/** A route from two halves; undefined unless both are non-blank. */
function routeFromHalves(provider: unknown, model: unknown): ModelRoute | undefined {
  const p = nonBlank(provider);
  const m = nonBlank(model);
  return p === undefined || m === undefined ? undefined : { provider: p, model: m };
}

/** Normalize a stored allowed list: well-formed routes only, duplicates dropped. */
export function normalizeAllowedRoutes(value: unknown): ModelRoute[] {
  if (!Array.isArray(value)) return [];
  const routes: ModelRoute[] = [];
  for (const entry of value) {
    const route = usableModelRoute(entry);
    if (route === undefined || routeAllowed(routes, route)) continue;
    routes.push(route);
  }
  return routes;
}

/**
 * Narrow the raw config values to gate settings. Malformed entries are
 * dropped rather than refused: a half-filled default is simply unset, and a
 * malformed allowed entry does not count as an allowed route.
 */
export function readModelRouteGateSettings(raw: ModelRouteGateConfigLike): ModelRouteGateSettings {
  const allowedRoutes = normalizeAllowedRoutes(raw.allowedRoutes);
  if (allowedRoutes.length === 0) return NO_MODEL_ROUTE_GATE;
  // Built by spread so an unset default is ABSENT, not present-as-undefined
  // (the project compiles with exactOptionalPropertyTypes).
  const workerDefault = routeFromHalves(raw.workerDefaultProvider, raw.workerDefaultModel);
  const leaderDefault = routeFromHalves(raw.leaderDefaultProvider, raw.leaderDefaultModel);
  return {
    ...(workerDefault === undefined ? {} : { workerDefault }),
    ...(leaderDefault === undefined ? {} : { leaderDefault }),
    allowedRoutes,
  };
}
