/**
 * The shared model-choice action (`status`, `list`, `unlock`, `lock`), the
 * tri-state access contract it codes against, the live all/subset projection
 * sync, the `model_choice` tool schema, and the `/model-choice` slash parsing.
 *
 * Offline only: fake mode-aware accessors, fake catalogs, fake settings
 * writers. No DSH, no LLM, no filesystem. The catalog/settings seams are
 * exactly the two the adapter owns, so these tests pin the CONTRACT the live
 * wiring must satisfy: an unlock flips only after the awaited settings write,
 * every failed write leaves the prior mode untouched, and an all-mode sync can
 * never overwrite a subset.
 *
 * Fixtures use synthetic provider ids only.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { FakeDshHost } from "../src/core/fake-host.js";
import { createMultitask } from "../src/core/multitask.js";
import {
  LOCKED_MODEL_CHOICE,
  type ModelChoiceState,
  type ModelChoiceUpdatedBy,
} from "../src/core/model-choice.js";
import {
  MODEL_CHOICE_ACTIONS,
  MODEL_CHOICE_USAGE,
  formatModelChoiceList,
  formatModelChoiceStatus,
  normalizeModelChoiceRoutes,
  modelChoiceSettingsHash,
  parseModelChoiceAction,
  runModelChoiceAction,
  syncAllModeIfActive,
  syncSubsetIfActive,
  type ModelChoiceActionDeps,
  type ModelChoiceActionResult,
  type ModelChoiceMode,
  type ModelChoiceModeAccessor,
  type ModelChoiceRouteLike,
} from "../src/core/model-choice-action.js";
import {
  ModelChoiceSettingsUnavailableError,
  isModelChoiceSettingsUnavailable,
  writeSubagentModelSelectionSettings,
} from "../src/adapter/model-choice-settings.js";
import {
  MODEL_CHOICE_TOOL,
  TOOL_DESCRIPTIONS,
  TOOL_DESCRIPTIONS_ZH,
} from "../src/core/policy/prompts.js";
import {
  createDispatcherTools,
  toToolParametersSchema,
  type DispatcherToolDef,
} from "../src/core/tools.js";
import {
  MODEL_CHOICE_COMMAND,
  createModelChoiceCommand,
  registerModelChoiceCommand,
} from "../src/adapter/model-choice-command.js";
import type {
  AdapterContext,
  AgentLike,
  CommandDefinitionLike,
} from "../src/adapter/cordis-dsh-host.js";

const ROUTES: readonly ModelChoiceRouteLike[] = [
  { provider: "alpha", model: "a-1" },
  { provider: "beta", model: "b-2" },
];

const THREE_ROUTES: readonly ModelChoiceRouteLike[] = [
  { provider: "alpha", model: "a-1" },
  { provider: "beta", model: "b-2" },
  { provider: "gamma", model: "g-3" },
];

const DEAD_ROUTE: ModelChoiceRouteLike = { provider: "delta", model: "d-9" };

interface AccessorCall {
  readonly mode: ModelChoiceMode;
  readonly routes: readonly ModelChoiceRouteLike[];
  readonly actor: ModelChoiceUpdatedBy;
  readonly settingsHash?: string;
}

interface AccessorDouble {
  readonly accessor: ModelChoiceModeAccessor;
  readonly calls: AccessorCall[];
  failWritesWith(error: unknown): void;
  /** Test-only drift hook: change the mirror without recording an action. */
  force(mode: ModelChoiceMode, routes?: readonly ModelChoiceRouteLike[]): void;
}

/**
 * Hand-rolled tri-state accessor: the durable store and mutex semantics are
 * out of scope for these units, but the mode/routes/state mirror is exact.
 */
function accessorDouble(
  initialMode: ModelChoiceMode = "locked",
  initialRoutes: readonly ModelChoiceRouteLike[] = [],
  initialSettingsHash?: string,
): AccessorDouble {
  let state: ModelChoiceState =
    initialMode === "locked"
      ? { ...LOCKED_MODEL_CHOICE }
      : {
          mode: initialMode,
          routes: initialMode === "subset" ? [...initialRoutes] : [],
          updatedAt: "2026-11-01T00:00:00.000Z",
          updatedBy: "human",
          ...(initialSettingsHash === undefined
            ? {}
            : { settingsHash: initialSettingsHash }),
        };
  let mode = initialMode;
  let routes = initialMode === "subset" ? [...initialRoutes] : [];
  let writeError: unknown;
  let settingsHash: string | undefined = initialSettingsHash;
  const calls: AccessorCall[] = [];
  const accessor: ModelChoiceModeAccessor = {
    mode: () => mode,
    routes: () => [...routes],
    isUnlocked: () => mode !== "locked",
    state: () => state,
    refresh: async () => state,
    whenReady: async () => undefined,
    setMode: async (nextMode, nextRoutes, actor, nextHash) => {
      calls.push({
        mode: nextMode,
        routes: [...nextRoutes],
        actor,
        ...(nextHash === undefined ? {} : { settingsHash: nextHash }),
      });
      if (writeError !== undefined) throw writeError;
      mode = nextMode;
      routes = nextMode === "subset" ? [...nextRoutes] : [];
      settingsHash = nextHash;
      state = {
        mode: nextMode,
        routes: nextMode === "subset" ? [...nextRoutes] : [],
        updatedAt: "2026-11-02T00:00:00.000Z",
        updatedBy: actor,
        ...(settingsHash === undefined ? {} : { settingsHash }),
      };
      return state;
    },
  };
  return {
    accessor,
    calls,
    failWritesWith(error: unknown): void {
      writeError = error;
    },
    force(nextMode, nextRoutes = []): void {
      mode = nextMode;
      routes = nextMode === "subset" ? [...nextRoutes] : [];
      settingsHash = undefined;
      state = {
        mode: nextMode,
        routes: nextMode === "subset" ? [...nextRoutes] : [],
        updatedAt: "2026-11-01T00:00:00.000Z",
        updatedBy: "human",
      };
    },
  };
}

