






































import type {
  ModelOptionPurpose,
  ModelOptionResolution,
  ModelResolutionFailure,
  ModelRoute,
} from "../core/types.js";
import { sanitizeModelOptionValue } from "../core/model-option-value.js";

export { MODEL_OPTION_VALUE_MAX_CHARS } from "../core/model-option-value.js";


export interface ModelCatalogLike {
  listProviders(): readonly { id: string; name?: string }[];
  listModels(provider: string): Promise<readonly { id: string; name?: string }[]>;
  resolveModelInfo?(
    provider: string,
    model: string,
  ): Promise<ModelCatalogResolvedInfo | undefined>;
}

export interface ModelCatalogReasoningLevel {
  readonly id: string;
  readonly name?: string;
  readonly description?: string;
}

export interface ModelCatalogReasoningInfo {
  readonly efforts: readonly ModelCatalogReasoningLevel[];
  readonly defaultEffort?: string;
}

export interface ModelCatalogResolvedInfo {
  readonly reasoning?: ModelCatalogReasoningInfo;
}


interface CatalogEntry {
  readonly id: string;
  readonly name?: string;
}


const REASON_TEXT: Readonly<Record<ModelResolutionFailure, string>> = {
  "unknown-model": "unknown model",
  "ambiguous-model": "ambiguous model",
  "catalog-unavailable": "the model catalog is unavailable",
  "catalog-error": "the model catalog could not be read",
};






export interface ModelOptionWarningInput {
  readonly raw: string;
  readonly purpose: ModelOptionPurpose;
  readonly sessionId: string;
  readonly reason: ModelResolutionFailure;
  
  readonly detail?: string;
  readonly fallbackDescription: string;
}






export function formatModelOptionWarning(
  input: ModelOptionWarningInput,
): string {
  const option =
    input.purpose === "worker-default" ? "worker_model option" : "model option";
  const reason =
    input.detail === undefined
      ? REASON_TEXT[input.reason]
      : `${REASON_TEXT[input.reason]}: ${input.detail}`;
  return (
    `${option} "${sanitizeModelOptionValue(input.raw)}" from session ${input.sessionId} ` +
    `was ignored (${reason}); ` +
    `using ${input.fallbackDescription}.`
  );
}


export interface ResolveModelOptionInput {
  readonly raw: string;
  readonly purpose: ModelOptionPurpose;
  readonly sessionId: string;
  readonly preferredProvider?: string;
  readonly catalog?: ModelCatalogLike;
  readonly fallbackDescription: string;
  readonly warn: (message: string) => void;
}


function findModel(
  models: readonly CatalogEntry[],
  requested: string,
): CatalogEntry | undefined {
  const exact = models.find((model) => model.id === requested);
  if (exact !== undefined) return exact;
  const lowered = requested.toLowerCase();
  return models.find((model) => model.id.toLowerCase() === lowered);
}


function isCatalogEntry(value: unknown): value is CatalogEntry {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { id?: unknown }).id === "string"
  );
}






