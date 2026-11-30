/**
 * Defect 7 regression: every unlock must record the fingerprint of the
 * settings row it JUST wrote, and the write must use the live catalog as it is
 * immediately before the write.
 *
 * The fixtures are fakes only: a mode-aware accessor, a sequenced catalog and
 * a recording settings writer. No DSH, no LLM, no filesystem. Provider ids are
 * synthetic.
 *
 * These tests deliberately live in a NEW file: the broader action suite is
 * owned by another lane. The behavior pinned here is narrow:
 * - unlock all re-derives the catalog immediately before writing, writes those
 *   routes, and records their exact hash; state stores no all route list;
 * - unlock subset re-validates the chosen routes immediately before writing,
 *   writes only the live chosen routes, and records the hash of that write;
 * - a catalog change between derive and write is respected, never written
 *   stale; zero live chosen routes fails closed with the prior state intact;
 * - status and list run the all-mode sync, which records the written hash;
 * - the action fingerprint is byte-compatible with the reconcile lane's row
 *   hash, so the next reconcile does not mistake our row for a foreign edit.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  LOCKED_MODEL_CHOICE,
  type ModelChoiceState,
  type ModelChoiceUpdatedBy,
} from "../src/core/model-choice.js";
import {
  modelChoiceSettingsHash,
  runModelChoiceAction,
  type ModelChoiceActionDeps,
  type ModelChoiceCatalogView,
  type ModelChoiceMode,
  type ModelChoiceModeAccessor,
  type ModelChoiceRouteLike,
} from "../src/core/model-choice-action.js";
import { hashRoutes } from "../src/core/model-choice-reconcile.js";

const ALPHA: ModelChoiceRouteLike = { provider: "synthetic-alpha", model: "model-one" };
const BETA: ModelChoiceRouteLike = { provider: "synthetic-beta", model: "model-two" };
const GAMMA: ModelChoiceRouteLike = { provider: "synthetic-gamma", model: "model-three" };

interface SetModeCall {
  readonly mode: ModelChoiceMode;
  readonly routes: readonly ModelChoiceRouteLike[];
  readonly actor: ModelChoiceUpdatedBy;
  readonly settingsHash?: string;
}

interface AccessorDouble {
  readonly accessor: ModelChoiceModeAccessor;
  readonly calls: SetModeCall[];
}

/** Exact tri-state mirror; the durable store and mutex are out of scope here. */
function accessorDouble(
  initialMode: ModelChoiceMode = "locked",
  initialRoutes: readonly ModelChoiceRouteLike[] = [],
  initialSettingsHash?: string,
): AccessorDouble {
  const initialState: ModelChoiceState =
    initialMode === "locked"
      ? { ...LOCKED_MODEL_CHOICE }
      : {
          mode: initialMode,
          routes: initialMode === "subset" ? [...initialRoutes] : [],
          updatedAt: "2026-11-30T00:00:00.000Z",
          updatedBy: "human",
          ...(initialSettingsHash === undefined
            ? {}
            : { settingsHash: initialSettingsHash }),
        };
  let state = initialState;
  const calls: SetModeCall[] = [];
  const accessor: ModelChoiceModeAccessor = {
    mode: () => state.mode,
    routes: () => [...state.routes],
    isUnlocked: () => state.mode !== "locked",
    state: () => state,
    refresh: async () => state,
    whenReady: async () => undefined,
    setMode: async (mode, routes, actor, settingsHash) => {
      calls.push({
        mode,
        routes: [...routes],
        actor,
        ...(settingsHash === undefined ? {} : { settingsHash }),
      });
      state = {
        mode,
        routes: mode === "subset" ? [...routes] : [],
        updatedAt: "2026-11-30T00:00:01.000Z",
        updatedBy: actor,
        ...(settingsHash === undefined ? {} : { settingsHash }),
      };
      return state;
    },
  };
  return { accessor, calls };
}

/** A catalog whose answer advances per read; the last answer repeats. */
function sequencedCatalog(
  views: readonly ModelChoiceCatalogView[],
): {
  readonly listRoutes: () => Promise<ModelChoiceCatalogView>;
  reads(): number;
} {
  let reads = 0;
  return {
    listRoutes: async () => {
      const view = views[Math.min(reads, views.length - 1)];
      reads += 1;
      return view!;
    },
    reads: () => reads,
  };
}