/** Deps with a listed catalog; individual tests override one seam at a time. */
function deps(
  accessor: ModelChoiceModeAccessor,
  overrides?: Partial<ModelChoiceActionDeps>,
): ModelChoiceActionDeps {
  return {
    accessor,
    listRoutes: async () => ({ kind: "listed", routes: ROUTES }),
    writeSettings: async () => {},
    ...overrides,
  };
}

describe("model_choice action: status", () => {
  it("locked: names the lock, the durable row, and the exact next step", async () => {
    const { accessor } = accessorDouble();
    const result = await runModelChoiceAction("status", "dispatcher", {
      accessor,
    });
    assert.equal(result.ok, true);
    assert.equal(result.unlocked, false);
    assert.ok(result.text.includes("LOCKED"));
    assert.ok(result.text.includes("profile-wide, durable"));
    assert.ok(result.text.includes("0 route(s) unlocked"));
    assert.ok(result.text.includes("Next step: run list"));
    assert.ok(result.text.includes("unlock"));
  });

  it("reads the durable row first, so a chat with no activation is not stale", async () => {
    // A plain chat that never activated a dispatcher has a cold mirror. Status
    // must refresh; a mirrored lock would misreport an unlocked profile.
    let mode: ModelChoiceMode = "locked";
    let state: ModelChoiceState = { ...LOCKED_MODEL_CHOICE };
    const durable: ModelChoiceState = {
      mode: "all",
      routes: [],
      updatedAt: "2026-11-03T00:00:00.000Z",
      updatedBy: "human",
    };
    const cold: ModelChoiceModeAccessor = {
      mode: () => mode,
      routes: () => [],
      isUnlocked: () => mode !== "locked",
      state: () => state,
      refresh: async () => {
        mode = "all";
        state = durable;
        return durable;
      },
      whenReady: async () => undefined,
      setMode: async () => {
        throw new Error("status must not write");
      },
    };
    const result = await runModelChoiceAction("status", "human", {
      accessor: cold,
    });
    assert.equal(result.unlocked, true);
    assert.ok(result.text.includes("UNLOCKED in ALL mode"));
  });

  it("unlocked all mode: reports the count, audit fields and relock step", async () => {
    const { accessor } = accessorDouble(
      "all",
      [],
      modelChoiceSettingsHash(THREE_ROUTES),
    );
    const result = await runModelChoiceAction(
      "status",
      "human",
      deps(accessor, {
        listRoutes: async () => ({ kind: "listed", routes: THREE_ROUTES }),
      }),
    );
    assert.equal(result.ok, true);
    assert.equal(result.unlocked, true);
    assert.ok(result.text.includes("UNLOCKED in ALL mode"));
    assert.ok(result.text.includes("3 route(s) unlocked"));
    assert.ok(result.text.includes("Last changed by the human"));
    assert.ok(result.text.includes("2026-11-01T00:00:00.000Z"));
    assert.ok(result.text.includes("run lock to relock"));
  });

  it("subset: shows mode, chosen routes, count, and missing chosen routes", async () => {
    const double = accessorDouble(
      "subset",
      THREE_ROUTES,
      modelChoiceSettingsHash(THREE_ROUTES),
    );
    const result = await runModelChoiceAction(
      "status",
      "human",
      deps(double.accessor, {
        listRoutes: async () => ({ kind: "listed", routes: ROUTES }),
      }),
    );
    assert.equal(result.ok, true);
    assert.ok(result.text.includes("UNLOCKED in SUBSET mode"));
    assert.ok(result.text.includes("2 of 3 chosen route(s) unlocked"));
    assert.ok(result.text.includes("Chosen: alpha/a-1, beta/b-2, gamma/g-3"));
    assert.ok(result.text.includes("Missing from the live catalog: gamma/g-3"));
    assert.ok(result.text.includes("Last changed by the human"));
    // The state keeps all three chosen routes even though only two are live.
    assert.deepEqual(double.accessor.routes(), THREE_ROUTES);
  });

  it("settings-unavailable sync is a visible warning, not a status failure", async () => {
    const double = accessorDouble("all");
    const result = await runModelChoiceAction("status", "human", {
      accessor: double.accessor,
      listRoutes: async () => ({ kind: "listed", routes: THREE_ROUTES }),
    });
    assert.equal(result.ok, true);
    assert.equal(result.unlocked, true);
    assert.ok(result.text.includes("Warning:"));
    assert.ok(result.text.includes("settings service is not mounted"));
    assert.ok(result.text.includes("3 route(s) unlocked"));
  });
});

