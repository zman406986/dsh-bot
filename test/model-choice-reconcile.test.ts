/**
 * The pure model-choice reconciliation contract.
 *
 * Offline only: a fake synchronous accessor, a fake settings row, and a fake
 * live catalog. No DSH, no LLM, no filesystem. The tests pin the decisions a
 * startup/repair pass must produce after a crash, an external settings-page
 * edit, or a catalog change, including the fail-closed answers: a lock always
 * beats the row, an unlocked mode never sits over an empty row, a read failure
 * writes nothing, and an empty catalog never produces an enabled-empty
 * allowlist.
 *
 * Fixtures use synthetic provider ids only.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  hashRoutes,
  reconcileModelChoice,
  type ModelChoiceReconcileAccessor,
  type ModelChoiceReconcileCatalogView,
  type ModelChoiceReconcileDeps,
  type ModelChoiceReconcileMode,
  type ModelChoiceReconcileRoute,
  type ModelChoiceReconcileSettingsRow,
  type ModelChoiceReconcileState,
} from "../src/core/model-choice-reconcile.js";

const ALPHA: ModelChoiceReconcileRoute = { provider: "alpha", model: "a-1" };
const BETA: ModelChoiceReconcileRoute = { provider: "beta", model: "b-2" };
const GAMMA: ModelChoiceReconcileRoute = { provider: "gamma", model: "g-3" };
const DEAD: ModelChoiceReconcileRoute = { provider: "delta", model: "d-9" };

const TWO_ROUTES: readonly ModelChoiceReconcileRoute[] = [ALPHA, BETA];
const THREE_ROUTES: readonly ModelChoiceReconcileRoute[] = [
  ALPHA,
  BETA,
  GAMMA,
];

interface AccessorCall {
  readonly mode: ModelChoiceReconcileMode;
  readonly routes: readonly ModelChoiceReconcileRoute[];
  readonly updatedBy: string;
  readonly settingsHash?: string;
}

interface AccessorDouble {
  readonly accessor: ModelChoiceReconcileAccessor;
  readonly calls: AccessorCall[];
}

/** Hand-rolled accessor: exact mode/routes/state mirror and recorded writes. */
function accessorDouble(
  initial: ModelChoiceReconcileState,
): AccessorDouble {
  let current: ModelChoiceReconcileState = {
    mode: initial.mode,
    routes: [...initial.routes],
    ...(initial.settingsHash === undefined
      ? {}
      : { settingsHash: initial.settingsHash }),
  };
  const calls: AccessorCall[] = [];
  const accessor: ModelChoiceReconcileAccessor = {
    mode: () => current.mode,
    routes: () => [...current.routes],
    state: () => current,
    setMode: async (mode, routes, updatedBy, settingsHash) => {
      calls.push({
        mode,
        routes: [...routes],
        updatedBy,
        ...(settingsHash === undefined ? {} : { settingsHash }),
      });
      current = {
        mode,
        routes: mode === "subset" ? [...routes] : [],
        ...(settingsHash === undefined ? {} : { settingsHash }),
        updatedBy,
        updatedAt: "2026-11-30T00:00:00.000Z",
      };
      return current;
    },
  };
  return { accessor, calls };
}

function allState(settingsHash?: string): ModelChoiceReconcileState {
  return {
    mode: "all",
    routes: [],
    ...(settingsHash === undefined ? {} : { settingsHash }),
  };
}

function subsetState(
  routes: readonly ModelChoiceReconcileRoute[],
  settingsHash?: string,
): ModelChoiceReconcileState {
  return {
    mode: "subset",
    routes: [...routes],
    ...(settingsHash === undefined ? {} : { settingsHash }),
  };
}

interface SettingsDouble {
  readonly readSettings: () => Promise<
    ModelChoiceReconcileSettingsRow | undefined
  >;
  readonly writeSettings: (
    routes: readonly ModelChoiceReconcileRoute[],
  ) => Promise<void>;
  readonly writes: ModelChoiceReconcileRoute[][];
  readonly reads: number;
}

