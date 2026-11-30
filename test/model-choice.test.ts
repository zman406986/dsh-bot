import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  LOCKED_MODEL_CHOICE,
  MODEL_CHOICE_ROW_KEY_PREFIX,
  createModelChoiceAccessor,
  modelChoiceRowKey,
  normalizeModelChoiceState,
  parseModelChoiceState,
  readModelChoiceState,
  writeModelChoiceState,
  type ModelChoiceMode,
  type ModelChoiceRowStore,
  type ModelChoiceRoute,
  type ModelChoiceState,
} from "../src/core/model-choice.js";
import {
  DOMAIN_VERSION,
  MARKER_DOMAIN_NAME,
  MODEL_CHOICE_TABLE_NAME,
  createStorageDomainDurability,
  markerDomainSpec,
  type DomainLike,
  type KvTableLike,
  type StorageDomainLike,
} from "../src/adapter/durable-marker.js";
import type { DurableWorkerMarker } from "../src/core/durability.js";

/**
 * Synthetic route ids only: the state module must not learn a real provider
 * catalog, and these tests must never pin one.
 */
const ROUTE_A: ModelChoiceRoute = Object.freeze({
  provider: "synthetic-provider-a",
  model: "synthetic-model-a",
});
const ROUTE_B: ModelChoiceRoute = Object.freeze({
  provider: "synthetic-provider-b",
  model: "synthetic-model-b",
});

const PROFILE_A = "synthetic-profile-a";
const PROFILE_B = "synthetic-profile-b";
const KEY_A = modelChoiceRowKey(PROFILE_A);
const KEY_B = modelChoiceRowKey(PROFILE_B);

/**
 * A one-row durable double scoped to one synthetic profile. The rows ARE the
 * "disk": a fresh accessor reading the same rows is a process reload. Pass the
 * same `rows` map to two profiles to prove their keys do not collide.
 */
function profileRow(
  profile = PROFILE_A,
  rows = new Map<string, ModelChoiceState>(),
) {
  const key = modelChoiceRowKey(profile);
  const store: ModelChoiceRowStore = {
    key,
    read: () => rows.get(key),
    write: (state) => {
      rows.set(key, { ...state });
    },
  };
  return { rows, store, key };
}

/** The domain surface `createStorageDomainDurability` uses; one fake table. */
function domainDouble() {
  const rows = new Map<string, ModelChoiceState>();
  const specs: Array<{
    name: string;
    version: number;
    tables: Record<string, unknown>;
  }> = [];
  const table: KvTableLike<ModelChoiceState> = {
    get: (key) => rows.get(key),
    entries: () => rows.entries(),
    put: async (key, value) => {
      rows.set(key, { ...value });
    },
    delete: async (key) => rows.delete(key),
  };
  const domain: StorageDomainLike = {
    async open(spec: unknown): Promise<DomainLike> {
      specs.push(
        spec as { name: string; version: number; tables: Record<string, unknown> },
      );
      return {
        // The structural view types `table` by marker rows; this fake serves
        // the one model-choice table and nothing else, so the cast is local.
        table: () => table as unknown as KvTableLike<DurableWorkerMarker>,
        close: async () => {},
      };
    },
  };
  return { domain, rows, specs };
}

function legacyRow(raw: Record<string, unknown>): ModelChoiceState {
  return raw as unknown as ModelChoiceState;
}