describe("model_choice action: list", () => {
  const inherited = (): ModelChoiceRouteLike => ({ provider: "alpha", model: "a-1" });

  it("locked: marks every route [locked] and the inherited one separately", async () => {
    const { accessor } = accessorDouble();
    const result = await runModelChoiceAction(
      "list",
      "dispatcher",
      deps(accessor, { inheritedRoute: inherited }),
    );
    assert.equal(result.ok, true);
    assert.equal(result.unlocked, false);
    assert.ok(result.text.includes("- alpha/a-1  [locked]  [inherited route]"));
    assert.ok(result.text.includes("- beta/b-2  [locked]"));
    assert.ok(result.text.includes("(2)"));
    assert.ok(result.text.includes("currently LOCKED"));
  });

  it("all mode: marks every catalog route [unlocked]", async () => {
    const { accessor } = accessorDouble("all");
    const result = await runModelChoiceAction("list", "human", deps(accessor));
    assert.equal(result.ok, true);
    assert.ok(result.text.includes("- alpha/a-1  [unlocked]"));
    assert.ok(result.text.includes("- beta/b-2  [unlocked]"));
    assert.ok(!result.text.includes("[locked]"));
    assert.ok(result.text.includes("currently UNLOCKED in ALL mode"));
  });

  it("subset: marks membership and reports stored routes absent from the catalog", async () => {
    const double = accessorDouble("subset", THREE_ROUTES);
    const result = await runModelChoiceAction("list", "human", deps(double.accessor));
    assert.equal(result.ok, true);
    assert.ok(result.text.includes("- alpha/a-1  [unlocked]"));
    assert.ok(result.text.includes("- beta/b-2  [unlocked]"));
    assert.ok(
      result.text.includes(
        "Chosen routes not in the live catalog (still kept in the subset, not unlocked):",
      ),
    );
    assert.ok(result.text.includes("- gamma/g-3"));
    assert.ok(result.text.includes("currently UNLOCKED in SUBSET mode"));
  });

  it("reports an unavailable catalog without inventing any model", async () => {
    const { accessor } = accessorDouble();
    const result = await runModelChoiceAction(
      "list",
      "human",
      deps(accessor, { listRoutes: async () => ({ kind: "unavailable" }) }),
    );
    assert.equal(result.ok, false);
    assert.ok(result.text.includes("model catalog is unavailable"));
    assert.ok(result.text.includes("no model was invented"));
    for (const route of ROUTES) {
      assert.ok(!result.text.includes(`${route.provider}/${route.model}`));
    }
  });

  it("names providers whose model list could not be read", async () => {
    const { accessor } = accessorDouble();
    const result = await runModelChoiceAction(
      "list",
      "human",
      deps(accessor, {
        listRoutes: async () => ({
          kind: "listed",
          routes: ROUTES,
          unreadableProviders: ["gamma"],
        }),
      }),
    );
    assert.equal(result.ok, true);
    assert.ok(result.text.includes("gamma"));
    assert.ok(result.text.includes("nothing was invented"));
  });

  it("carries the catalog failure text when the read throws", async () => {
    const { accessor } = accessorDouble();
    const result = await runModelChoiceAction(
      "list",
      "human",
      deps(accessor, {
        listRoutes: async () => {
          throw new Error("catalog exploded");
        },
      }),
    );
    assert.equal(result.ok, false);
    assert.equal(result.failure, "catalog exploded");
    assert.ok(result.text.includes("catalog exploded"));
    assert.ok(result.text.includes("nothing was invented"));
  });

  it("never claims the inherited route is listed when it is absent", async () => {
    const { accessor } = accessorDouble();
    const result = await runModelChoiceAction(
      "list",
      "human",
      deps(accessor, {
        inheritedRoute: () => DEAD_ROUTE,
      }),
    );
    assert.ok(result.text.includes("delta/d-9 is not in this listing"));
  });
});

describe("model_choice action: unlock (all mode)", () => {
  it("derives every route, writes settings, THEN flips all mode; no list in state", async () => {
    const double = accessorDouble();
    const written: Array<readonly ModelChoiceRouteLike[]> = [];
    let modeAtWrite: ModelChoiceMode | undefined;
    const result = await runModelChoiceAction(
      "unlock",
      "dispatcher",
      deps(double.accessor, {
        listRoutes: async () => ({ kind: "listed", routes: THREE_ROUTES }),
        writeSettings: async (routes) => {
          written.push(routes);
          // The accessor must still be locked while the write is in flight.
          modeAtWrite = double.accessor.mode();
        },
      }),
    );
    assert.equal(result.ok, true);
    assert.equal(result.unlocked, true);
    assert.equal(modeAtWrite, "locked");
    assert.deepEqual(written, [THREE_ROUTES]);
    assert.deepEqual(double.calls, [
      {
        mode: "all",
        routes: [],
        actor: "dispatcher",
        settingsHash: modelChoiceSettingsHash(THREE_ROUTES),
      },
    ]);
    assert.equal(double.accessor.mode(), "all");
    assert.deepEqual(double.accessor.routes(), []);
    assert.ok(
      result.text.includes("NEW top-level sessions"),
      "new session scope missing",
    );
    assert.ok(
      result.text.includes("frozen DSH allowlist may stay narrow"),
      "frozen current session rule missing",
    );
    assert.ok(result.text.includes("spawn_dispatcher"));
    assert.ok(result.text.includes("open a new chat"));
  });

  it("settings write failure: stays locked, exact error, no accessor write", async () => {
    const double = accessorDouble();
    const result = await runModelChoiceAction(
      "unlock",
      "human",
      deps(double.accessor, {
        writeSettings: async () => {
          throw new Error(
            'No configurable plugin entry "subagent-model-selection-settings"',
          );
        },
      }),
    );
    assert.equal(result.ok, false);
    assert.equal(result.unlocked, false);
    assert.equal(double.calls.length, 0);
    assert.ok(result.text.includes("still LOCKED"));
    assert.ok(result.text.includes("No configurable plugin entry"));
    assert.ok(result.text.includes("Nothing was unlocked"));
    assert.ok(result.text.includes("run unlock again"));
  });

  it("absent settings seam: refuses rather than writing nothing silently", async () => {
    const double = accessorDouble();
    const result = await runModelChoiceAction("unlock", "human", {
      accessor: double.accessor,
      listRoutes: async () => ({ kind: "listed", routes: ROUTES }),
    });
    assert.equal(result.ok, false);
    assert.equal(result.unlocked, false);
    assert.equal(double.calls.length, 0);
    assert.ok(result.text.includes("No settings writer is wired"));
  });

  it("unavailable catalog: stays locked, nothing written", async () => {
    const double = accessorDouble();
    let wrote = false;
    const result = await runModelChoiceAction(
      "unlock",
      "human",
      deps(double.accessor, {
        listRoutes: async () => ({ kind: "unavailable" }),
        writeSettings: async () => {
          wrote = true;
        },
      }),
    );
    assert.equal(result.ok, false);
    assert.equal(double.calls.length, 0);
    assert.equal(wrote, false);
    assert.ok(result.text.includes("model catalog could not be read"));
    assert.ok(result.text.includes("run unlock again"));
  });

  it("zero readable routes: error, no write, prior all-mode row/state kept", async () => {
    const double = accessorDouble("all");
    let wrote = false;
    const result = await runModelChoiceAction(
      "unlock",
      "human",
      deps(double.accessor, {
        listRoutes: async () => ({ kind: "listed", routes: [] }),
        writeSettings: async () => {
          wrote = true;
        },
      }),
    );
    assert.equal(result.ok, false);
    assert.equal(wrote, false);
    assert.equal(double.calls.length, 0);
    assert.equal(double.accessor.mode(), "all");
    assert.ok(result.text.includes("no readable provider/model routes"));
  });

  it("partial catalog: writes readable routes and names unreadable providers", async () => {
    const double = accessorDouble();
    const written: Array<readonly ModelChoiceRouteLike[]> = [];
    const result = await runModelChoiceAction(
      "unlock",
      "human",
      deps(double.accessor, {
        listRoutes: async () => ({
          kind: "listed",
          routes: [ROUTES[0]!],
          unreadableProviders: ["beta"],
        }),
        writeSettings: async (routes) => {
          written.push(routes);
        },
      }),
    );
    assert.equal(result.ok, true);
    assert.equal(double.accessor.mode(), "all");
    assert.deepEqual(written, [[ROUTES[0]!]]);
    assert.ok(result.text.includes("beta"));
    assert.ok(result.text.includes("could not be read"));
  });

  it("malformed catalog route: refuses by name, stays locked", async () => {
    const double = accessorDouble();
    let wrote = false;
    const result = await runModelChoiceAction(
      "unlock",
      "human",
      deps(double.accessor, {
        listRoutes: async () => ({
          kind: "listed",
          routes: [{ provider: "", model: "m-1" }],
        }),
        writeSettings: async () => {
          wrote = true;
        },
      }),
    );
    assert.equal(result.ok, false);
    assert.equal(wrote, false);
    assert.ok(result.text.includes("malformed"));
  });

  it("duplicate routes are collapsed before the allowlist is written", async () => {
    const double = accessorDouble();
    const written: Array<readonly ModelChoiceRouteLike[]> = [];
    const result = await runModelChoiceAction(
      "unlock",
      "human",
      deps(double.accessor, {
        listRoutes: async () => ({
          kind: "listed",
          routes: [ROUTES[0]!, ROUTES[0]!, ROUTES[1]!],
        }),
        writeSettings: async (routes) => {
          written.push(routes);
        },
      }),
    );
    assert.equal(result.ok, true);
    assert.equal(written[0]?.length, 2);
    assert.ok(result.text.includes("collapsed 1 duplicate"));
  });

  it("settings landed but the mode row failed: reports the partial state", async () => {
    const double = accessorDouble();
    double.failWritesWith(new Error("row store is closed"));
    const result = await runModelChoiceAction(
      "unlock",
      "human",
      deps(double.accessor),
    );
    assert.equal(result.ok, false);
    assert.equal(result.unlocked, false);
    assert.ok(result.text.includes("now allows 2 route(s)"));
    assert.ok(result.text.includes("row store is closed"));
    assert.ok(result.text.includes("still reads LOCKED"));
  });
});

