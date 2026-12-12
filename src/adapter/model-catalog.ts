/**
 * Derive the full provider/model route list from the active model catalog.
 *
 * This is the pure half of catalog listing: it reads only through the
 * structural `ModelCatalogLike` view already used by the spawn-model resolver.
 * The caller supplies the live catalog (the adapter reads that from
 * `ctx.llm`); tests supply a plain fake. No cordis context and no dsh package
 * import lives here.
 *
 * Provider/model ids and display names come from `listProviders()` and
 * `listModels()`. Reasoning levels live only on the per-route
 * `resolveModelInfo()` result, so when the active catalog offers that method
 * this helper asks it once per route and copies the model's OWN level ids
 * (plus its declared default). It never invents a level: a route whose info
 * cannot be read simply carries none.
 */

import type { ModelRoute } from "../core/types.js";
import type {
  ModelCatalogLike,
  ModelCatalogReasoningLevel,
} from "./model-option.js";

/**
 * One route from the active catalog. Extends the existing `ModelRoute` so a
 * caller can pass an entry wherever a plain provider/model route is accepted.
 */
export interface ModelCatalogRoute extends ModelRoute {
  /** Provider display name, when the catalog advertises a non-empty one. */
  readonly providerName?: string;
  /** Model display name, when the catalog advertises a non-empty one. */
  readonly modelName?: string;
  /** The levels THIS model declares, in the catalog's order. */
  readonly reasoningEfforts?: readonly ModelCatalogReasoningLevel[];
  /** The model's own default level id, when it declares one. */
  readonly defaultReasoningEffort?: string;
}

/**
 * Result of reading the whole catalog.
 *
 * - `listed` means the provider list was readable. An empty catalog is
 *   `listed` with no routes, which is distinct from a catalog that could not
 *   be read at all. Providers whose model lists threw or were malformed are
 *   reported in `unreadableProviders`; the routes from every readable
 *   provider are still returned.
 * - `unavailable` means the provider list itself threw or violated its
 *   declared shape, so no complete route list can be derived.
 */
export type ModelCatalogListing =
  | {
      readonly kind: "listed";
      readonly routes: readonly ModelCatalogRoute[];
      /** Sorted provider ids whose model list could not be read. */
      readonly unreadableProviders: readonly string[];
    }
  | { readonly kind: "unavailable" };

/** One provider or provider-owned model entry from the structural catalog. */
interface CatalogEntry {
  readonly id: string;
  readonly name?: unknown;
}

/** One tuple from the catalog: a plain object with a string id. */
function isCatalogEntry(value: unknown): value is CatalogEntry {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { id?: unknown }).id === "string"
  );
}

/** Non-empty string names are display metadata; everything else is absent. */
function displayName(entry: CatalogEntry): string | undefined {
  const name = entry.name;
  return typeof name === "string" && name.trim() !== "" ? name : undefined;
}

/**
 * Guard the declared provider-list shape. Undefined means the catalog itself
 * is unusable; the caller reports `unavailable` rather than pretending the
 * active profile has zero providers.
 */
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

/**
 * Guard one provider's model list. Undefined means this provider's catalog is
 * unusable, but the other providers can still contribute routes.
 */
function readModels(models: unknown): readonly CatalogEntry[] | undefined {
  if (!Array.isArray(models)) return undefined;
  for (const model of models as readonly unknown[]) {
    if (!isCatalogEntry(model)) return undefined;
  }
  return models as readonly CatalogEntry[];
}

/** Locale-independent, deterministic id order (UTF-16 code units). */
function compareIds(left: string, right: string): number {
  if (left === right) return 0;
  return left < right ? -1 : 1;
}

/** Routes sort by provider id, then model id. */
function compareRoutes(
  left: ModelCatalogRoute,
  right: ModelCatalogRoute,
): number {
  return (
    compareIds(left.provider, right.provider) ||
    compareIds(left.model, right.model)
  );
}

/**
 * Read every provider and model from `catalog`, deduplicate exact routes, and
 * return them in a stable provider-then-model order.
 *
 * A provider with zero models contributes no routes and is not a failure.
 * Duplicate provider or model entries are folded into one route; the first
 * non-empty display name wins. A provider whose model list throws or is
 * malformed contributes no routes and is listed in `unreadableProviders`.
 */
export async function deriveModelCatalog(
  catalog: ModelCatalogLike,
): Promise<ModelCatalogListing> {
  const providers = readProviders(catalog);
  if (providers === undefined) return { kind: "unavailable" };

  // Fold duplicate provider entries before I/O so one provider is read once.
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
      // JSON key keeps provider ids and slash-bearing model ids unambiguous.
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

  const resolveInfo = catalog.resolveModelInfo;
  if (typeof resolveInfo === "function") {
    await Promise.all(
      [...routes.entries()].map(async ([key, route]) => {
        let reasoning: unknown;
        try {
          const info = await resolveInfo.call(catalog, route.provider, route.model);
          reasoning = info?.reasoning;
        } catch {
          reasoning = undefined;
        }
        const levels = normalizeReasoningLevels(reasoning);
        if (levels === undefined) return;
        const current = routes.get(key);
        if (current === undefined) return;
        routes.set(key, {
          ...current,
          reasoningEfforts: levels.efforts,
          ...(levels.defaultEffort === undefined
            ? {}
            : { defaultReasoningEffort: levels.defaultEffort }),
        });
      }),
    );
  }

  return {
    kind: "listed",
    routes: [...routes.values()].sort(compareRoutes),
    unreadableProviders: unreadableProviders.sort(compareIds),
  };
}

/** Copy only well-formed levels; never synthesize an id. */
function normalizeReasoningLevels(
  raw: unknown,
): { efforts: readonly ModelCatalogReasoningLevel[]; defaultEffort?: string } | undefined {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return undefined;
  }
  const record = raw as Record<string, unknown>;
  const source = record["efforts"];
  if (!Array.isArray(source)) return undefined;
  const efforts: ModelCatalogReasoningLevel[] = [];
  const seen = new Set<string>();
  for (const candidate of source as readonly unknown[]) {
    if (typeof candidate !== "object" || candidate === null) continue;
    const entry = candidate as Record<string, unknown>;
    const id = typeof entry["id"] === "string" ? entry["id"].trim() : "";
    if (id === "" || seen.has(id)) continue;
    seen.add(id);
    const name = typeof entry["name"] === "string" && entry["name"].trim() !== ""
      ? entry["name"].trim()
      : undefined;
    const description =
      typeof entry["description"] === "string" && entry["description"].trim() !== ""
        ? entry["description"].trim()
        : undefined;
    efforts.push({
      id,
      ...(name === undefined ? {} : { name }),
      ...(description === undefined ? {} : { description }),
    });
  }
  if (efforts.length === 0) return undefined;
  const rawDefault = record["defaultEffort"];
  const defaultEffort =
    typeof rawDefault === "string" && seen.has(rawDefault.trim())
      ? rawDefault.trim()
      : undefined;
  return {
    efforts: Object.freeze(efforts),
    ...(defaultEffort === undefined ? {} : { defaultEffort }),
  };
}