describe("model-choice state", () => {
  it("defaults to locked with no routes", async () => {
    const { store } = profileRow();
    assert.deepEqual(LOCKED_MODEL_CHOICE, { mode: "locked", routes: [] });
    assert.deepEqual(await readModelChoiceState(store), LOCKED_MODEL_CHOICE);

    const accessor = createModelChoiceAccessor(store);
    assert.equal(accessor.mode(), "locked");
    assert.deepEqual(accessor.routes(), []);
    assert.equal(accessor.isUnlocked(), false);
    assert.equal(accessor.state(), LOCKED_MODEL_CHOICE);
    assert.deepEqual(await accessor.refresh(), LOCKED_MODEL_CHOICE);
    assert.equal(accessor.isUnlocked(), false);
  });

  it("opens pre-mode rows locked, never migrated to an unlock", async () => {
    const { rows, store } = profileRow();
    const preModeRows: readonly Record<string, unknown>[] = [
      { unlocked: true },
      { unlocked: false },
      { unlocked: true, updatedBy: "human", updatedAt: "2026-11-29T16:19:34.203Z" },
      {},
      { updatedBy: "dispatcher" },
    ];
    for (const raw of preModeRows) {
      rows.set(KEY_A, legacyRow(raw));
      assert.deepEqual(
        await readModelChoiceState(store),
        LOCKED_MODEL_CHOICE,
        `pre-mode row ${JSON.stringify(raw)} must open locked`,
      );
      assert.equal(normalizeModelChoiceState(raw), LOCKED_MODEL_CHOICE);
      // Accepted at open time (not backed up), still canonical locked.
      assert.equal(parseModelChoiceState(raw), LOCKED_MODEL_CHOICE);
    }

    const accessor = createModelChoiceAccessor({
      key: KEY_A,
      read: () => legacyRow({ unlocked: true }),
      write: async () => {},
    });
    await accessor.refresh();
    assert.equal(accessor.mode(), "locked");
    assert.equal(accessor.isUnlocked(), false);
  });

  it("derives stable, filesystem-safe, distinct profile keys", () => {
    assert.notEqual(KEY_A, KEY_B);
    assert.ok(KEY_A.startsWith(MODEL_CHOICE_ROW_KEY_PREFIX));
    assert.match(KEY_A, /^[A-Za-z0-9_-]+$/);
    assert.equal(KEY_A, modelChoiceRowKey(PROFILE_A));
    assert.throws(() => modelChoiceRowKey(""));
    assert.throws(() => modelChoiceRowKey("   "));
    // Encoding is injective, so two profiles cannot collapse onto one key.
    assert.notEqual(modelChoiceRowKey("profile.a"), modelChoiceRowKey("profile_a"));
  });

  it("ignores and never migrates the pre-scoping shared row", async () => {
    const rows = new Map<string, ModelChoiceState>();
    const legacyRaw = {
      unlocked: true,
      updatedAt: "2026-11-29T16:19:34.203Z",
      updatedBy: "dispatcher",
    };
    rows.set("profile", legacyRow(legacyRaw));
    const { store, key } = profileRow(PROFILE_A, rows);

    assert.equal(key, KEY_A);
    assert.notEqual(key, "profile");
    const accessor = createModelChoiceAccessor(store);
    assert.deepEqual(await accessor.refresh(), LOCKED_MODEL_CHOICE);
    assert.equal(rows.has(key), false, "no scoped row is invented on read");
    assert.deepEqual(rows.get("profile"), legacyRow(legacyRaw));

    await accessor.setMode("subset", [ROUTE_A], "human");
    assert.deepEqual(rows.get(key)?.routes, [ROUTE_A]);
    assert.deepEqual(
      rows.get("profile"),
      legacyRow(legacyRaw),
      "the old shared row is left byte-for-byte alone",
    );
  });

  it("scopes keys per profile: unlock in A stays locked in B", async () => {
    const rows = new Map<string, ModelChoiceState>();
    const a = createModelChoiceAccessor(profileRow(PROFILE_A, rows).store);
    const b = createModelChoiceAccessor(profileRow(PROFILE_B, rows).store);
    assert.notEqual(KEY_A, KEY_B);

    await a.setMode("all", [], "dispatcher", "settings-a");
    assert.equal(a.isUnlocked(), true);
    assert.equal(b.mode(), "locked", "B starts locked and stays locked");
    assert.deepEqual(await b.refresh(), LOCKED_MODEL_CHOICE);
    assert.equal(b.isUnlocked(), false);
    assert.deepEqual([...rows.keys()], [KEY_A], "A wrote only its own row");

    await b.setMode("subset", [ROUTE_B], "human");
    await a.refresh();
    assert.equal(a.mode(), "all", "B's subset did not overwrite A");
    assert.deepEqual(a.routes(), []);
    assert.equal(a.state().settingsHash, "settings-a");
    assert.equal(rows.get(KEY_A)?.mode, "all");
    assert.deepEqual(rows.get(KEY_B)?.routes, [ROUTE_B]);
  });

  it("accepts system as a reconciliation audit actor", async () => {
    const { store, rows, key } = profileRow();
    const written = await writeModelChoiceState(store, {
      mode: "all",
      routes: [],
      updatedBy: "system",
      updatedAt: "2026-11-30T00:00:00.000Z",
      settingsHash: "settings-hash-a",
    });
    assert.equal(written.updatedBy, "system");
    assert.deepEqual(rows.get(key), written);

    const accessor = createModelChoiceAccessor(store);
    assert.equal((await accessor.refresh()).updatedBy, "system");
    const viaAccessor = await accessor.setMode("locked", [], "system");
    assert.equal(viaAccessor.updatedBy, "system");
    assert.equal(
      parseModelChoiceState({
        mode: "all",
        routes: [],
        updatedBy: "system",
      }).updatedBy,
      "system",
    );
  });

  it("round-trips all mode through the row and a reload", async () => {
    const { rows, store } = profileRow();
    const accessor = createModelChoiceAccessor(store);
    const written = await accessor.setMode(
      "all",
      [],
      "human",
      "settings-hash-a",
    );

    assert.equal(written.mode, "all");
    assert.deepEqual(written.routes, []);
    assert.equal(written.updatedBy, "human");
    assert.equal(written.settingsHash, "settings-hash-a");
    assert.match(
      written.updatedAt ?? "",
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/,
    );
    assert.equal(accessor.isUnlocked(), true);
    assert.equal(rows.size, 1);
    assert.deepEqual(rows.get(KEY_A), written);

    const reloaded = createModelChoiceAccessor(store);
    assert.equal(reloaded.mode(), "locked", "cold mirror is fail-closed");
    assert.deepEqual(await reloaded.refresh(), written);
    assert.equal(reloaded.mode(), "all");
    assert.deepEqual(reloaded.routes(), []);
  });

  it("round-trips subset mode, deduping its routes, through the row and a reload", async () => {
    const { rows, store } = profileRow();
    const accessor = createModelChoiceAccessor(store);
    const written = await accessor.setMode(
      "subset",
      [ROUTE_A, ROUTE_B, ROUTE_A],
      "dispatcher",
    );

    assert.equal(written.mode, "subset");
    assert.deepEqual(written.routes, [ROUTE_A, ROUTE_B]);
    assert.equal(accessor.isUnlocked(), true);
    assert.deepEqual(accessor.routes(), [ROUTE_A, ROUTE_B]);
    assert.deepEqual(rows.get(KEY_A)?.routes, [
      ROUTE_A,
      ROUTE_B,
    ]);

    const reloaded = createModelChoiceAccessor(store);
    assert.deepEqual(await reloaded.refresh(), written);
    assert.equal(reloaded.mode(), "subset");
    assert.deepEqual(reloaded.routes(), [ROUTE_A, ROUTE_B]);
  });

  it("round-trips locked mode through the row and a reload", async () => {
    const { rows, store } = profileRow();
    const accessor = createModelChoiceAccessor(store);
    await accessor.setMode("subset", [ROUTE_A], "human");
    const written = await accessor.setMode("locked", [], "dispatcher");

    assert.equal(written.mode, "locked");
    assert.deepEqual(written.routes, []);
    assert.equal(accessor.isUnlocked(), false);
    assert.equal(rows.size, 1, "one shared-domain row");
    assert.deepEqual(rows.get(KEY_A), written);

    const reloaded = createModelChoiceAccessor(store);
    assert.deepEqual(await reloaded.refresh(), written);
    assert.equal(reloaded.mode(), "locked");
    assert.deepEqual(reloaded.routes(), []);
  });

  it("locks subset with missing, empty, or invalid routes", async () => {
    const { rows, store } = profileRow();
    const tornSubsets: readonly unknown[] = [
      { mode: "subset" },
      { mode: "subset", routes: [] },
      { mode: "subset", routes: [{ provider: "", model: "synthetic-model-a" }] },
      { mode: "subset", routes: [{ provider: "synthetic-provider-a", model: "" }] },
      { mode: "subset", routes: [{ provider: "synthetic-provider-a" }] },
      { mode: "subset", routes: "synthetic-provider-a" },
      { mode: "subset", routes: [null] },
      // One bad entry poisons the list; no partial route filter is inferred.
      {
        mode: "subset",
        routes: [ROUTE_A, { provider: "synthetic-provider-b", model: "" }],
      },
    ];

    for (const raw of tornSubsets) {
      assert.equal(normalizeModelChoiceState(raw), LOCKED_MODEL_CHOICE);
      assert.throws(() => parseModelChoiceState(raw));
      rows.set(KEY_A, raw as ModelChoiceState);
      assert.equal(await readModelChoiceState(store), LOCKED_MODEL_CHOICE);
    }
  });

  it("locks unknown modes", async () => {
    const { rows, store } = profileRow();
    const unknownModes: readonly unknown[] = [
      { mode: "everything", routes: [] },
      { mode: "ALL", routes: [] },
      { mode: 7, routes: [] },
      { mode: null, routes: [] },
    ];
    for (const raw of unknownModes) {
      assert.equal(normalizeModelChoiceState(raw), LOCKED_MODEL_CHOICE);
      assert.throws(() => parseModelChoiceState(raw));
      rows.set(KEY_A, raw as ModelChoiceState);
      assert.equal(await readModelChoiceState(store), LOCKED_MODEL_CHOICE);
    }
  });

  it("locks corrupt audit metadata and stray routes on locked/all", async () => {
    const { rows, store } = profileRow();
    const corrupt: readonly unknown[] = [
      { mode: "all", routes: [], updatedAt: "" },
      { mode: "all", routes: [], updatedAt: 5 },
      { mode: "all", routes: [], updatedBy: "root" },
      { mode: "all", routes: [], settingsHash: "" },
      { mode: "all", routes: [ROUTE_A] },
      { mode: "locked", routes: [ROUTE_A] },
      { mode: "subset", routes: [ROUTE_A], updatedBy: "root" },
    ];
    for (const raw of corrupt) {
      assert.equal(normalizeModelChoiceState(raw), LOCKED_MODEL_CHOICE);
      assert.throws(() => parseModelChoiceState(raw));
      rows.set(KEY_A, raw as ModelChoiceState);
      assert.equal(await readModelChoiceState(store), LOCKED_MODEL_CHOICE);
    }
  });

  it("re-locks the mirror when a refresh fails", async () => {
    const { rows, store } = profileRow();
    const accessor = createModelChoiceAccessor(store);
    await accessor.setMode("all", [], "human");
    assert.equal(accessor.isUnlocked(), true);

    const broken: ModelChoiceRowStore = {
      key: KEY_A,
      read: async () => {
        throw new Error("storage unavailable");
      },
      write: async (state) => {
        rows.set(KEY_A, { ...state });
      },
    };
    const reloaded = createModelChoiceAccessor(broken);
    // It has never read, so it is locked even though the row says all.
    assert.equal(reloaded.mode(), "locked");
    await reloaded.whenReady();
    assert.equal(reloaded.mode(), "locked");
  });

  it("setMode validation and write failures leave the mirror untouched", async () => {
    const rows = new Map<string, ModelChoiceState>();
    let failWrites = false;
    const store: ModelChoiceRowStore = {
      key: KEY_A,
      read: () => rows.get(KEY_A),
      write: (state) => {
        if (failWrites) throw new Error("write refused");
        rows.set(KEY_A, { ...state });
      },
    };
    const accessor = createModelChoiceAccessor(store);
    const before = await accessor.setMode("all", [], "human", "hash-before");
    assert.equal(accessor.state(), before);

    const rejected: Array<Promise<ModelChoiceState>> = [
      accessor.setMode("subset", [], "human"),
      accessor.setMode(
        "subset",
        [{ provider: "", model: "synthetic-model-a" }],
        "human",
      ),
      accessor.setMode("all", [ROUTE_A], "human"),
      accessor.setMode("everything" as ModelChoiceMode, [], "human"),
      accessor.setMode("subset", [ROUTE_A], "human", ""),
    ];
    for (const attempt of rejected) {
      await assert.rejects(attempt);
      assert.equal(accessor.state(), before, "mirror survives validation");
      assert.deepEqual(rows.get(KEY_A), before);
    }

    failWrites = true;
    await assert.rejects(accessor.setMode("locked", [], "dispatcher"));
    assert.equal(accessor.state(), before, "mirror survives failed write");
    assert.equal(accessor.mode(), "all");
    assert.equal(accessor.isUnlocked(), true);
    assert.deepEqual(rows.get(KEY_A), before);

    failWrites = false;
    const locked = await accessor.setMode("locked", [], "dispatcher");
    assert.equal(accessor.state(), locked);
    assert.equal(accessor.mode(), "locked");
    assert.deepEqual(accessor.routes(), []);
  });

  it("whenReady is the coalesced first read and nothing unlocks before it", async () => {
    const rows = new Map<string, ModelChoiceState>();
    let reads = 0;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const store: ModelChoiceRowStore = {
      key: KEY_A,
      read: async () => {
        reads += 1;
        await gate;
        return { mode: "all", routes: [] };
      },
      write: async (state) => {
        rows.set(KEY_A, { ...state });
      },
    };
    const accessor = createModelChoiceAccessor(store);
    const first = accessor.whenReady();
    const second = accessor.whenReady();
    assert.equal(first, second, "whenReady is coalesced");
    assert.equal(accessor.mode(), "locked");
    assert.equal(accessor.isUnlocked(), false);
    await Promise.resolve();
    assert.equal(reads, 1);
    release();
    await Promise.all([first, second]);
    assert.equal(reads, 1, "only the first read ran");
    assert.equal(accessor.mode(), "all");
    assert.equal(accessor.isUnlocked(), true);
  });

  it("declares the row in the existing mark domain without a version bump", () => {
    const spec = markerDomainSpec() as {
      name: string;
      version: number;
      tables: Record<
        string,
        { valueSchema: { parse: (value: unknown) => unknown } }
      >;
    };
    assert.equal(spec.name, MARKER_DOMAIN_NAME);
    assert.equal(DOMAIN_VERSION, 2);
    assert.equal(spec.version, DOMAIN_VERSION, "no bump for the new table");

    const table = spec.tables[MODEL_CHOICE_TABLE_NAME];
    assert.ok(table, "model_choice is a declared table");
    const parse = table.valueSchema.parse;

    assert.deepEqual(parse({ mode: "all", routes: [] }), {
      mode: "all",
      routes: [],
    });
    assert.deepEqual(parse({ mode: "locked" }), {
      mode: "locked",
      routes: [],
    });
    assert.deepEqual(
      parse({
        mode: "subset",
        routes: [ROUTE_A],
        updatedBy: "human",
        updatedAt: "2026-11-30T00:00:00.000Z",
        settingsHash: "settings-hash-a",
      }),
      {
        mode: "subset",
        routes: [ROUTE_A],
        updatedBy: "human",
        updatedAt: "2026-11-30T00:00:00.000Z",
        settingsHash: "settings-hash-a",
      },
    );

    // Legacy rows are accepted at open time but canonicalize to the lock.
    assert.deepEqual(parse({ unlocked: true }), LOCKED_MODEL_CHOICE);
    assert.deepEqual(parse({ unlocked: false }), LOCKED_MODEL_CHOICE);

    // A torn subset is rejected at open; backup-and-skip reads it as absent.
    assert.throws(() => parse({ mode: "subset" }));
    assert.throws(() => parse({ mode: "subset", routes: [] }));
    assert.throws(() =>
      parse({ mode: "subset", routes: [{ provider: "", model: "m" }] }),
    );
    assert.throws(() => parse({ mode: "everything" }));
    assert.throws(() => parse(null));
  });

  it("round-trips the ONE profile-scoped row through the shared durable domain", async () => {
    const { domain, rows, specs } = domainDouble();
    const durability = createStorageDomainDurability(domain, {
      modelChoiceProfile: PROFILE_A,
    });
    const accessor = createModelChoiceAccessor(durability.modelChoice);
    assert.equal(durability.modelChoice.key, KEY_A);

    await accessor.setMode("subset", [ROUTE_A], "human", "settings-hash-a");
    assert.equal(accessor.isUnlocked(), true);
    assert.equal(rows.size, 1, "one profile-scoped row");
    assert.deepEqual(rows.get(KEY_A)?.routes, [ROUTE_A]);
    assert.equal(rows.has("profile"), false, "never the old shared row");

    // The row went through the marker domain's own open, once.
    assert.equal(specs.length, 1);
    assert.equal(specs[0]?.name, MARKER_DOMAIN_NAME);
    assert.equal(specs[0]?.version, DOMAIN_VERSION);
    assert.ok(specs[0]?.tables[MODEL_CHOICE_TABLE_NAME]);

    // Reload reads the same row back; a cold accessor is locked until it does.
    const reloaded = createModelChoiceAccessor(durability.modelChoice);
    assert.equal(reloaded.isUnlocked(), false);
    const state = await reloaded.refresh();
    assert.equal(state.mode, "subset");
    assert.deepEqual(state.routes, [ROUTE_A]);
    assert.equal(state.settingsHash, "settings-hash-a");
    assert.equal(reloaded.isUnlocked(), true);
    await durability.dispose();
  });

  it("keeps two profiles separate over the same durable domain", async () => {
    const { domain, rows } = domainDouble();
    const durabilityA = createStorageDomainDurability(domain, {
      modelChoiceProfile: PROFILE_A,
    });
    const durabilityB = createStorageDomainDurability(domain, {
      modelChoiceProfile: PROFILE_B,
    });
    const a = createModelChoiceAccessor(durabilityA.modelChoice);
    const b = createModelChoiceAccessor(durabilityB.modelChoice);

    assert.notEqual(
      durabilityA.modelChoice.key,
      durabilityB.modelChoice.key,
      "two profiles never share a row key",
    );
    await a.setMode("all", [], "dispatcher", "settings-a");
    assert.equal(a.isUnlocked(), true);
    await b.refresh();
    assert.equal(b.mode(), "locked");
    assert.equal(b.isUnlocked(), false);
    assert.deepEqual([...rows.keys()], [durabilityA.modelChoice.key]);

    await b.setMode("subset", [ROUTE_B], "human");
    await a.refresh();
    assert.equal(a.mode(), "all", "B's write did not unlock or overwrite A");
    assert.deepEqual(
      rows.get(durabilityB.modelChoice.key)?.routes,
      [ROUTE_B],
    );
    await Promise.all([durabilityA.dispose(), durabilityB.dispose()]);
  });
});