describe("model_choice action: unlock (subset mode)", () => {
  it("writes exactly the chosen routes and sets subset with exactly those routes", async () => {
    const double = accessorDouble();
    const written: Array<readonly ModelChoiceRouteLike[]> = [];
    const result = await runModelChoiceAction(
      "unlock",
      "human",
      deps(double.accessor, {
        listRoutes: async () => ({ kind: "listed", routes: THREE_ROUTES }),
        writeSettings: async (routes) => {
          written.push(routes);
        },
      }),
      { routes: THREE_ROUTES },
    );
    assert.equal(result.ok, true);
    assert.deepEqual(written, [THREE_ROUTES]);
    assert.deepEqual(double.calls, [
      {
        mode: "subset",
        routes: THREE_ROUTES,
        actor: "human",
        settingsHash: modelChoiceSettingsHash(THREE_ROUTES),
      },
    ]);
    assert.equal(double.accessor.mode(), "subset");
    assert.deepEqual(double.accessor.routes(), THREE_ROUTES);
    assert.ok(result.text.includes("UNLOCKED in SUBSET mode"));
    assert.ok(result.text.includes("exactly 3 chosen route(s)"));
  });

  it("canonicalizes case-insensitively to the live catalog spelling", async () => {
    const double = accessorDouble();
    const written: Array<readonly ModelChoiceRouteLike[]> = [];
    await runModelChoiceAction(
      "unlock",
      "human",
      deps(double.accessor, {
        listRoutes: async () => ({ kind: "listed", routes: THREE_ROUTES }),
        writeSettings: async (routes) => {
          written.push(routes);
        },
      }),
      { routes: [{ provider: " ALPHA ", model: "A-1" }] },
    );
    assert.deepEqual(written, [[{ provider: "alpha", model: "a-1" }]]);
    assert.deepEqual(double.accessor.routes(), [
      { provider: "alpha", model: "a-1" },
    ]);
  });

  it("explicit empty array: error and no writes", async () => {
    const double = accessorDouble("subset", [ROUTES[0]!]);
    let wrote = false;
    const result = await runModelChoiceAction(
      "unlock",
      "human",
      deps(double.accessor, {
        writeSettings: async () => {
          wrote = true;
        },
      }),
      { routes: [] },
    );
    assert.equal(result.ok, false);
    assert.equal(wrote, false);
    assert.equal(double.calls.length, 0);
    assert.equal(double.accessor.mode(), "subset");
    assert.ok(result.text.includes("empty"));
  });

  it("unknown route: names it and the valid provider/model shape, no writes", async () => {
    const double = accessorDouble();
    let wrote = false;
    const result = await runModelChoiceAction(
      "unlock",
      "human",
      deps(double.accessor, {
        writeSettings: async () => {
          wrote = true;
        },
      }),
      { routes: [ROUTES[0]!, DEAD_ROUTE] },
    );
    assert.equal(result.ok, false);
    assert.equal(wrote, false);
    assert.equal(double.calls.length, 0);
    assert.ok(result.text.includes("delta/d-9"));
    assert.ok(result.text.includes("provider/model"));
    assert.ok(result.text.includes("alpha/a-1"));
  });

  it("partial catalog: a chosen route owned by an unreadable provider fails closed", async () => {
    const double = accessorDouble();
    let wrote = false;
    const result = await runModelChoiceAction(
      "unlock",
      "human",
      deps(double.accessor, {
        listRoutes: async () => ({
          kind: "listed",
          routes: [ROUTES[0]!],
          unreadableProviders: ["beta"],
        }),
        writeSettings: async () => {
          wrote = true;
        },
      }),
      { routes: [ROUTES[1]!] },
    );
    assert.equal(result.ok, false);
    assert.equal(wrote, false);
    assert.equal(double.calls.length, 0);
    assert.ok(result.text.includes("beta"));
    assert.ok(result.text.includes("cannot be verified"));
  });

  it("settings failure leaves the prior subset state untouched, exact error", async () => {
    const double = accessorDouble("subset", [ROUTES[0]!]);
    const result = await runModelChoiceAction(
      "unlock",
      "human",
      deps(double.accessor, {
        listRoutes: async () => ({ kind: "listed", routes: THREE_ROUTES }),
        writeSettings: async () => {
          throw new Error("settings write refused");
        },
      }),
      { routes: THREE_ROUTES },
    );
    assert.equal(result.ok, false);
    assert.equal(double.calls.length, 0);
    assert.equal(double.accessor.mode(), "subset");
    assert.deepEqual(double.accessor.routes(), [ROUTES[0]!]);
    assert.ok(result.text.includes("still UNLOCKED in SUBSET mode"));
    assert.ok(result.text.includes("settings write refused"));
    assert.ok(result.text.includes("Nothing was unlocked"));
  });
});