function listed(
  routes: readonly ModelChoiceRouteLike[],
): ModelChoiceCatalogView {
  return { kind: "listed", routes: [...routes] };
}

function deps(
  accessor: ModelChoiceModeAccessor,
  listRoutes: () => Promise<ModelChoiceCatalogView>,
  writeSettings: (routes: readonly ModelChoiceRouteLike[]) => Promise<void>,
): ModelChoiceActionDeps {
  return { accessor, listRoutes, writeSettings };
}

describe("model-choice unlock: all-mode write hash", () => {
  it("records the hash of exactly the routes it wrote, and state stores none", async () => {
    const double = accessorDouble();
    const catalogs = sequencedCatalog([listed([ALPHA, BETA])]);
    const written: Array<readonly ModelChoiceRouteLike[]> = [];
    const result = await runModelChoiceAction(
      "unlock",
      "human",
      deps(double.accessor, catalogs.listRoutes, async (routes) => {
        written.push(routes.map((route) => ({ ...route })));
      }),
    );

    assert.equal(result.ok, true);
    assert.equal(written.length, 1);
    const row = written[0]!;
    assert.deepEqual(row, [ALPHA, BETA]);
    const hash = modelChoiceSettingsHash(row);
    assert.equal(double.calls.length, 1);
    const call = double.calls[0]!;
    assert.equal(call.mode, "all");
    assert.deepEqual(call.routes, []);
    assert.equal(call.settingsHash, hash);
    assert.equal(double.accessor.state().settingsHash, hash);
    assert.deepEqual(double.accessor.state().routes, []);
    assert.deepEqual(double.accessor.routes(), []);
    assert.ok(
      catalogs.reads() >= 2,
      "unlock all must re-derive the catalog immediately before writing",
    );
  });

  it("respects a catalog change between derive and write and hashes the final row", async () => {
    const double = accessorDouble();
    const catalogs = sequencedCatalog([
      listed([ALPHA, BETA]),
      listed([BETA, GAMMA]),
    ]);
    const written: Array<readonly ModelChoiceRouteLike[]> = [];
    const result = await runModelChoiceAction(
      "unlock",
      "dispatcher",
      deps(double.accessor, catalogs.listRoutes, async (routes) => {
        written.push(routes.map((route) => ({ ...route })));
      }),
    );

    assert.equal(result.ok, true);
    assert.deepEqual(written, [[BETA, GAMMA]]);
    const hash = modelChoiceSettingsHash([BETA, GAMMA]);
    assert.equal(double.calls[0]?.settingsHash, hash);
    assert.equal(double.accessor.state().settingsHash, hash);
    assert.equal(double.accessor.mode(), "all");
    assert.deepEqual(double.accessor.state().routes, []);
    assert.notEqual(hash, modelChoiceSettingsHash([ALPHA, BETA]));
  });
});

