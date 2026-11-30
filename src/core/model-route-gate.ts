





























import { formatRoute } from "./model-choice-routes.js";
import type { ModelRoute } from "./types.js";


export type ModelRouteRole = "worker" | "leader";


export interface ModelRouteGateSettings {
  
  readonly workerDefault?: ModelRoute;
  
  readonly leaderDefault?: ModelRoute;
  
  readonly allowedRoutes: readonly ModelRoute[];
}


export type ModelRouteSource = "explicit" | "default";


export type ModelRouteResolution =
  | {
      readonly kind: "route";
      readonly route: ModelRoute;
      readonly source: ModelRouteSource;
      
      readonly notices: readonly string[];
    }
  | {
      
      readonly kind: "inherit";
      readonly notices: readonly string[];
    }
  | {
      
      readonly kind: "rejected";
      readonly message: string;
    };


export const NO_MODEL_ROUTE_GATE: ModelRouteGateSettings = Object.freeze({
  allowedRoutes: Object.freeze([]) as readonly ModelRoute[],
});


export function modelRouteGateActive(settings: ModelRouteGateSettings): boolean {
  return settings.allowedRoutes.length > 0;
}


function routeKey(route: ModelRoute): string {
  return route.provider.toLowerCase() + "\0" + route.model.toLowerCase();
}


export function usableModelRoute(value: unknown): ModelRoute | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const record = value as Record<string, unknown>;
  const provider = typeof record["provider"] === "string" ? record["provider"].trim() : "";
  const model = typeof record["model"] === "string" ? record["model"].trim() : "";
  return provider !== "" && model !== "" ? { provider, model } : undefined;
}


export function routeAllowed(allowed: readonly ModelRoute[], route: ModelRoute): boolean {
  const key = routeKey(route);
  return allowed.some((candidate) => routeKey(candidate) === key);
}


export function roleDefault(
  settings: ModelRouteGateSettings,
  role: ModelRouteRole,
): ModelRoute | undefined {
  return role === "leader" ? settings.leaderDefault : settings.workerDefault;
}


export function formatAllowedRoutes(allowed: readonly ModelRoute[]): string {
  return allowed.map((route) => formatRoute(route)).join(", ");
}


export function valueNotAllowedMessage(value: string, allowed: readonly ModelRoute[]): string {
  return (
    `model route "${value}" is not in the dsh-bot allowed model routes. ` +
    `Allowed: ${formatAllowedRoutes(allowed)}. ` +
    "Omit provider and model to inherit the dispatcher's route, or add the route under the dsh-bot plugin settings (Allowed model routes)."
  );
}


export function routeNotAllowedMessage(route: ModelRoute, allowed: readonly ModelRoute[]): string {
  return valueNotAllowedMessage(formatRoute(route), allowed);
}


export function defaultIgnoredNotice(route: ModelRoute, role: ModelRouteRole): string {
  return (
    `dsh-bot: the default ${role} route "${formatRoute(route)}" is not in the allowed model routes, ` +
    "so it was ignored and the next route in order applies (the inherited route if none does)."
  );
}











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





export interface ModelRouteGateConfigLike {
  readonly workerDefaultProvider?: unknown;
  readonly workerDefaultModel?: unknown;
  readonly leaderDefaultProvider?: unknown;
  readonly leaderDefaultModel?: unknown;
  readonly allowedRoutes?: unknown;
}


function nonBlank(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;
}


function routeFromHalves(provider: unknown, model: unknown): ModelRoute | undefined {
  const p = nonBlank(provider);
  const m = nonBlank(model);
  return p === undefined || m === undefined ? undefined : { provider: p, model: m };
}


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






export function readModelRouteGateSettings(raw: ModelRouteGateConfigLike): ModelRouteGateSettings {
  const allowedRoutes = normalizeAllowedRoutes(raw.allowedRoutes);
  if (allowedRoutes.length === 0) return NO_MODEL_ROUTE_GATE;
  
  
  const workerDefault = routeFromHalves(raw.workerDefaultProvider, raw.workerDefaultModel);
  const leaderDefault = routeFromHalves(raw.leaderDefaultProvider, raw.leaderDefaultModel);
  return {
    ...(workerDefault === undefined ? {} : { workerDefault }),
    ...(leaderDefault === undefined ? {} : { leaderDefault }),
    allowedRoutes,
  };
}