describe("model_choice action: lock", () => {
  it("sets locked mode, names the durable rule, and leaves settings alone", async () => {
    const double = accessorDouble("all");
    let wrote = false;
    const result = await runModelChoiceAction(
      "lock",
      "human",
      deps(double.accessor, {
        writeSettings: async () => {
          wrote = true;
        },
      }),
    );
    assert.equal(result.ok, true);
    assert.equal(result.unlocked, false);
    assert.equal(wrote, false);
    assert.deepEqual(double.calls, [
      { mode: "locked", routes: [], actor: "human" },
    ]);
    assert.ok(result.text.includes("LOCKED"));
    assert.ok(result.text.includes("profile-wide durable state"));
    assert.ok(result.text.includes("restart reads it again"));
    assert.ok(result.text.includes("all-model list stays available"));
    assert.ok(result.text.includes("DSH settings entry is NOT cleared"));
    assert.ok(
      !result.text.includes("will no longer receive a model allowlist"),
      "locking does not disable the DSH settings entry",
    );
  });

  it("a failed lock write leaves the unlock in place and says so", async () => {
    const double = accessorDouble("all");
    double.failWritesWith(new Error("write refused"));
    const result = await runModelChoiceAction(
      "lock",
      "dispatcher",
      deps(double.accessor),
    );
    assert.equal(result.ok, false);
    assert.equal(result.unlocked, true);
    assert.ok(result.text.includes("NOT relocked"));
    assert.ok(result.text.includes("write refused"));
    assert.ok(result.text.includes("retry lock"));
  });
});