function settingsDouble(
  row: ModelChoiceReconcileSettingsRow | undefined,
  options: { readonly readError?: unknown } = {},
): SettingsDouble {
  const writes: ModelChoiceReconcileRoute[][] = [];
  let reads = 0;
  return {
    readSettings: async () => {
      reads += 1;
      if (options.readError !== undefined) throw options.readError;
      return row;
    },
    writeSettings: async (routes) => {
      writes.push(
        routes.map((route) => ({
          provider: route.provider,
          model: route.model,
        })),
      );
    },
    writes,
    get reads(): number {
      return reads;
    },
  };
}

interface CatalogDouble {
  readonly listRoutes: () => Promise<ModelChoiceReconcileCatalogView>;
  readonly calls: number;
}

function catalogDouble(
  view: ModelChoiceReconcileCatalogView,
  options: { readonly error?: unknown } = {},
): CatalogDouble {
  let calls = 0;
  return {
    listRoutes: async () => {
      calls += 1;
      if (options.error !== undefined) throw options.error;
      return view;
    },
    get calls(): number {
      return calls;
    },
  };
}

function depsOf(
  accessor: AccessorDouble,
  settings: SettingsDouble,
  catalog: CatalogDouble,
  extra: Partial<ModelChoiceReconcileDeps> = {},
): ModelChoiceReconcileDeps {
  return {
    accessor: accessor.accessor,
    readSettings: settings.readSettings,
    writeSettings: settings.writeSettings,
    listRoutes: catalog.listRoutes,
    ...extra,
  };
}

describe("hashRoutes", () => {
  it("is canonical: order and duplicates never change it", () => {
    const forward = hashRoutes([ALPHA, BETA, GAMMA]);
    assert.equal(forward, hashRoutes([GAMMA, ALPHA, BETA]));
    assert.equal(forward, hashRoutes([BETA, GAMMA, ALPHA, BETA]));
    assert.match(forward, /^[0-9a-f]{64}$/);

    // A different set is a different fingerprint.
    assert.notEqual(forward, hashRoutes(TWO_ROUTES));

    // Edge whitespace is normalized away before hashing.
    assert.equal(
      hashRoutes([{ provider: " alpha ", model: " a-1 " }]),
      hashRoutes([ALPHA]),
    );
  });
});

