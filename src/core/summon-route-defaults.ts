/**
 * Allowed-route defaults from the plugin settings card (ADR-0038, step 4).
 *
 * The human can pick a default ALLOWED SET per summon class on the plugin's
 * settings page; it is saved across sessions and seeds every chat that has no
 * per-session choice. A per-session set written from the Models dock still
 * wins for that session.
 *
 * Resolution order, per class:
 *   1. a NON-EMPTY per-session set from `session_model_defaults.allowed`
 *      (source `session`),
 *   2. a non-empty settings default from the two Config fields
 *      (source `settings`),
 *   3. nothing — inherited only (source `inherited`).
 *
 * Empty is NOT an explicit override, by design: the dock's own "Inherited
 * only" row stores an empty set, and an empty set has always meant "this
 * session has no opinion, the live policy decides". The settings default is
 * the session's default opinion, so an unticked dock row falls back to it.
 * Hiding the settings default per chat would need a second marker in the row;
 * none is written, so the empty answer is unambiguous.
 */
import type { ModelRoute } from "./types.js";
import {
  SUMMON_MODEL_CLASSES,
  allowedRoutesFor,
  normalizeAllowedRoutes,
  type SummonModelAllowedRoutes,
  type SummonModelClass,
  type SummonModelDefaults,
} from "./session-model-defaults.js";

/** The per-class settings defaults, in the same shape as a session's sets. */
export type SummonRouteConfigDefaults = SummonModelAllowedRoutes;

/** Where an effective set came from, for the menu's "from settings" hint. */
export type SummonAllowedRoutesSource = "session" | "settings" | "inherited";

/** One class's effective answer plus its provenance. */
export interface EffectiveSummonRoutes {
  readonly routes: readonly ModelRoute[];
  readonly source: SummonAllowedRoutesSource;
}

const EMPTY_EFFECTIVE: EffectiveSummonRoutes = Object.freeze({
  routes: Object.freeze([]) as readonly ModelRoute[],
  source: "inherited" as const,
});

/**
 * The one resolution every reader uses (spawn gate, stock wrapper, reminder,
 * notice baseline, menu). Pure; no store access.
 */
export function effectiveAllowedRoutesFor(
  perSession: SummonModelDefaults | undefined,
  config: SummonRouteConfigDefaults | undefined,
  cls: SummonModelClass,
): EffectiveSummonRoutes {
  const session = allowedRoutesFor(perSession ?? {}, cls);
  if (session.length > 0) return { routes: session, source: "session" };
  const settings = normalizeAllowedRoutes(config ?? {})[cls] ?? [];
  if (settings.length > 0) return { routes: settings, source: "settings" };
  return EMPTY_EFFECTIVE;
}

/** Both classes' effective answers, for readers that render both. */
export function effectiveAllowedRouteSets(
  perSession: SummonModelDefaults | undefined,
  config: SummonRouteConfigDefaults | undefined,
): Readonly<Record<SummonModelClass, EffectiveSummonRoutes>> {
  return Object.freeze({
    dispatcher: effectiveAllowedRoutesFor(perSession, config, "dispatcher"),
    worker: effectiveAllowedRoutesFor(perSession, config, "worker"),
  });
}

/**
 * Reduce the two Config fields (read live from the settings document) to the
 * per-class defaults shape. Unreadable entries are dropped by the same
 * normalizer the per-session row uses.
 */
export function configRouteDefaults(
  teamLeaderRoutes: unknown,
  subagentRoutes: unknown,
): SummonRouteConfigDefaults {
  return normalizeAllowedRoutes({
    dispatcher: teamLeaderRoutes,
    worker: subagentRoutes,
  });
}

/** One route as a stable comparison key (provider + model). */
export function summonRouteKey(route: ModelRoute): string {
  return `${route.provider}\u0000${route.model}`;
}

export interface FilteredConfigRoutes {
  readonly defaults: SummonRouteConfigDefaults;
  /** Routes dropped because the live catalog no longer offers them. */
  readonly skipped: readonly { readonly class: SummonModelClass; readonly route: ModelRoute }[];
}

/**
 * Drop configured routes the live catalog no longer offers. `offered` returns
 * `undefined` when the catalog itself could not be read: then nothing is
 * dropped (an unreadable catalog must not erase the human's defaults).
 */
export function filterConfigAllowedRoutes(
  raw: SummonRouteConfigDefaults,
  offered: (route: ModelRoute) => boolean | undefined,
): FilteredConfigRoutes {
  const defaults: { dispatcher?: readonly ModelRoute[]; worker?: readonly ModelRoute[] } = {};
  const skipped: { class: SummonModelClass; route: ModelRoute }[] = [];
  const normalized = normalizeAllowedRoutes(raw);
  for (const cls of SUMMON_MODEL_CLASSES) {
    const kept: ModelRoute[] = [];
    for (const route of normalized[cls] ?? []) {
      if (offered(route) === false) {
        skipped.push({ class: cls, route });
        continue;
      }
      kept.push(route);
    }
    if (kept.length > 0) defaults[cls] = kept;
  }
  return { defaults: Object.freeze(defaults), skipped };
}