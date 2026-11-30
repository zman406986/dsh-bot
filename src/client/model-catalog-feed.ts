/**
 * The provider/model catalog the settings card's route pickers read.
 *
 * The card module keeps its inject list to the two services every host has
 * (slots, locale); the catalog lives behind the remote session service, which
 * is resolved LAZILY here at the read — the same pattern the shell faces use —
 * so a host without it loses only the dropdowns (the route fields fall back to
 * free text), never the card. The answer is read once on first subscription
 * and again whenever the host reports its LLM adapters changed.
 *
 * A tiny external store: `getSnapshot` returns the same object until a read
 * lands, so React's `useSyncExternalStore` sees a change exactly when there is
 * one.
 */

import type { ClientRemoteLike } from "./context.js";

export interface ModelCatalogModel {
  readonly id: string;
  readonly name: string;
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
  /** Re-read now; a no-op while a read is in flight or when unavailable. */
  refresh(): void;
  /** Undo the adapter-changed subscription and drop every listener. */
  dispose(): void;
}

/** Before the first read: no groups, dropdowns wait. */
export const MODEL_CATALOG_PENDING: ModelCatalogSnapshot = Object.freeze({
  status: "loading",
  groups: Object.freeze([]) as readonly ModelCatalogGroup[],
});

/** After a failed or impossible read: dropdowns give way to free text. */
export const MODEL_CATALOG_UNAVAILABLE: ModelCatalogSnapshot = Object.freeze({
  status: "unavailable",
  groups: Object.freeze([]) as readonly ModelCatalogGroup[],
});

function nonBlank(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;
}

/**
 * Narrow the host's catalog answer into groups. Undefined when the answer is
 * not the shape the host documents (ok: true plus groups of models), so a
 * changed host degrades to free text instead of throwing in render.
 */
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
        models.push({ id: modelId, name: nonBlank(model["name"]) ?? modelId });
      }
    }
    groups.push({ id, name: nonBlank(group["name"]) ?? id, models });
  }
  return groups;
}

/** The sliver of the remote service the feed reads (nested session face first). */
export type ModelCatalogRemoteLike = Pick<ClientRemoteLike, "session" | "$on">;

/** Build the feed over a lazy resolver for the remote service. */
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

  /** One adapter-changed subscription for the feed's life; failures are not fatal. */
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
