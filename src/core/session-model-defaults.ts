




















import type { ModelRoute } from "./types.js";


export type SummonModelClass = "dispatcher" | "worker";

export const SUMMON_MODEL_CLASSES: readonly SummonModelClass[] = Object.freeze([
  "dispatcher",
  "worker",
]);


export interface SummonModelDefaults {
  readonly dispatcher?: ModelRoute;
  readonly worker?: ModelRoute;
}





export interface SummonModelDefaultsPatch {
  readonly dispatcher?: ModelRoute | null;
  readonly worker?: ModelRoute | null;
}


export function usableModelRoute(value: unknown): ModelRoute | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return undefined;
  }
  const raw = value as Record<string, unknown>;
  const provider = typeof raw.provider === "string" ? raw.provider.trim() : "";
  const model = typeof raw.model === "string" ? raw.model.trim() : "";
  if (provider === "" || model === "") return undefined;
  const rawEffort = raw.reasoningEffort;
  const reasoningEffort =
    typeof rawEffort === "string" ? rawEffort.trim() : "";
  return Object.freeze({
    provider,
    model,
    ...(reasoningEffort === "" ? {} : { reasoningEffort }),
  });
}


export function sameModelRoute(
  left: ModelRoute | undefined,
  right: ModelRoute | undefined,
): boolean {
  if (left === undefined || right === undefined) return left === right;
  return left.provider === right.provider && left.model === right.model;
}


export function modelRouteLabel(route: ModelRoute): string {
  return `${route.provider}/${route.model}`;
}





export function normalizeSummonModelDefaults(raw: unknown): SummonModelDefaults {
  const out: { dispatcher?: ModelRoute; worker?: ModelRoute } = {};
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return Object.freeze(out);
  }
  const record = raw as Record<string, unknown>;
  const dispatcher = usableModelRoute(record.dispatcher);
  const worker = usableModelRoute(record.worker);
  if (dispatcher !== undefined) out.dispatcher = dispatcher;
  if (worker !== undefined) out.worker = worker;
  return Object.freeze(out);
}







export function parseSummonModelDefaultsRow(value: unknown): SummonModelDefaults {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("session model defaults must be an object");
  }
  return normalizeSummonModelDefaults(value);
}


export function mergeSummonModelDefaults(
  current: SummonModelDefaults,
  patch: SummonModelDefaultsPatch,
): SummonModelDefaults {
  const out: { dispatcher?: ModelRoute; worker?: ModelRoute } = {};
  const next = (cls: SummonModelClass): ModelRoute | undefined => {
    if (patch[cls] === null) return undefined;
    if (patch[cls] !== undefined) return usableModelRoute(patch[cls]);
    return current[cls];
  };
  const dispatcher = next("dispatcher");
  const worker = next("worker");
  if (dispatcher !== undefined) out.dispatcher = dispatcher;
  if (worker !== undefined) out.worker = worker;
  return Object.freeze(out);
}


export function isEmptySummonModelDefaults(defaults: SummonModelDefaults): boolean {
  return defaults.dispatcher === undefined && defaults.worker === undefined;
}









export function inheritSummonModelDefaults(
  parent: SummonModelDefaults,
  workerFromSpawn?: ModelRoute,
): SummonModelDefaults {
  const out: { dispatcher?: ModelRoute; worker?: ModelRoute } = {};
  const dispatcher = usableModelRoute(parent.dispatcher);
  const worker = usableModelRoute(parent.worker) ?? usableModelRoute(workerFromSpawn);
  if (dispatcher !== undefined) out.dispatcher = dispatcher;
  if (worker !== undefined) out.worker = worker;
  return Object.freeze(out);
}
