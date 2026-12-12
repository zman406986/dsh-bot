/**
 * The routes a session's model menu currently ALLOWS, mirrored in process
 * memory for the per-turn reminder (ADR-0038, multi-select — step 2).
 *
 * Why a mirror at all: the per-turn reminder is assembled SYNCHRONOUSLY at a
 * turn boundary (`assembleTurnReminder`), while the allowed sets live in the
 * durable `session_model_defaults` row that only reads asynchronously. Rather
 * than block a turn on a store read, the adapter keeps this mirror warm
 * wherever it already reads the row — a menu GET, a menu write, a summon, a
 * child's inherited row — and the reminder renders whatever the mirror knows.
 * A session this process has never read renders nothing: silence is "no
 * claim", never a stale claim.
 *
 * Process memory only, exactly like the shared reminder-delta store: a
 * restart starts empty and rewarms on the first menu read or summon. The
 * durable half lives on the same `session_model_defaults` row this list comes
 * from (step 3's queued notice), and `src/core/summon-notice.ts` warms both
 * mirrors in one call — see `rememberSummonRouteRead`.
 */

import type { ModelRoute } from "./types.js";
import {
  type SummonModelAllowedRoutes,
  normalizeAllowedRoutes,
} from "./session-model-defaults.js";
import {
  effectiveAllowedRouteSets,
  type SummonRouteConfigDefaults,
} from "./summon-route-defaults.js";

/**
 * One session's PER-SESSION allowed sets, both classes optional; empty means
 * "no per-session opinion". Readers that speak to the model use
 * `effectiveAllowedSummonRouteSets`, which falls back to the plugin settings
 * defaults (step 4) before treating the class as inherited.
 */
export type AllowedSummonRouteSets = SummonModelAllowedRoutes;

const mirror = new Map<string, AllowedSummonRouteSets>();

/**
 * Record the sets just read from (or written to) a session's durable row.
 * An empty record deletes the entry, so `allowedSummonRouteSetsFor` and the
 * reminder never render an empty section.
 */
export function rememberAllowedSummonRouteSets(
  sessionId: string,
  allowed: unknown,
): void {
  if (sessionId === "") return;
  const normalized = normalizeAllowedRoutes(allowed);
  if (normalized.dispatcher === undefined && normalized.worker === undefined) {
    mirror.delete(sessionId);
    return;
  }
  mirror.set(sessionId, normalized);
}

/** The sets this process last saw for a session; undefined when it has none. */
export function allowedSummonRouteSetsFor(
  sessionId: string,
): AllowedSummonRouteSets | undefined {
  return mirror.get(sessionId);
}

/**
 * The EFFECTIVE sets for the reminder (step 4): this session's mirrored
 * per-session sets, else the live settings defaults. Config is read
 * synchronously by the caller, so a settings change applies to the next turn
 * without an activation or a store read.
 */
export function effectiveAllowedSummonRouteSets(
  sessionId: string,
  config: SummonRouteConfigDefaults | undefined,
): AllowedSummonRouteSets {
  const allowed = allowedSummonRouteSetsFor(sessionId);
  const effective = effectiveAllowedRouteSets(
    allowed === undefined ? {} : { allowed },
    config,
  );
  return {
    dispatcher: effective.dispatcher.routes,
    worker: effective.worker.routes,
  };
}

/** The allowed routes for one class, or the empty list. */
export function allowedRouteSetsForClass(
  sessionId: string,
  cls: "dispatcher" | "worker",
): readonly ModelRoute[] {
  return mirror.get(sessionId)?.[cls] ?? Object.freeze([]);
}

/** Drop one session's mirror entry (deactivation, or a test cleanup). */
export function forgetAllowedSummonRouteSets(sessionId: string): void {
  mirror.delete(sessionId);
}

/** Drop every entry (tests). */
export function resetAllowedSummonRouteSets(): void {
  mirror.clear();
}
