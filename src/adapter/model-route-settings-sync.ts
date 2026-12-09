



























import type { ModelRoute } from "../core/types.js";
import { modelRouteGateActive, type ModelRouteGateSettings } from "../core/model-route-gate.js";
import { formatRoute } from "../core/model-choice-routes.js";


export interface ModelRouteStockRowSyncDeps {
  



  readRow(): readonly ModelRoute[] | undefined;
  
  writeRow(routes: readonly ModelRoute[]): Promise<void>;
  
  logWarning(message: string): void;
}

export interface ModelRouteStockRowSync {
  




  sync(settings: ModelRouteGateSettings): Promise<boolean>;
}


function sameRouteSet(left: readonly ModelRoute[], right: readonly ModelRoute[]): boolean {
  if (left.length !== right.length) return false;
  const keys = new Set(left.map((route) => formatRoute(route).toLowerCase()));
  return right.every((route) => keys.has(formatRoute(route).toLowerCase()));
}


export function createModelRouteStockRowSync(deps: ModelRouteStockRowSyncDeps): ModelRouteStockRowSync {
  
  let tail: Promise<unknown> = Promise.resolve();

  const runOnce = async (settings: ModelRouteGateSettings): Promise<boolean> => {
    if (!modelRouteGateActive(settings)) return false;
    const wanted = settings.allowedRoutes;
    const current = deps.readRow();
    if (current !== undefined && sameRouteSet(current, wanted)) return false;
    try {
      await deps.writeRow(
        wanted.map((route) => ({ provider: route.provider, model: route.model })),
      );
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
      
      
      tail = result.catch(() => undefined);
      return result;
    },
  };
}