describe("live projection sync: all mode", () => {
  it("resyncs 2 live routes to 3 after the catalog changes, never touching subset", async () => {
    const double = accessorDouble(
      "all",
      [],
      modelChoiceSettingsHash(ROUTES),
    );
    const writes: Array<readonly ModelChoiceRouteLike[]> = [];
    let catalog: readonly ModelChoiceRouteLike[] = ROUTES;
    const seams = deps(double.accessor, {
      listRoutes: async () => ({ kind: "listed", routes: catalog }),
      writeSettings: async (routes) => {
        writes.push(routes);
      },
    });
    const first = await syncAllModeIfActive(seams);
    assert.deepEqual(first, { synced: true });
    assert.equal(writes.length, 1);
    assert.equal(writes[0]?.length, 2);
    // The row already matches the seeded hash: no state write on a no-op.
    assert.equal(double.calls.length, 0);

    catalog = THREE_ROUTES;
    const second = await syncAllModeIfActive(seams);
    assert.equal(second.synced, true);
    assert.equal(writes.length, 2);
    assert.equal(writes[1]?.length, 3);
    assert.deepEqual(writes[1], THREE_ROUTES);
    assert.equal(double.accessor.mode(), "all");
    assert.deepEqual(double.accessor.routes(), []);
    assert.equal(double.calls.length, 1);
    assert.deepEqual(double.calls[0], {
      mode: "all",
      routes: [],
      actor: "dispatcher",
      settingsHash: modelChoiceSettingsHash(THREE_ROUTES),
    });
    assert.equal(
      double.accessor.state().settingsHash,
      modelChoiceSettingsHash(THREE_ROUTES),
    );
  });

  it("never writes while the stored mode is subset", async () => {
    const double = accessorDouble("subset", [ROUTES[0]!]);
    let wrote = false;
    const result = await syncAllModeIfActive(
      deps(double.accessor, {
        listRoutes: async () => ({ kind: "listed", routes: THREE_ROUTES }),
        writeSettings: async () => {
          wrote = true;
        },
      }),
    );
    assert.equal(result.synced, false);
    assert.ok(result.reason?.includes("mode is subset"));
    assert.equal(wrote, false);
    assert.equal(double.accessor.mode(), "subset");
    assert.deepEqual(double.accessor.routes(), [ROUTES[0]!]);
  });

  it("aborts when the mode changes to subset during the catalog read", async () => {
    const double = accessorDouble("all");
    let wrote = false;
    const result = await syncAllModeIfActive(
      deps(double.accessor, {
        listRoutes: async () => {
          double.force("subset", [ROUTES[0]!]);
          return { kind: "listed", routes: THREE_ROUTES };
        },
        writeSettings: async () => {
          wrote = true;
        },
      }),
    );
    assert.equal(result.synced, false);
    assert.ok(result.reason?.includes("changed to subset"));
    assert.equal(wrote, false);
    assert.equal(double.accessor.mode(), "subset");
    assert.deepEqual(double.accessor.routes(), [ROUTES[0]!]);
  });

  it("settings absence is a short reason, never a throw", async () => {
    const double = accessorDouble("all");
    const result = await syncAllModeIfActive({
      accessor: double.accessor,
      listRoutes: async () => ({ kind: "listed", routes: ROUTES }),
    });
    assert.equal(result.synced, false);
    assert.ok(result.reason?.includes("settings service is not mounted"));
  });

  it("unavailable or zero-readable catalog: no write", async () => {
    const double = accessorDouble("all");
    let wrote = false;
    const seams = (view: "unavailable" | "empty"): ModelChoiceActionDeps =>
      deps(double.accessor, {
        listRoutes: async () =>
          view === "unavailable"
            ? { kind: "unavailable" }
            : { kind: "listed", routes: [] },
        writeSettings: async () => {
          wrote = true;
        },
      });
    const unavailable = await syncAllModeIfActive(seams("unavailable"));
    assert.equal(unavailable.synced, false);
    const empty = await syncAllModeIfActive(seams("empty"));
    assert.equal(empty.synced, false);
    assert.ok(empty.reason?.includes("no readable provider/model routes"));
    assert.equal(wrote, false);
  });

  it("partial catalog: writes readable routes and names unreadable providers", async () => {
    const double = accessorDouble("all");
    const writes: Array<readonly ModelChoiceRouteLike[]> = [];
    const result = await syncAllModeIfActive(
      deps(double.accessor, {
        listRoutes: async () => ({
          kind: "listed",
          routes: [ROUTES[0]!],
          unreadableProviders: ["beta"],
        }),
        writeSettings: async (routes) => {
          writes.push(routes);
        },
      }),
    );
    assert.equal(result.synced, true);
    assert.ok(result.reason?.includes("beta"));
    assert.deepEqual(writes, [[ROUTES[0]!]]);
  });
});

describe("live projection sync: subset drift", () => {
  it("writes only live chosen routes while state keeps the missing one", async () => {
    const double = accessorDouble(
      "subset",
      THREE_ROUTES,
      modelChoiceSettingsHash(THREE_ROUTES),
    );
    const writes: Array<readonly ModelChoiceRouteLike[]> = [];
    const result = await syncSubsetIfActive(
      deps(double.accessor, {
        listRoutes: async () => ({ kind: "listed", routes: ROUTES }),
        writeSettings: async (routes) => {
          writes.push(routes);
        },
      }),
      "dispatcher",
    );
    assert.equal(result.synced, true);
    assert.ok(result.reason?.includes("gamma/g-3"));
    assert.deepEqual(writes, [ROUTES]);
    assert.deepEqual(double.accessor.routes(), THREE_ROUTES);
    assert.equal(double.accessor.mode(), "subset");
    assert.deepEqual(double.calls, [
      {
        mode: "subset",
        routes: THREE_ROUTES,
        actor: "dispatcher",
        settingsHash: modelChoiceSettingsHash(ROUTES),
      },
    ]);
    assert.equal(
      double.accessor.state().settingsHash,
      modelChoiceSettingsHash(ROUTES),
    );
  });

  it("all chosen routes live: no settings write at all", async () => {
    const double = accessorDouble("subset", ROUTES);
    let wrote = false;
    const result = await syncSubsetIfActive(
      deps(double.accessor, {
        listRoutes: async () => ({ kind: "listed", routes: ROUTES }),
        writeSettings: async () => {
          wrote = true;
        },
      }),
    );
    assert.deepEqual(result, { synced: true });
    assert.equal(wrote, false);
  });

  it("zero live chosen routes: relocks and writes a locked live projection", async () => {
    const double = accessorDouble("subset", [DEAD_ROUTE]);
    const writes: Array<readonly ModelChoiceRouteLike[]> = [];
    const result = await syncSubsetIfActive(
      deps(double.accessor, {
        listRoutes: async () => ({ kind: "listed", routes: ROUTES }),
        writeSettings: async (routes) => {
          writes.push(routes);
        },
      }),
      "human",
    );
    assert.equal(result.synced, true);
    assert.ok(result.reason?.includes("no chosen route is present"));
    assert.ok(result.reason?.includes("relocked"));
    assert.deepEqual(writes, [ROUTES]);
    assert.deepEqual(double.calls, [
      {
        mode: "locked",
        routes: [],
        actor: "human",
        settingsHash: modelChoiceSettingsHash(ROUTES),
      },
    ]);
    assert.equal(double.accessor.mode(), "locked");
    assert.deepEqual(double.accessor.routes(), []);
  });

  it("zero live chosen routes and an empty catalog: relocks without a write", async () => {
    const double = accessorDouble("subset", [DEAD_ROUTE]);
    let wrote = false;
    const result = await syncSubsetIfActive(
      deps(double.accessor, {
        listRoutes: async () => ({ kind: "listed", routes: [] }),
        writeSettings: async () => {
          wrote = true;
        },
      }),
    );
    assert.equal(result.synced, true);
    assert.equal(wrote, false);
    assert.equal(double.accessor.mode(), "locked");
  });

  it("chosen route owned by an unreadable provider fails closed, no write", async () => {
    const double = accessorDouble("subset", [ROUTES[1]!]);
    let wrote = false;
    const result = await syncSubsetIfActive(
      deps(double.accessor, {
        listRoutes: async () => ({
          kind: "listed",
          routes: [ROUTES[0]!],
          unreadableProviders: ["beta"],
        }),
        writeSettings: async () => {
          wrote = true;
        },
      }),
    );
    assert.equal(result.synced, false);
    assert.ok(result.reason?.includes("beta"));
    assert.ok(result.reason?.includes("cannot be verified"));
    assert.equal(wrote, false);
    assert.equal(double.accessor.mode(), "subset");
    assert.deepEqual(double.accessor.routes(), [ROUTES[1]!]);
  });
});

