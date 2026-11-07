






































import type {
  ModelOptionPurpose,
  ModelOptionResolution,
  ModelResolutionFailure,
  ModelRoute,
} from "../core/types.js";


export interface ModelCatalogLike {
  listProviders(): readonly { id: string; name?: string }[];
  listModels(provider: string): Promise<readonly { id: string; name?: string }[]>;
}


interface CatalogEntry {
  readonly id: string;
  readonly name?: string;
}


export const MODEL_OPTION_VALUE_MAX_CHARS = 120;


const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g;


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
  readonly fallbackDescription: string;
}


function sanitizeValue(raw: string): string {
  const replaced = raw.replace(CONTROL_CHARS, " ");
  return Array.from(replaced).slice(0, MODEL_OPTION_VALUE_MAX_CHARS).join("");
}






export function formatModelOptionWarning(
  input: ModelOptionWarningInput,
): string {
  const option =
    input.purpose === "worker-default" ? "worker_model option" : "model option";
  return (
    `${option} "${sanitizeValue(input.raw)}" from session ${input.sessionId} ` +
    `was ignored (${REASON_TEXT[input.reason]}); ` +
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







async function resolveExplicitRoute(
  catalog: ModelCatalogLike,
  providers: readonly CatalogEntry[],
  value: string,
  reject: (reason: ModelResolutionFailure) => ModelOptionResolution,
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

    let models: readonly CatalogEntry[];
    try {
      models = await catalog.listModels(provider.id);
    } catch {
      
      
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
  reject: (reason: ModelResolutionFailure) => ModelOptionResolution,
): Promise<ModelOptionResolution> {
  const matches: ModelRoute[] = [];
  const seen = new Set<string>();
  let failedProviders = 0;

  for (const provider of providers) {
    let models: readonly CatalogEntry[];
    try {
      models = await catalog.listModels(provider.id);
    } catch {
      failedProviders += 1;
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
  return reject("unknown-model");
}






export async function resolveModelOption(
  input: ResolveModelOptionInput,
): Promise<ModelOptionResolution> {
  const value = input.raw.trim();
  if (value === "") return { kind: "absent" };

  const reject = (reason: ModelResolutionFailure): ModelOptionResolution => {
    input.warn(
      formatModelOptionWarning({
        raw: input.raw,
        purpose: input.purpose,
        sessionId: input.sessionId,
        reason,
        fallbackDescription: input.fallbackDescription,
      }),
    );
    return { kind: "fallback", requested: value, reason };
  };

  const catalog = input.catalog;
  if (catalog === undefined) return reject("catalog-unavailable");

  let providers: readonly CatalogEntry[];
  try {
    providers = catalog.listProviders();
  } catch {
    return reject("catalog-error");
  }

  const explicit = await resolveExplicitRoute(catalog, providers, value, reject);
  if (explicit !== undefined) return explicit;

  return resolveBareId(input, catalog, providers, value, reject);
}