describe("reconcileModelChoice", () => {
  it("locked mode never reads or adopts the settings row", async () => {
    const accessor = accessorDouble({ mode: "locked", routes: [] });
    const settings = settingsDouble({ routes: THREE_ROUTES });
    const catalog = catalogDouble({ kind: "listed", routes: THREE_ROUTES });

    const outcome = await reconcileModelChoice(
      depsOf(accessor, settings, catalog),
    );

    assert.equal(outcome.decision, "locked");
    assert.equal(settings.reads, 0);
    assert.equal(settings.writes.length, 0);
    assert.equal(catalog.calls, 0);
    assert.deepEqual(accessor.calls, []);
  });

  it("relocks an unlocked mode over a missing or empty row", async () => {
    const rows: Array<ModelChoiceReconcileSettingsRow | undefined> = [
      undefined,
      { routes: [] },
    ];
    for (const mode of ["all", "subset"] as const) {
      for (const row of rows) {
        const accessor = accessorDouble(
          mode === "all"
            ? allState("stale-hash")
            : subsetState([ALPHA], "stale-hash"),
        );
        const settings = settingsDouble(row);
        const catalog = catalogDouble({ kind: "listed", routes: THREE_ROUTES });

        const outcome = await reconcileModelChoice(
          depsOf(accessor, settings, catalog),
        );

        assert.equal(outcome.decision, "relocked");
        assert.match(
          outcome.reason ?? "",
          row === undefined ? /missing/i : /empty/i,
        );
        assert.equal(settings.writes.length, 0);
        assert.equal(catalog.calls, 0);
        assert.deepEqual(accessor.calls, [
          { mode: "locked", routes: [], updatedBy: "system" },
        ]);
        assert.equal(accessor.accessor.mode(), "locked");
      }
    }
  });

  it("relocks over an invalid row instead of adopting it", async () => {
    const accessor = accessorDouble(allState("stale-hash"));
    const settings = settingsDouble({
      routes: [{ provider: "", model: "ghost-1" }],
    });
    const catalog = catalogDouble({ kind: "listed", routes: THREE_ROUTES });

    const outcome = await reconcileModelChoice(
      depsOf(accessor, settings, catalog),
    );

    assert.equal(outcome.decision, "relocked");
    assert.match(outcome.reason ?? "", /invalid/i);
    assert.equal(settings.writes.length, 0);
    assert.deepEqual(accessor.calls, [
      { mode: "locked", routes: [], updatedBy: "system" },
    ]);
  });

  it("all mode reprojects a changed live catalog and records the new hash", async () => {
    const accessor = accessorDouble(allState(hashRoutes(TWO_ROUTES)));
    const settings = settingsDouble({ routes: TWO_ROUTES });
    const catalog = catalogDouble({ kind: "listed", routes: THREE_ROUTES });

    const outcome = await reconcileModelChoice(
      depsOf(accessor, settings, catalog),
    );

    assert.equal(outcome.decision, "synced-all");
    assert.equal(outcome.reason, undefined);
    assert.equal(settings.writes.length, 1);
    assert.equal(settings.writes[0]?.length, 3);
    assert.deepEqual(settings.writes[0], THREE_ROUTES);
    assert.deepEqual(accessor.calls, [
      {
        mode: "all",
        routes: [],
        updatedBy: "system",
        settingsHash: hashRoutes(THREE_ROUTES),
      },
    ]);
    assert.equal(
      accessor.accessor.state().settingsHash,
      hashRoutes(THREE_ROUTES),
    );
    assert.equal(accessor.accessor.mode(), "all");
  });

  it("all mode writes only readable routes and names unreadable providers", async () => {
    const accessor = accessorDouble(allState(hashRoutes(TWO_ROUTES)));
    const settings = settingsDouble({ routes: TWO_ROUTES });
    const catalog = catalogDouble({
      kind: "listed",
      routes: TWO_ROUTES,
      unreadableProviders: ["gamma"],
    });

    const outcome = await reconcileModelChoice(
      depsOf(accessor, settings, catalog),
    );

    assert.equal(outcome.decision, "synced-all");
    assert.match(outcome.reason ?? "", /gamma/);
    assert.deepEqual(settings.writes, [TWO_ROUTES]);
    assert.deepEqual(accessor.calls, [
      {
        mode: "all",
        routes: [],
        updatedBy: "system",
        settingsHash: hashRoutes(TWO_ROUTES),
      },
    ]);
  });

  it("all mode adopts a mismatching row as a subset, never an all projection", async () => {
    const accessor = accessorDouble(allState(hashRoutes([DEAD])));
    const settings = settingsDouble({ routes: TWO_ROUTES });
    const catalog = catalogDouble({ kind: "listed", routes: THREE_ROUTES });

    const outcome = await reconcileModelChoice(
      depsOf(accessor, settings, catalog),
    );

    assert.equal(outcome.decision, "adopted-subset");
    assert.equal(settings.writes.length, 0);
    assert.equal(catalog.calls, 0);
    assert.deepEqual(accessor.calls, [
      {
        mode: "subset",
        routes: TWO_ROUTES,
        updatedBy: "system",
        settingsHash: hashRoutes(TWO_ROUTES),
      },
    ]);
    assert.deepEqual(accessor.accessor.routes(), TWO_ROUTES);
  });

  it("subset mode adopts a mismatching row as a new subset", async () => {
    const accessor = accessorDouble(
      subsetState([ALPHA], hashRoutes([ALPHA])),
    );
    const settings = settingsDouble({ routes: [BETA, GAMMA] });
    const catalog = catalogDouble({ kind: "listed", routes: THREE_ROUTES });

    const outcome = await reconcileModelChoice(
      depsOf(accessor, settings, catalog),
    );

    assert.equal(outcome.decision, "adopted-subset");
    assert.equal(settings.writes.length, 0);
    assert.equal(catalog.calls, 0);
    assert.deepEqual(accessor.calls, [
      {
        mode: "subset",
        routes: [BETA, GAMMA],
        updatedBy: "system",
        settingsHash: hashRoutes([BETA, GAMMA]),
      },
    ]);
    assert.deepEqual(accessor.accessor.routes(), [BETA, GAMMA]);
  });

  it("subset mode keeps a dead chosen route in state, projects only live routes", async () => {
    const chosen = [ALPHA, DEAD];
    const accessor = accessorDouble(
      subsetState(chosen, hashRoutes([ALPHA])),
    );
    const settings = settingsDouble({ routes: [ALPHA] });
    const catalog = catalogDouble({ kind: "listed", routes: THREE_ROUTES });

    const outcome = await reconcileModelChoice(
      depsOf(accessor, settings, catalog),
    );

    assert.equal(outcome.decision, "unchanged");
    assert.match(outcome.reason ?? "", /delta\/d-9/);
    assert.deepEqual(settings.writes, [[ALPHA]]);
    assert.deepEqual(accessor.calls, [
      {
        mode: "subset",
        routes: chosen,
        updatedBy: "system",
        settingsHash: hashRoutes([ALPHA]),
      },
    ]);
    assert.deepEqual(accessor.accessor.routes(), chosen);
  });

  it("a subset row edit keeps newly dead routes for marks on the next sync", async () => {
    const accessor = accessorDouble(
      subsetState([ALPHA], hashRoutes([ALPHA])),
    );
    const settings = settingsDouble({ routes: [BETA, DEAD] });
    const catalog = catalogDouble({ kind: "listed", routes: [BETA] });
    const deps = depsOf(accessor, settings, catalog);

    const adopted = await reconcileModelChoice(deps);
    assert.equal(adopted.decision, "adopted-subset");
    assert.equal(settings.writes.length, 0);
    assert.deepEqual(accessor.accessor.routes(), [BETA, DEAD]);
    assert.equal(
      accessor.accessor.state().settingsHash,
      hashRoutes([BETA, DEAD]),
    );

    const synced = await reconcileModelChoice(deps);
    assert.equal(synced.decision, "unchanged");
    assert.match(synced.reason ?? "", /delta\/d-9/);
    assert.deepEqual(settings.writes, [[BETA]]);
    assert.deepEqual(accessor.accessor.routes(), [BETA, DEAD]);
    assert.equal(
      accessor.accessor.state().settingsHash,
      hashRoutes([BETA]),
    );
  });

  it("subset mode relocks when every chosen route is dead", async () => {
    const projections: readonly (readonly ModelChoiceReconcileRoute[])[] = [
      THREE_ROUTES,
      [],
    ];
    for (const liveRoutes of projections) {
      const chosen = [DEAD];
      const accessor = accessorDouble(
        subsetState(chosen, hashRoutes(chosen)),
      );
      const settings = settingsDouble({ routes: chosen });
      const catalog = catalogDouble({ kind: "listed", routes: liveRoutes });

      let neutralWrites = 0;
      const outcome = await reconcileModelChoice(
        depsOf(accessor, settings, catalog, {
          writeNeutralSettings: async () => {
            neutralWrites += 1;
          },
        }),
      );

      assert.equal(outcome.decision, "relocked");
      assert.match(outcome.reason ?? "", /relocked/i);
      assert.deepEqual(accessor.calls, [
        { mode: "locked", routes: [], updatedBy: "system" },
      ]);
      assert.equal(accessor.accessor.mode(), "locked");
      // The settings row is never stamped enabled:true on a locked end state;
      // any row-backed relock narrows it to neutral instead.
      assert.equal(settings.writes.length, 0);
      assert.equal(neutralWrites, 1);
    }
  });

  it("read failures write nothing and leave the mode unchanged", async () => {
    const readFailure = accessorDouble(allState(hashRoutes(TWO_ROUTES)));
    const readFailureSettings = settingsDouble(undefined, {
      readError: new Error("settings store offline"),
    });
    const readFailureCatalog = catalogDouble({
      kind: "listed",
      routes: THREE_ROUTES,
    });

    const settingsOutcome = await reconcileModelChoice(
      depsOf(readFailure, readFailureSettings, readFailureCatalog),
    );
    assert.equal(settingsOutcome.decision, "error");
    assert.match(settingsOutcome.reason ?? "", /offline/);
    assert.equal(readFailureSettings.writes.length, 0);
    assert.equal(readFailureCatalog.calls, 0);
    assert.deepEqual(readFailure.calls, []);
    assert.equal(readFailure.accessor.mode(), "all");

    const catalogFailure = accessorDouble(allState(hashRoutes(TWO_ROUTES)));
    const catalogFailureSettings = settingsDouble({ routes: TWO_ROUTES });
    const catalogFailureCatalog = catalogDouble(
      { kind: "listed", routes: THREE_ROUTES },
      { error: new Error("catalog offline") },
    );

    const catalogOutcome = await reconcileModelChoice(
      depsOf(catalogFailure, catalogFailureSettings, catalogFailureCatalog),
    );
    assert.equal(catalogOutcome.decision, "error");
    assert.match(catalogOutcome.reason ?? "", /offline/);
    assert.equal(catalogFailureSettings.writes.length, 0);
    assert.deepEqual(catalogFailure.calls, []);
    assert.equal(catalogFailure.accessor.mode(), "all");
  });

  it("never writes an enabled-empty allowlist for an empty or unavailable catalog", async () => {
    const emptyCatalog = accessorDouble(allState(hashRoutes(TWO_ROUTES)));
    const emptySettings = settingsDouble({ routes: TWO_ROUTES });
    const emptyCatalogDouble = catalogDouble({
      kind: "listed",
      routes: [],
    });

    const emptyOutcome = await reconcileModelChoice(
      depsOf(emptyCatalog, emptySettings, emptyCatalogDouble),
    );
    assert.equal(emptyOutcome.decision, "unchanged");
    assert.match(emptyOutcome.reason ?? "", /no readable/i);
    assert.equal(emptySettings.writes.length, 0);
    assert.deepEqual(emptyCatalog.calls, []);

    const unavailableCatalog = accessorDouble(allState(hashRoutes(TWO_ROUTES)));
    const unavailableSettings = settingsDouble({ routes: TWO_ROUTES });
    const unavailableCatalogDouble = catalogDouble({
      kind: "unavailable",
      reason: "no model provider mounted",
    });

    const unavailableOutcome = await reconcileModelChoice(
      depsOf(
        unavailableCatalog,
        unavailableSettings,
        unavailableCatalogDouble,
      ),
    );
    assert.equal(unavailableOutcome.decision, "error");
    assert.match(unavailableOutcome.reason ?? "", /unavailable/);
    assert.equal(unavailableSettings.writes.length, 0);
    assert.deepEqual(unavailableCatalog.calls, []);
  });
});