describe("write serialization", () => {
  it("two unlocks interleave without a torn settings/state pair; last wins", async () => {
    const double = accessorDouble();
    const modesAtWrite: ModelChoiceMode[] = [];
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const writeSettings = async (): Promise<void> => {
      modesAtWrite.push(double.accessor.mode());
      if (modesAtWrite.length === 1) await firstGate;
    };
    const seams = deps(double.accessor, {
      listRoutes: async () => ({ kind: "listed", routes: ROUTES }),
      writeSettings,
    });
    const first = runModelChoiceAction("unlock", "dispatcher", seams);
    const second = runModelChoiceAction("unlock", "human", seams);
    await new Promise<void>((resolve) => setImmediate(resolve));
    // The second unlock must not reach its settings write while the first
    // settings write is still in flight (and state is still locked).
    assert.deepEqual(modesAtWrite, ["locked"]);
    releaseFirst();
    const [firstResult, secondResult] = await Promise.all([first, second]);
    assert.equal(firstResult.ok, true);
    assert.equal(secondResult.ok, true);
    assert.deepEqual(modesAtWrite, ["locked", "all"]);
    assert.deepEqual(double.calls, [
      {
        mode: "all",
        routes: [],
        actor: "dispatcher",
        settingsHash: modelChoiceSettingsHash(ROUTES),
      },
      {
        mode: "all",
        routes: [],
        actor: "human",
        settingsHash: modelChoiceSettingsHash(ROUTES),
      },
    ]);
    assert.equal(double.accessor.mode(), "all");
    assert.deepEqual(double.accessor.routes(), []);
  });
});

describe("model_choice action: route guard", () => {
  it("rejects non-array, non-object and blank routes by name", () => {
    assert.equal(normalizeModelChoiceRoutes(null as never).ok, false);
    const blank = normalizeModelChoiceRoutes([{ provider: " ", model: "m" }]);
    assert.equal(blank.ok, false);
    if (!blank.ok) assert.ok(blank.detail.includes("index 0"));
    const nonObject = normalizeModelChoiceRoutes([null]);
    assert.equal(nonObject.ok, false);
  });

  it("trims and dedupes exact routes, reporting the collapse count", () => {
    const checked = normalizeModelChoiceRoutes([
      { provider: " alpha ", model: " a-1 " },
      { provider: "alpha", model: "a-1" },
    ]);
    assert.equal(checked.ok, true);
    if (!checked.ok) return;
    assert.deepEqual(checked.routes, [{ provider: "alpha", model: "a-1" }]);
    assert.equal(checked.duplicates, 1);
  });

  it("formatters are exported and honest about an absent catalog", () => {
    const text = formatModelChoiceList(
      { kind: "unavailable" },
      undefined,
      "subset",
      [ROUTES[0]!],
      "settings row not rewritten",
    );
    assert.ok(text.text.includes("model catalog is unavailable"));
    assert.ok(text.text.includes("settings row not rewritten"));
    const status = formatModelChoiceStatus({
      mode: "subset",
      state: { mode: "subset", routes: [ROUTES[0]!], updatedBy: "human" },
      chosen: [ROUTES[0]!],
    });
    assert.ok(status.includes("SUBSET"));
    assert.ok(status.includes("an unknown number of"));
  });
});

describe("settings seam: unavailable classification", () => {
  it("classifies an absent settings service structurally", async () => {
    const error = new ModelChoiceSettingsUnavailableError("no settings");
    assert.equal(isModelChoiceSettingsUnavailable(error), true);
    assert.equal(isModelChoiceSettingsUnavailable(new Error("boom")), false);
    const ctx = {} as unknown as AdapterContext;
    await assert.rejects(
      () => writeSubagentModelSelectionSettings(ctx, ROUTES),
      (rejection: unknown) => isModelChoiceSettingsUnavailable(rejection),
    );
  });
});

