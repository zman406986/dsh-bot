














import type { ClientRemoteLike } from "./context.js";

export interface ModelCatalogModel {
  readonly id: string;
  readonly name: string;
  readonly reasoningEfforts?: readonly ModelCatalogReasoningLevel[];
  readonly defaultReasoningEffort?: string;
}

export interface ModelCatalogReasoningLevel {
  readonly id: string;
  readonly name?: string;
  readonly description?: string;
}

export interface ModelCatalogGroup {
  readonly id: string;
  readonly name: string;
  readonly models: readonly ModelCatalogModel[];
}

export type ModelCatalogStatus = "loading" | "ready" | "unavailable";

export interface ModelCatalogSnapshot {
  readonly status: ModelCatalogStatus;
  readonly groups: readonly ModelCatalogGroup[];
}

export interface ModelCatalogFeed {
  getSnapshot(): ModelCatalogSnapshot;
  subscribe(listener: () => void): () => void;
  
  refresh(): void;
  
  dispose(): void;
}


export const MODEL_CATALOG_PENDING: ModelCatalogSnapshot = Object.freeze({
  status: "loading",
  groups: Object.freeze([]) as readonly ModelCatalogGroup[],
});


export const MODEL_CATALOG_UNAVAILABLE: ModelCatalogSnapshot = Object.freeze({
  status: "unavailable",
  groups: Object.freeze([]) as readonly ModelCatalogGroup[],
});

function nonBlank(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;
}






export function parseModelCatalog(answer: unknown): ModelCatalogGroup[] | undefined {
  if (answer === null || typeof answer !== "object") return undefined;
  const record = answer as Record<string, unknown>;
  if (record["ok"] !== true) return undefined;
  const value = record["value"];
  if (value === null || typeof value !== "object") return undefined;
  const rawGroups = (value as Record<string, unknown>)["groups"];
  if (!Array.isArray(rawGroups)) return undefined;
  const groups: ModelCatalogGroup[] = [];
  for (const raw of rawGroups) {
    if (raw === null || typeof raw !== "object") continue;
    const group = raw as Record<string, unknown>;
    const id = nonBlank(group["id"]);
    if (id === undefined) continue;
    const rawModels = group["models"];
    const models: ModelCatalogModel[] = [];
    if (Array.isArray(rawModels)) {
      for (const entry of rawModels) {
        if (entry === null || typeof entry !== "object") continue;
        const model = entry as Record<string, unknown>;
        const modelId = nonBlank(model["id"]);
        if (modelId === undefined) continue;
        const reasoning = parseReasoning(model["reasoning"]);
        models.push({
          id: modelId,
          name: nonBlank(model["name"]) ?? modelId,
          ...(reasoning === undefined ? {} : reasoning),
        });
      }
    }
    groups.push({ id, name: nonBlank(group["name"]) ?? id, models });
  }
  return groups;
}

function parseReasoning(
  raw: unknown,
): Pick<ModelCatalogModel, "reasoningEfforts" | "defaultReasoningEffort"> | undefined {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const record = raw as Record<string, unknown>;
  const source = record["efforts"];
  if (!Array.isArray(source)) return undefined;
  const efforts: ModelCatalogReasoningLevel[] = [];
  const seen = new Set<string>();
  for (const candidate of source) {
    if (candidate === null || typeof candidate !== "object") continue;
    const entry = candidate as Record<string, unknown>;
    const id = nonBlank(entry["id"]);
    if (id === undefined || seen.has(id)) continue;
    seen.add(id);
    const name = nonBlank(entry["name"]);
    const description = nonBlank(entry["description"]);
    efforts.push({
      id,
      ...(name === undefined ? {} : { name }),
      ...(description === undefined ? {} : { description }),
    });
  }
  if (efforts.length === 0) return undefined;
  const rawDefault = nonBlank(record["defaultEffort"]);
  const defaultReasoningEffort =
    rawDefault !== undefined && seen.has(rawDefault) ? rawDefault : undefined;
  return {
    reasoningEfforts: efforts,
    ...(defaultReasoningEffort === undefined
      ? {}
      : { defaultReasoningEffort }),
  };
}

export type ModelCatalogRemoteLike = Pick<ClientRemoteLike, "session" | "$on">;


export function createModelCatalogFeed(
  resolveRemote: () => ModelCatalogRemoteLike | undefined,
): ModelCatalogFeed {
  let snapshot: ModelCatalogSnapshot = MODEL_CATALOG_PENDING;
  const listeners = new Set<() => void>();
  let inFlight = false;
  let unbindAdapters: (() => void) | undefined;
  let bound = false;

  const publish = (next: ModelCatalogSnapshot): void => {
    snapshot = next;
    for (const listener of [...listeners]) listener();
  };

  const read = async (): Promise<void> => {
    if (inFlight) return;
    const remote = resolveRemote();
    const session = remote?.session;
    if (session === undefined || typeof session.modelCatalog !== "function") {
      publish(MODEL_CATALOG_UNAVAILABLE);
      return;
    }
    inFlight = true;
    try {
      const groups = parseModelCatalog(await session.modelCatalog());
      publish(groups === undefined ? MODEL_CATALOG_UNAVAILABLE : { status: "ready", groups });
    } catch {
      publish(MODEL_CATALOG_UNAVAILABLE);
    } finally {
      inFlight = false;
    }
  };

  
  const bindAdapters = (): void => {
    if (bound) return;
    bound = true;
    const remote = resolveRemote();
    if (remote === undefined || typeof remote.$on !== "function") return;
    try {
      unbindAdapters = remote.$on("llm/adapters-updated", () => {
        void read();
      });
    } catch {
      unbindAdapters = undefined;
    }
  };

  return {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener);
      bindAdapters();
      if (snapshot === MODEL_CATALOG_PENDING) void read();
      return () => {
        listeners.delete(listener);
      };
    },
    refresh() {
      void read();
    },
    dispose() {
      unbindAdapters?.();
      unbindAdapters = undefined;
      listeners.clear();
    },
  };
}
