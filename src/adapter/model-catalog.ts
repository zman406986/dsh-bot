















import type { ModelRoute } from "../core/types.js";
import type { ModelCatalogLike } from "./model-option.js";





export interface ModelCatalogRoute extends ModelRoute {
  
  readonly providerName?: string;
  
  readonly modelName?: string;
}












export type ModelCatalogListing =
  | {
      readonly kind: "listed";
      readonly routes: readonly ModelCatalogRoute[];
      
      readonly unreadableProviders: readonly string[];
    }
  | { readonly kind: "unavailable" };


interface CatalogEntry {
  readonly id: string;
  readonly name?: unknown;
}


function isCatalogEntry(value: unknown): value is CatalogEntry {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { id?: unknown }).id === "string"
  );
}


function displayName(entry: CatalogEntry): string | undefined {
  const name = entry.name;
  return typeof name === "string" && name.trim() !== "" ? name : undefined;
}






function readProviders(
  catalog: ModelCatalogLike,
): readonly CatalogEntry[] | undefined {
  let providers: unknown;
  try {
    providers = catalog.listProviders();
  } catch {
    return undefined;
  }
  if (!Array.isArray(providers)) return undefined;
  for (const provider of providers as readonly unknown[]) {
    if (!isCatalogEntry(provider)) return undefined;
  }
  return providers as readonly CatalogEntry[];
}





function readModels(models: unknown): readonly CatalogEntry[] | undefined {
  if (!Array.isArray(models)) return undefined;
  for (const model of models as readonly unknown[]) {
    if (!isCatalogEntry(model)) return undefined;
  }
  return models as readonly CatalogEntry[];
}


function compareIds(left: string, right: string): number {
  if (left === right) return 0;
  return left < right ? -1 : 1;
}


function compareRoutes(
  left: ModelCatalogRoute,
  right: ModelCatalogRoute,
): number {
  return (
    compareIds(left.provider, right.provider) ||
    compareIds(left.model, right.model)
  );
}










export async function deriveModelCatalog(
  catalog: ModelCatalogLike,
): Promise<ModelCatalogListing> {
  const providers = readProviders(catalog);
  if (providers === undefined) return { kind: "unavailable" };

  
  const providersById = new Map<string, CatalogEntry>();
  for (const provider of providers) {
    const existing = providersById.get(provider.id);
    if (existing === undefined) {
      providersById.set(provider.id, provider);
    } else if (
      displayName(existing) === undefined &&
      displayName(provider) !== undefined
    ) {
      providersById.set(provider.id, provider);
    }
  }

  const routes = new Map<string, ModelCatalogRoute>();
  const unreadableProviders: string[] = [];

  for (const provider of providersById.values()) {
    let models: readonly CatalogEntry[] | undefined;
    try {
      models = readModels(await catalog.listModels(provider.id));
    } catch {
      models = undefined;
    }
    if (models === undefined) {
      unreadableProviders.push(provider.id);
      continue;
    }

    const providerName = displayName(provider);
    for (const model of models) {
      
      const key = JSON.stringify([provider.id, model.id]);
      const modelName = displayName(model);
      const existing = routes.get(key);
      if (existing === undefined) {
        routes.set(key, {
          provider: provider.id,
          model: model.id,
          ...(providerName === undefined ? {} : { providerName }),
          ...(modelName === undefined ? {} : { modelName }),
        });
      } else if (existing.modelName === undefined && modelName !== undefined) {
        routes.set(key, { ...existing, modelName });
      }
    }
  }

  return {
    kind: "listed",
    routes: [...routes.values()].sort(compareRoutes),
    unreadableProviders: unreadableProviders.sort(compareIds),
  };
}