describe("model_choice tool schema", () => {
  function toolFor(origin: "user" | "spawned"): {
    readonly tools: DispatcherToolDef[];
    readonly tool: DispatcherToolDef;
    readonly double: AccessorDouble;
  } {
    const multitask = createMultitask(new FakeDshHost());
    const double = accessorDouble();
    const tools = createDispatcherTools({
      multitask,
      getSessionId: () => "disp-1",
      origin,
      modelChoice: deps(double.accessor),
    });
    const tool = tools.find((entry) => entry.name === MODEL_CHOICE_TOOL);
    assert.ok(tool, "model_choice missing from the dispatcher surface");
    return { tools, tool, double };
  }

  it("is registered for the chief AND the summoned team leader", () => {
    const chief = toolFor("user");
    assert.ok(chief.tool);
    const leader = toolFor("spawned");
    assert.ok(leader.tool);
    assert.ok(
      !leader.tools.some((entry) => entry.name === "spawn_dispatcher"),
      "team leader must not regain spawn_dispatcher",
    );
  });

  it("has one optional action enum: status | list | unlock | lock", () => {
    const { tool } = toolFor("user");
    assert.equal(tool.description, TOOL_DESCRIPTIONS[MODEL_CHOICE_TOOL]);
    assert.ok(TOOL_DESCRIPTIONS_ZH[MODEL_CHOICE_TOOL].length > 20);
    const parameters = tool.parameters as {
      type: string;
      additionalProperties: boolean;
      properties: Record<
        string,
        {
          type: string;
          required?: boolean;
          enum?: readonly string[];
          description?: string;
        }
      >;
    };
    assert.equal(parameters.type, "object");
    assert.equal(parameters.additionalProperties, false);
    assert.deepEqual(Object.keys(parameters.properties), ["action", "routes"]);
    assert.notEqual(parameters.properties.action?.required, true);
    const action = parameters.properties.action!;
    assert.equal(action.type, "string");
    assert.deepEqual(action.enum, [...MODEL_CHOICE_ACTIONS]);
    const serialized = toToolParametersSchema(tool.parameters) as {
      required?: string[];
    };
    assert.equal(serialized.required, undefined);
  });

  it("executes status by default and passes actor dispatcher on lock", async () => {
    const { tool, double } = toolFor("user");
    const status = (await tool.execute({})) as ModelChoiceActionResult;
    assert.equal(status.ok, true);
    assert.equal(status.action, "status");
    assert.ok(status.text.includes("LOCKED"));
    const locked = (await tool.execute({ action: "lock" })) as ModelChoiceActionResult;
    assert.equal(locked.ok, true);
    assert.deepEqual(double.calls, [
      { mode: "locked", routes: [], actor: "dispatcher" },
    ]);
  });

  it("unknown action is a refusal, never a default unlock", async () => {
    const { tool, double } = toolFor("user");
    const result = (await tool.execute({ action: "unlock-everything" })) as ModelChoiceActionResult;
    assert.equal(result.ok, false);
    assert.equal(result.unlocked, false);
    assert.equal(result.text, MODEL_CHOICE_USAGE);
    assert.equal(double.calls.length, 0);
  });
});

describe("/model-choice slash action parsing", () => {
  it("bare, empty and case-insensitive single actions parse", () => {
    assert.equal(parseModelChoiceAction(undefined), "status");
    assert.equal(parseModelChoiceAction(null), "status");
    assert.equal(parseModelChoiceAction(""), "status");
    assert.equal(parseModelChoiceAction("   "), "status");
    assert.equal(parseModelChoiceAction("status"), "status");
    assert.equal(parseModelChoiceAction("list"), "list");
    assert.equal(parseModelChoiceAction("UNLOCK"), "unlock");
    assert.equal(parseModelChoiceAction(" lock "), "lock");
  });

  it("multi-token and unknown actions are usage errors", () => {
    assert.equal(parseModelChoiceAction("unlock extra"), null);
    assert.equal(parseModelChoiceAction("bogus"), null);
    assert.equal(parseModelChoiceAction(42), null);
  });

  const plainAgent = (): AgentLike =>
    ({ session: { id: "chat-1" }, followup: () => {} }) as unknown as AgentLike;

  function definition(
    double: AccessorDouble,
    inheritedRoute?: (sessionId: string) => ModelChoiceRouteLike | undefined,
  ): CommandDefinitionLike {
    return createModelChoiceCommand({
      ctx: {} as AdapterContext,
      deps: deps(double.accessor),
      ...(inheritedRoute === undefined ? {} : { inheritedRoute }),
    });
  }

  it("is named model-choice and defaults to status in ANY chat", async () => {
    const double = accessorDouble();
    const command = definition(double);
    assert.equal(command.name, MODEL_CHOICE_COMMAND);
    assert.equal(MODEL_CHOICE_COMMAND, "model-choice");
    const result = await command.handler({
      commandId: "c",
      agent: plainAgent(),
    });
    assert.equal(result.kind, "success");
    assert.ok(result.text?.includes("Model choice is LOCKED"));
  });

  it("runs bare unlock with actor human and awaits the settings write", async () => {
    const double = accessorDouble();
    let wrote = 0;
    const command = createModelChoiceCommand({
      ctx: {} as AdapterContext,
      deps: deps(double.accessor, {
        writeSettings: async () => {
          wrote += 1;
        },
      }),
    });
    const result = await command.handler({
      commandId: "c",
      agent: plainAgent(),
      rawInput: "unlock",
    });
    assert.equal(result.kind, "success");
    assert.equal(wrote, 1);
    assert.deepEqual(double.calls, [
      {
        mode: "all",
        routes: [],
        actor: "human",
        settingsHash: modelChoiceSettingsHash(ROUTES),
      },
    ]);
    assert.ok(result.text?.includes("UNLOCKED in ALL mode"));
  });

  it("an invalid unlock route token is an error card and changes nothing", async () => {
    const double = accessorDouble();
    const command = definition(double);
    const result = await command.handler({
      commandId: "c",
      agent: plainAgent(),
      rawInput: "unlock now please",
    });
    assert.equal(result.kind, "error");
    assert.ok(result.text?.includes('Invalid model route token "now"'));
    assert.ok(result.text?.includes('"provider/model"'));
    assert.equal(double.calls.length, 0);
  });

  it("marks the invoking chat's inherited route through its session id", async () => {
    const double = accessorDouble();
    const seen: string[] = [];
    const command = definition(double, (sessionId) => {
      seen.push(sessionId);
      return { provider: "alpha", model: "a-1" };
    });
    const result = await command.handler({
      commandId: "c",
      agent: plainAgent(),
      rawInput: "list",
    });
    assert.equal(result.kind, "success");
    assert.deepEqual(seen, ["chat-1"]);
    assert.ok(result.text?.includes("[inherited route]"));
  });

  it("registers on ctx.commands and returns the disposer", () => {
    const double = accessorDouble();
    const defs: CommandDefinitionLike[] = [];
    const ctx = {
      commands: {
        register(definition: CommandDefinitionLike): () => void {
          defs.push(definition);
          return () => {};
        },
      },
    } as unknown as AdapterContext;
    const dispose = registerModelChoiceCommand({
      ctx,
      deps: deps(double.accessor),
    });
    assert.equal(defs.length, 1);
    assert.equal(defs[0]?.name, MODEL_CHOICE_COMMAND);
    assert.equal(typeof dispose, "function");
  });
});