function readProviders(catalog: ModelCatalogLike): readonly CatalogEntry[] {
  const providers: unknown = catalog.listProviders();
  if (!Array.isArray(providers)) {
    throw new TypeError("the model catalog returned a non-array provider list");
  }
  for (const provider of providers as readonly unknown[]) {
    if (!isCatalogEntry(provider)) {
      throw new TypeError("the model catalog returned a malformed provider");
    }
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


type RejectModelOption = (
  reason: ModelResolutionFailure,
  detail?: string,
) => ModelOptionResolution;







async function resolveExplicitRoute(
  catalog: ModelCatalogLike,
  providers: readonly CatalogEntry[],
  value: string,
  reject: RejectModelOption,
): Promise<ModelOptionResolution | undefined> {
  const loweredValue = value.toLowerCase();
  const longestFirst = [...providers].sort(
    (left, right) => right.id.length - left.id.length,
  );

  for (const provider of longestFirst) {
    const prefix = provider.id.toLowerCase() + "/";
    if (!loweredValue.startsWith(prefix)) continue;

    const remainder = value.slice(provider.id.length + 1);
    if (remainder === "") continue;

    let models: readonly CatalogEntry[] | undefined;
    try {
      models = readModels(await catalog.listModels(provider.id));
    } catch {
      models = undefined;
    }
    if (models === undefined) {
      
      
      return reject("catalog-error");
    }

    const model = findModel(models, remainder);
    if (model !== undefined) {
      return {
        kind: "resolved",
        route: { provider: provider.id, model: model.id },
      };
    }
  }

  return undefined;
}








async function resolveBareId(
  input: ResolveModelOptionInput,
  catalog: ModelCatalogLike,
  providers: readonly CatalogEntry[],
  value: string,
  reject: RejectModelOption,
): Promise<ModelOptionResolution> {
  const matches: ModelRoute[] = [];
  const seen = new Set<string>();
  let failedProviders = 0;
  let malformedProviders = 0;

  for (const provider of providers) {
    let models: readonly CatalogEntry[] | undefined;
    try {
      models = readModels(await catalog.listModels(provider.id));
    } catch {
      failedProviders += 1;
      continue;
    }
    if (models === undefined) {
      malformedProviders += 1;
      continue;
    }

    const model = findModel(models, value);
    if (model === undefined) continue;

    const key = provider.id + "/" + model.id;
    if (seen.has(key)) continue;
    seen.add(key);
    matches.push({ provider: provider.id, model: model.id });
  }

  const only = matches.length === 1 ? matches[0] : undefined;
  if (only !== undefined) return { kind: "resolved", route: only };

  if (matches.length > 1) {
    const preferredProvider = input.preferredProvider;
    if (preferredProvider !== undefined) {
      const loweredPreferred = preferredProvider.toLowerCase();
      const preferred = matches.filter(
        (match) => match.provider.toLowerCase() === loweredPreferred,
      );
      const preferredOnly = preferred.length === 1 ? preferred[0] : undefined;
      if (preferredOnly !== undefined) {
        return { kind: "resolved", route: preferredOnly };
      }
    }
    return reject("ambiguous-model");
  }

  if (providers.length > 0 && failedProviders === providers.length) {
    return reject("catalog-unavailable");
  }
  const unreadable = failedProviders + malformedProviders;
  if (unreadable > 0) {
    
    
    
    return reject(
      "catalog-error",
      `${unreadable} of ${providers.length} providers failed`,
    );
  }
  return reject("unknown-model");
}






export type StoredModelRouteCatalogAnswer = "resolved" | "absent" | "unknown";














export async function checkModelRouteInCatalog(
  catalog: ModelCatalogLike | undefined,
  route: ModelRoute,
): Promise<StoredModelRouteCatalogAnswer> {
  if (catalog === undefined) return "unknown";
  try {
    const providers = catalog.listProviders();
    const provider =
      providers.find((entry) => entry.id === route.provider) ??
      providers.find(
        (entry) => entry.id.toLowerCase() === route.provider.toLowerCase(),
      );
    if (provider === undefined) return "absent";
    const models = await catalog.listModels(provider.id);
    return findModel(models, route.model) === undefined ? "absent" : "resolved";
  } catch {
    
    
    return "unknown";
  }
}






export async function resolveModelOption(
  input: ResolveModelOptionInput,
): Promise<ModelOptionResolution> {
  const value = input.raw.trim();
  if (value === "") return { kind: "absent" };

  const reject: RejectModelOption = (reason, detail) => {
    input.warn(
      formatModelOptionWarning({
        raw: input.raw,
        purpose: input.purpose,
        sessionId: input.sessionId,
        reason,
        fallbackDescription: input.fallbackDescription,
        ...(detail === undefined ? {} : { detail }),
      }),
    );
    return {
      kind: "fallback",
      requested: value,
      reason,
      ...(detail === undefined ? {} : { detail }),
    };
  };

  const catalog = input.catalog;
  if (catalog === undefined) return reject("catalog-unavailable");

  let providers: readonly CatalogEntry[];
  try {
    providers = readProviders(catalog);
  } catch {
    return reject("catalog-error");
  }

  try {
    const explicit = await resolveExplicitRoute(catalog, providers, value, reject);
    if (explicit !== undefined) return explicit;
    return await resolveBareId(input, catalog, providers, value, reject);
  } catch {
    
    
    
    
    return reject(
      "catalog-error",
      "the model catalog returned an unexpected shape",
    );
  }
}
