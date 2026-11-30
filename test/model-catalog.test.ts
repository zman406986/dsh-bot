import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ModelCatalogLike } from "../src/adapter/model-option.js";
import { deriveModelCatalog } from "../src/adapter/model-catalog.js";

interface FakeEntry {
  readonly id: string;
  readonly name?: string;
}

/** Plain in-memory catalog; no dsh host, no cordis context. */
function catalogOf(
  providers: readonly FakeEntry[],
  models: Readonly<Record<string, readonly FakeEntry[]>>,
): ModelCatalogLike {
  return {
    listProviders: () => providers,
    listModels: async (provider) => models[provider] ?? [],
  };
}

describe("deriveModelCatalog", () => {
  it("returns every provider/model route with display names, sorted", async () => {
    const listing = await deriveModelCatalog(
      catalogOf(
        [
          { id: "beta", name: "Beta" },
          { id: "alpha", name: "Alpha" },
        ],
        {
          beta: [{ id: "m2", name: "Beta Two" }],
          alpha: [{ id: "z", name: "Zed" }, { id: "a" }],
        },
      ),
    );

    assert.deepEqual(listing, {
      kind: "listed",
      routes: [
        { provider: "alpha", providerName: "Alpha", model: "a" },
        {
          provider: "alpha",
          providerName: "Alpha",
          model: "z",
          modelName: "Zed",
        },
        {
          provider: "beta",
          providerName: "Beta",
          model: "m2",
          modelName: "Beta Two",
        },
      ],
      unreadableProviders: [],
    });
  });

  it("distinguishes an empty catalog from an unreadable one", async () => {
    const listing = await deriveModelCatalog(catalogOf([], {}));

    assert.deepEqual(listing, {
      kind: "listed",
      routes: [],
      unreadableProviders: [],
    });
  });

  it("keeps a zero-model provider without inventing routes or failures", async () => {
    const listing = await deriveModelCatalog(
      catalogOf(
        [
          { id: "empty", name: "Empty" },
          { id: "alpha", name: "Alpha" },
        ],
        {
          empty: [],
          alpha: [{ id: "only" }],
        },
      ),
    );

    assert.deepEqual(listing, {
      kind: "listed",
      routes: [{ provider: "alpha", providerName: "Alpha", model: "only" }],
      unreadableProviders: [],
    });
  });

  it("folds duplicate providers and duplicate routes, first name wins", async () => {
    const calls: string[] = [];
    const catalog: ModelCatalogLike = {
      listProviders: () => [{ id: "alpha" }, { id: "alpha", name: "Alpha" }],
      listModels: async (provider) => {
        calls.push(provider);
        return [{ id: "m" }, { id: "m", name: "Model" }];
      },
    };

    const listing = await deriveModelCatalog(catalog);

    assert.deepEqual(calls, ["alpha"]);
    assert.deepEqual(listing, {
      kind: "listed",
      routes: [
        {
          provider: "alpha",
          providerName: "Alpha",
          model: "m",
          modelName: "Model",
        },
      ],
      unreadableProviders: [],
    });
  });

  it("keeps readable routes and reports a provider whose model list throws", async () => {
    const catalog: ModelCatalogLike = {
      listProviders: () => [
        { id: "alpha", name: "Alpha" },
        { id: "broken", name: "Broken" },
      ],
      listModels: async (provider) => {
        if (provider === "broken") throw new Error("provider down");
        return [{ id: "m" }];
      },
    };

    const listing = await deriveModelCatalog(catalog);

    assert.deepEqual(listing, {
      kind: "listed",
      routes: [{ provider: "alpha", providerName: "Alpha", model: "m" }],
      unreadableProviders: ["broken"],
    });
  });

  it("returns unavailable when the provider list throws", async () => {
    const listing = await deriveModelCatalog({
      listProviders: () => {
        throw new Error("catalog down");
      },
      listModels: async () => [],
    });

    assert.deepEqual(listing, { kind: "unavailable" });
  });

  it("returns unavailable when the provider list is malformed", async () => {
    const listing = await deriveModelCatalog({
      listProviders: () =>
        [{ id: "alpha" }, { name: "missing id" }] as unknown as readonly {
          id: string;
          name?: string;
        }[],
      listModels: async () => [],
    });

    assert.deepEqual(listing, { kind: "unavailable" });
  });
});
