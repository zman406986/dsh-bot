/**
 * Mirror the plugin's allowed model routes into DSH's stock
 * `subagent-model-selection-settings` row, so a NEW chat's stock `subagent`
 * verb agrees with the dsh-bot settings card.
 *
 * Why this exists: stock snapshots that row once, when a top-level chat is
 * created, into a write-once session event, and never refreshes it. dsh-bot
 * enforces its own settings on its own spawn paths at spawn time regardless,
 * but a stock verb in a brand-new chat still reads the row — so the row is
 * kept equal to the settings list.
 *
 * The contract, in one place:
 *
 * - An EMPTY allowed list leaves the stock row untouched: the gate is off and
 *   whatever wrote the row before (the `model_choice` command, the user) owns
 *   it, exactly as before.
 * - A NON-EMPTY list is written as `enabled: true` plus exactly the allowed
 *   routes — but only when the row does not already carry that same set, so
 *   the write is idempotent and never fights a concurrent writer.
 * - A failed write is reported (one warning) and retried on the next sync:
 *   nothing is cached as done that did not land.
 * - Calls are serialized: a sync that starts while another runs waits for it,
 *   then compares the row again before writing.
 *
 * Pure logic over three injected seams (row read, row write, warning); no dsh
 * imports, so tests drive it offline.
 */

import type { ModelRoute } from "../core/types.js";
import { modelRouteGateActive, type ModelRouteGateSettings } from "../core/model-route-gate.js";
import { formatRoute } from "../core/model-choice-routes.js";

/** The seams the adapter implements. */
export interface ModelRouteStockRowSyncDeps {
  /**
   * The routes the stock row carries right now; `undefined` when the row is
   * absent or unreadable (then a non-empty list is always written).
   */
  readRow(): readonly ModelRoute[] | undefined;
  /** Write the stock row as enabled with exactly these routes. */
  writeRow(routes: readonly ModelRoute[]): Promise<void>;
  /** Report a failed write; the message is already complete. */
  logWarning(message: string): void;
}

export interface ModelRouteStockRowSync {
  /**
   * Bring the stock row in line with the settings. Resolves `true` when a
   * write landed, `false` when nothing was written (gate off, already in
   * sync, or the write failed — the last is also logged).
   */
  sync(settings: ModelRouteGateSettings): Promise<boolean>;
}

/** Case-insensitive route set identity. */
function sameRouteSet(left: readonly ModelRoute[], right: readonly ModelRoute[]): boolean {
  if (left.length !== right.length) return false;
  const keys = new Set(left.map((route) => formatRoute(route).toLowerCase()));
  return right.every((route) => keys.has(formatRoute(route).toLowerCase()));
}

/** Build the sync over the three seams. */
export function createModelRouteStockRowSync(deps: ModelRouteStockRowSyncDeps): ModelRouteStockRowSync {
  /** Serialized tail: every sync runs after the one before it settled. */
  let tail: Promise<unknown> = Promise.resolve();

  const runOnce = async (settings: ModelRouteGateSettings): Promise<boolean> => {
    if (!modelRouteGateActive(settings)) return false;
    const wanted = settings.allowedRoutes;
    const current = deps.readRow();
    if (current !== undefined && sameRouteSet(current, wanted)) return false;
    try {
      await deps.writeRow(wanted);
      return true;
    } catch (error) {
      deps.logWarning(
        "dsh-bot could not mirror the allowed model routes into the stock subagent model-selection settings: " +
          (error instanceof Error ? error.message : String(error)) +
          ". New chats' stock subagent verb may still use the previous list; dsh-bot's own spawns are unaffected.",
      );
      return false;
    }
  };

  return {
    sync(settings) {
      const result = tail.then(() => runOnce(settings));
      // The tail never rejects: a failed sync is reported through the warning
      // seam and resolved as false, so the next call still runs.
      tail = result.catch(() => undefined);
      return result;
    },
  };
}