describe("reconcileModelChoice settings healing", () => {
  it("locked mode heals an invalid existing row without adopting it", async () => {
    const accessor = accessorDouble({ mode: "locked", routes: [] });
    const settings = settingsDouble(undefined);
    let neutralWrites = 0;
    const outcome = await reconcileModelChoice(
      depsOf(accessor, settings, catalogDouble({ kind: "listed", routes: [] }), {
        inspectSettings: async () => ({
          kind: "invalid",
          detail: "enabled with an empty allowlist",
        }),
        writeNeutralSettings: async () => {
          neutralWrites += 1;
        },
      }),
    );

    assert.equal(outcome.decision, "locked");
    assert.equal(neutralWrites, 1);
    assert.equal(settings.reads, 0);
    assert.equal(settings.writes.length, 0);
    assert.equal(accessor.calls.length, 0);
  });

  it("unlocked invalid row is neutralized before the lock is persisted", async () => {
    const accessor = accessorDouble(allState(hashRoutes(THREE_ROUTES)));
    const settings = settingsDouble(undefined);
    const calls: string[] = [];
    let neutralWrites = 0;
    const outcome = await reconcileModelChoice(
      depsOf(accessor, settings, catalogDouble({ kind: "listed", routes: THREE_ROUTES }), {
        inspectSettings: async () => ({
          kind: "invalid",
          detail: "route at index 0 is malformed",
        }),
        writeNeutralSettings: async () => {
          calls.push("neutral");
          neutralWrites += 1;
        },
      }),
    );

    assert.equal(outcome.decision, "relocked");
    assert.equal(neutralWrites, 1);
    assert.equal(settings.writes.length, 0);
    assert.deepEqual(accessor.calls, [
      { mode: "locked", routes: [], updatedBy: "system" },
    ]);
  });

  it("an absent row relocks without creating a neutral row", async () => {
    const accessor = accessorDouble(allState(hashRoutes(THREE_ROUTES)));
    const settings = settingsDouble(undefined);
    let neutralWrites = 0;
    const outcome = await reconcileModelChoice(
      depsOf(accessor, settings, catalogDouble({ kind: "listed", routes: THREE_ROUTES }), {
        inspectSettings: async () => ({ kind: "absent" }),
        writeNeutralSettings: async () => {
          neutralWrites += 1;
        },
      }),
    );

    assert.equal(outcome.decision, "relocked");
    assert.equal(neutralWrites, 0);
    assert.equal(settings.writes.length, 0);
  });
});