describe("model-choice unlock: subset write hash", () => {
  it("records the hash of the written subset", async () => {
    const double = accessorDouble();
    const catalogs = sequencedCatalog([listed([ALPHA, BETA, GAMMA])]);
    const written: Array<readonly ModelChoiceRouteLike[]> = [];
    const result = await runModelChoiceAction(
      "unlock",
      "human",
      deps(double.accessor, catalogs.listRoutes, async (routes) => {
        written.push(routes.map((route) => ({ ...route })));
      }),
      { routes: [ALPHA, BETA] },
    );

    assert.equal(result.ok, true);
    assert.deepEqual(written, [[ALPHA, BETA]]);
    const hash = modelChoiceSettingsHash([ALPHA, BETA]);
    assert.equal(double.calls.length, 1);
    assert.equal(double.calls[0]?.mode, "subset");
    assert.deepEqual(double.calls[0]?.routes, [ALPHA, BETA]);
    assert.equal(double.calls[0]?.settingsHash, hash);
    assert.equal(double.accessor.state().settingsHash, hash);
    assert.deepEqual(double.accessor.routes(), [ALPHA, BETA]);
  });

  it("revalidates immediately before writing and writes only live chosen routes", async () => {
    const double = accessorDouble();
    const catalogs = sequencedCatalog([
      listed([ALPHA, BETA]),
      listed([ALPHA]),
    ]);
    const written: Array<readonly ModelChoiceRouteLike[]> = [];
    const result = await runModelChoiceAction(
      "unlock",
      "human",
      deps(double.accessor, catalogs.listRoutes, async (routes) => {
        written.push(routes.map((route) => ({ ...route })));
      }),
      { routes: [ALPHA, BETA] },
    );

    assert.equal(result.ok, true);
    assert.deepEqual(written, [[ALPHA]]);
    const writtenHash = modelChoiceSettingsHash([ALPHA]);
    assert.equal(double.calls.length, 1);
    assert.equal(double.calls[0]?.mode, "subset");
    assert.equal(double.calls[0]?.settingsHash, writtenHash);
    assert.notEqual(writtenHash, modelChoiceSettingsHash([ALPHA, BETA]));
    assert.deepEqual(
      double.calls[0]?.routes,
      [ALPHA, BETA],
      "the durable subset keeps the chosen routes the user validated",
    );
    assert.deepEqual(double.accessor.routes(), [ALPHA, BETA]);
    assert.equal(double.accessor.state().settingsHash, writtenHash);
    assert.ok(
      result.text.includes("live catalog changed during the unlock"),
      "the drop must be reported, never silent",
    );
    assert.ok(
      result.text.includes("state keeps all 2 chosen route(s)"),
      "the note must distinguish the live row from the durable chosen set",
    );
  });

  it("fails closed when no chosen route is live at write time, leaving prior state", async () => {
    const priorHash = modelChoiceSettingsHash([GAMMA]);
    const double = accessorDouble("subset", [GAMMA], priorHash);
    const catalogs = sequencedCatalog([
      listed([ALPHA, BETA]),
      listed([GAMMA]),
    ]);
    let wrote = false;
    const result = await runModelChoiceAction(
      "unlock",
      "human",
      deps(double.accessor, catalogs.listRoutes, async () => {
        wrote = true;
      }),
      { routes: [ALPHA, BETA] },
    );

    assert.equal(result.ok, false);
    assert.equal(wrote, false);
    assert.equal(double.calls.length, 0);
    assert.equal(double.accessor.mode(), "subset");
    assert.deepEqual(double.accessor.routes(), [GAMMA]);
    assert.equal(double.accessor.state().settingsHash, priorHash);
    assert.ok(
      result.text.includes("live catalog changed before the settings write"),
      "the refusal must name the write-time catalog change",
    );
    assert.ok(
      result.text.includes("None of the chosen route(s)"),
      "the refusal must say why nothing could be written",
    );
  });
});

describe("model-choice list/status: all-mode sync records the written hash", () => {
  for (const action of ["status", "list"] as const) {
    it(action + " syncs all mode and records the written hash", async () => {
      const double = accessorDouble("all", [], "stale-hash-from-an-older-row");
      const catalogs = sequencedCatalog([listed([ALPHA, BETA, GAMMA])]);
      const written: Array<readonly ModelChoiceRouteLike[]> = [];
      const result = await runModelChoiceAction(
        action,
        "dispatcher",
        deps(double.accessor, catalogs.listRoutes, async (routes) => {
          written.push(routes.map((route) => ({ ...route })));
        }),
      );

      assert.equal(result.ok, true);
      assert.deepEqual(written, [[ALPHA, BETA, GAMMA]]);
      const hash = modelChoiceSettingsHash([ALPHA, BETA, GAMMA]);
      assert.equal(double.accessor.state().settingsHash, hash);
      assert.notEqual(hash, "stale-hash-from-an-older-row");
      assert.equal(double.accessor.mode(), "all");
      assert.deepEqual(double.accessor.state().routes, []);
    });
  }
});

describe("model-choice settings hash: reconcile compatibility", () => {
  it("is the same fingerprint the reconcile lane compares", () => {
    const routes = [GAMMA, ALPHA, BETA];
    assert.equal(modelChoiceSettingsHash(routes), hashRoutes(routes));
    assert.equal(
      modelChoiceSettingsHash([ALPHA, BETA, ALPHA]),
      modelChoiceSettingsHash([BETA, ALPHA]),
      "duplicate and order variation must not change the row identity",
    );
  });
});
