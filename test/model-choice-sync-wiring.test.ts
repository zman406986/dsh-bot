/**
 * Production wiring for model-choice sync / reconcile (this lane) plus the two
 * review defects folded in:
 *
 * - `readSettings` maps the guarded settings row and is total;
 * - `installModelChoiceSync` prepends a per-session reconcile ahead of the
 *   stock subagent policy sampler, reconciles once at boot, and re-projects the
 *   live catalog on `llm/models-updated` / `llm/adapters-updated` without
 *   touching a subset/locked mode;
 * - `registerStockSubagentModelChoiceGuard` fails closed when the stock shadow
 *   cannot install (no scoped `get`/`executable` readers);
 * - the settings write is revision-guarded and retries one conflict.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { AdapterContext } from "../src/adapter/cordis-dsh-host.js";
import {
  readSettings,
  SUBAGENT_MODEL_SELECTION_SETTINGS_NAMESPACE,
  writeSubagentModelSelectionSettings,
} from "../src/adapter/model-choice-settings.js";
import { STOCK_WORKER_MODEL_CHOICE_LOCKED_ERROR } from "../src/adapter/stock-worker-model-default.js";
import type { ModelChoiceActionDeps } from "../src/core/model-choice-action.js";
import type {
  ModelChoiceAccessor,
  ModelChoiceMode,
  ModelChoiceRoute,
  ModelChoiceState,
} from "../src/core/model-choice.js";
import type { ModelChoiceReconcileDeps } from "../src/core/model-choice-reconcile.js";
import {
  installModelChoiceSync,
  registerStockSubagentModelChoiceGuard,
  type ModelChoiceSyncEventSource,
} from "../src/plugin.js";

const ROUTES: readonly ModelChoiceRoute[] = [
  { provider: "provider-a", model: "model-a" },
  { provider: "provider-b", model: "model-b" },
];

const NS = SUBAGENT_MODEL_SELECTION_SETTINGS_NAMESPACE;

function adapterCtx(service: unknown): AdapterContext {
  return {
    get: (name: string) => (name === "settings" ? service : undefined),
  } as unknown as AdapterContext;
}

function settingsRow(
  value: unknown,
  revision = 1,
): { ns: string; value: unknown; revision: number } {
  return { ns: NS, value, revision };
}

/** A minimal serial host bus: plain listeners append, prepended ones unshift. */
class FakeEventBus {
  private readonly listeners = new Map<
    string,
    Array<(payload: unknown) => unknown>
  >();

  readonly on: ModelChoiceSyncEventSource["on"] = (name, listener, options) => {
    const list = this.listeners.get(name) ?? [];
    if (options?.prepend === true) list.unshift(listener);
    else list.push(listener);
    this.listeners.set(name, list);
    return () => {
      const index = list.indexOf(listener);
      if (index >= 0) list.splice(index, 1);
    };
  };

  async fire(name: string, payload?: unknown): Promise<void> {
    for (const listener of [...(this.listeners.get(name) ?? [])]) {
      await listener(payload);
    }
  }

  names(name: string): readonly string[] {
    return (this.listeners.get(name) ?? []).map((listener) =>
      (listener as { readonly label?: string }).label ?? "anonymous",
    );
  }
}

function fakeAccessor(
  initial: {
    readonly mode: ModelChoiceMode;
    readonly routes?: readonly ModelChoiceRoute[];
    readonly settingsHash?: string;
  },
  overrides: Partial<ModelChoiceAccessor> = {},
): ModelChoiceAccessor {
  let state: ModelChoiceState = {
    mode: initial.mode,
    routes: initial.routes ?? [],
    ...(initial.settingsHash === undefined
      ? {}
      : { settingsHash: initial.settingsHash }),
  };
  return {
    mode: () => state.mode,
    routes: () => state.routes,
    isUnlocked: () => state.mode !== "locked",
    state: () => state,
    refresh: async () => state,
    whenReady: async () => {},
    setMode: async (mode, routes, updatedBy, settingsHash) => {
      state = {
        mode,
        routes,
        updatedBy,
        ...(settingsHash === undefined ? {} : { settingsHash }),
      };
      return state;
    },
    ...overrides,
  };
}

function reconcileDeps(
  accessor: ModelChoiceAccessor,
  overrides: Partial<ModelChoiceReconcileDeps> = {},
): ModelChoiceReconcileDeps {
  return {
    accessor,
    listRoutes: async () => ({ kind: "listed", routes: [] }),
    readSettings: async () => undefined,
    writeSettings: async () => {},
    ...overrides,
  };
}

function syncDeps(
  accessor: ModelChoiceAccessor,
  overrides: Partial<ModelChoiceActionDeps> = {},
): ModelChoiceActionDeps {
  return {
    accessor,
    listRoutes: async () => ({ kind: "listed", routes: ROUTES }),
    writeSettings: async () => {},
    ...overrides,
  };
}

function freshSessionPayload(overrides: {
  readonly origin?: unknown;
  readonly parentSession?: unknown;
  readonly firstLiveSeq?: unknown;
} = {}): unknown {
  return {
    agent: {
      session: {
        header: {
          ...(overrides.origin === undefined ? {} : { origin: overrides.origin }),
          ...(overrides.parentSession === undefined
            ? {}
            : { parentSession: overrides.parentSession }),
        },
        firstLiveSeq: overrides.firstLiveSeq ?? 0,
      },
    },
  };
}

function conflictError(): Error {
  const error = new Error("settings namespace changed (expected 1, now 2)");
  error.name = "SettingsConflictError";
  return error;
}

describe("readSettings", () => {
  it("maps the filtered settings row to its allowed routes", async () => {
    const ctx = adapterCtx({
      describe: () => [
        {
          ns: "another-plugin",
          value: { allowedModels: [{ provider: "x", model: "y" }] },
          revision: 2,
        },
        settingsRow({ enabled: true, allowedModels: ROUTES }, 9),
      ],
    });
    assert.deepEqual(await readSettings(ctx), { routes: ROUTES });
  });

  it("answers undefined for an absent service, an absent describe, or a throwing describe", async () => {
    assert.equal(await readSettings(adapterCtx(undefined)), undefined);
    assert.equal(await readSettings(adapterCtx({})), undefined);
    assert.equal(
      await readSettings(
        adapterCtx({
          describe: () => {
            throw new Error("settings plane unavailable");
          },
        }),
      ),
      undefined,
    );
    assert.equal(
      await readSettings(
        adapterCtx({ describe: () => "not-a-array" }),
      ),
      undefined,
    );
  });

  it("answers undefined for an absent row, a non-object value, or an empty allowlist", async () => {
    assert.equal(
      await readSettings(
        adapterCtx({ describe: () => [{ ns: "other", value: {} }] }),
      ),
      undefined,
    );
    assert.equal(
      await readSettings(adapterCtx({ describe: () => [settingsRow(null)] })),
      undefined,
    );
    assert.equal(
      await readSettings(
        adapterCtx({
          describe: () => [settingsRow({ enabled: true, allowedModels: [] })],
        }),
      ),
      undefined,
    );
  });
});

describe("installModelChoiceSync prepended agent/created ordering", () => {
  it("runs the reconcile before a sampler registered earlier", async () => {
    const calls: string[] = [];
    let reconciling = false;
    const bus = new FakeEventBus();
    // Host order: the stock subagent sampler registered FIRST (plugin load
    // order), then this lane installs. `prepend` is what wins the race.
    bus.on("agent/created", (payload) => {
      void payload;
      calls.push(reconciling ? "sampler-after-reconcile" : "sampler-too-early");
    });
    const accessor = fakeAccessor(
      { mode: "locked" },
      {
        mode: () => {
          calls.push("reconcile");
          reconciling = true;
          return "locked";
        },
      },
    );
    const dispose = installModelChoiceSync({
      on: bus.on,
      // Never resolves: the boot reconcile must not contaminate the event.
      whenReady: () => new Promise<void>(() => {}),
      reconcile: reconcileDeps(accessor),
      sync: syncDeps(accessor),
      logWarning: () => {},
    });
    await bus.fire("agent/created", freshSessionPayload());
    assert.deepEqual(calls, ["reconcile", "sampler-after-reconcile"]);
    dispose();
  });

  it("skips subagent-origin and non-fresh sessions", async () => {
    const bus = new FakeEventBus();
    let modeReads = 0;
    const accessor = fakeAccessor(
      { mode: "locked" },
      {
        mode: () => {
          modeReads += 1;
          return "locked";
        },
      },
    );
    const dispose = installModelChoiceSync({
      on: bus.on,
      whenReady: () => new Promise<void>(() => {}),
      reconcile: reconcileDeps(accessor),
      sync: syncDeps(accessor),
      logWarning: () => {},
    });
    await bus.fire(
      "agent/created",
      freshSessionPayload({ origin: "subagent", parentSession: "parent-1" }),
    );
    await bus.fire("agent/created", freshSessionPayload({ firstLiveSeq: 3 }));
    assert.equal(modeReads, 0);
    dispose();
  });

  it("never rejects session creation when reconcile throws, and logs it", async () => {
    const bus = new FakeEventBus();
    const warnings: string[] = [];
    let samplerRan = false;
    bus.on("agent/created", () => {
      samplerRan = true;
    });
    const accessor = fakeAccessor(
      { mode: "locked" },
      {
        mode: () => {
          throw new Error("mirror exploded");
        },
      },
    );
    const dispose = installModelChoiceSync({
      on: bus.on,
      whenReady: () => new Promise<void>(() => {}),
      reconcile: reconcileDeps(accessor),
      sync: syncDeps(accessor),
      logWarning: (message, error) => {
        warnings.push(`${message}:${String(error)}`);
      },
    });
    await assert.doesNotReject(
      bus.fire("agent/created", freshSessionPayload()),
    );
    assert.equal(samplerRan, true);
    assert.equal(warnings.length, 1);
    assert.match(warnings[0]!, /reconcile before session creation failed/);
    dispose();
  });

  it("unsubscribes every hook through the returned disposer", async () => {
    const bus = new FakeEventBus();
    const accessor = fakeAccessor({ mode: "locked" });
    const dispose = installModelChoiceSync({
      on: bus.on,
      whenReady: () => new Promise<void>(() => {}),
      reconcile: reconcileDeps(accessor),
      sync: syncDeps(accessor),
      logWarning: () => {},
    });
    assert.deepEqual(bus.names("agent/created").length, 1);
    assert.deepEqual(bus.names("llm/models-updated").length, 1);
    assert.deepEqual(bus.names("llm/adapters-updated").length, 1);
    dispose();
    assert.deepEqual(bus.names("agent/created"), []);
    assert.deepEqual(bus.names("llm/models-updated"), []);
    assert.deepEqual(bus.names("llm/adapters-updated"), []);
  });
});

describe("installModelChoiceSync catalog events", () => {
  it("does not overwrite a subset with an all-mode projection", async () => {
    const bus = new FakeEventBus();
    const writes: unknown[] = [];
    const accessor = fakeAccessor({
      mode: "subset",
      routes: ROUTES,
      settingsHash: "stored-hash",
    });
    const dispose = installModelChoiceSync({
      on: bus.on,
      whenReady: () => new Promise<void>(() => {}),
      reconcile: reconcileDeps(accessor),
      sync: syncDeps(accessor, {
        writeSettings: async (routes) => {
          writes.push(routes);
        },
      }),
      logWarning: () => {},
    });
    await bus.fire("llm/models-updated", { provider: "provider-a" });
    await bus.fire("llm/adapters-updated");
    assert.deepEqual(writes, []);
    assert.equal(accessor.mode(), "subset");
    assert.deepEqual(accessor.routes(), ROUTES);
    dispose();
  });

  it("re-projects the live catalog while the mode is all", async () => {
    const bus = new FakeEventBus();
    const writes: unknown[] = [];
    const accessor = fakeAccessor({ mode: "all", routes: [] });
    const dispose = installModelChoiceSync({
      on: bus.on,
      whenReady: () => new Promise<void>(() => {}),
      reconcile: reconcileDeps(accessor),
      sync: syncDeps(accessor, {
        writeSettings: async (routes) => {
          writes.push(routes);
        },
      }),
      logWarning: () => {},
    });
    await bus.fire("llm/models-updated", { provider: "provider-a" });
    assert.equal(writes.length, 1);
    assert.deepEqual(writes[0], ROUTES);
    dispose();
  });

  it("logs and swallows a catalog-sync failure", async () => {
    const bus = new FakeEventBus();
    const warnings: string[] = [];
    const accessor = fakeAccessor({ mode: "all", routes: [] });
    const dispose = installModelChoiceSync({
      on: bus.on,
      whenReady: () => new Promise<void>(() => {}),
      reconcile: reconcileDeps(accessor),
      sync: syncDeps(accessor, {
        writeSettings: async () => {
          throw new Error("settings write failed");
        },
      }),
      logWarning: (message) => {
        warnings.push(message);
      },
    });
    await assert.doesNotReject(bus.fire("llm/adapters-updated"));
    assert.equal(warnings.length, 1);
    assert.match(
      warnings[0]!,
      /all-mode sync after a catalog update did not complete/,
    );
    dispose();
  });
});

describe("installModelChoiceSync boot reconcile", () => {
  it("reconciles once after the accessor is ready", async () => {
    const accessor = fakeAccessor({ mode: "locked" });
    let modeReads = 0;
    const counting = fakeAccessor(
      { mode: "locked" },
      {
        mode: () => {
          modeReads += 1;
          return "locked";
        },
      },
    );
    void accessor;
    const dispose = installModelChoiceSync({
      on: new FakeEventBus().on,
      whenReady: async () => {},
      reconcile: reconcileDeps(counting),
      sync: syncDeps(counting),
      logWarning: () => {},
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(modeReads, 1);
    dispose();
  });

  it("runs the boot settings heal before the boot reconcile", async () => {
    const order: string[] = [];
    const accessor = fakeAccessor(
      { mode: "all" },
      {
        mode: () => {
          order.push("reconcile");
          return "all";
        },
      },
    );
    const dispose = installModelChoiceSync({
      on: new FakeEventBus().on,
      whenReady: async () => {},
      healSettings: async () => {
        order.push("heal");
      },
      reconcile: reconcileDeps(accessor),
      sync: syncDeps(accessor),
      logWarning: () => {},
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.deepEqual(order, ["heal", "reconcile"]);
    dispose();
  });

  it("logs and swallows a boot reconcile failure", async () => {
    const warnings: Array<{ message: string; error: unknown }> = [];
    const accessor = fakeAccessor(
      { mode: "locked" },
      {
        mode: () => {
          throw new Error("durable row unreadable");
        },
      },
    );
    const dispose = installModelChoiceSync({
      on: new FakeEventBus().on,
      whenReady: async () => {},
      reconcile: reconcileDeps(accessor),
      sync: syncDeps(accessor),
      logWarning: (message, error) => warnings.push({ message, error }),
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(warnings.length, 1);
    assert.match(warnings[0]!.message, /boot reconcile failed/);
    dispose();
  });

  it("does not start a boot reconcile after disposal", async () => {
    let modeReads = 0;
    const accessor = fakeAccessor(
      { mode: "locked" },
      {
        mode: () => {
          modeReads += 1;
          return "locked";
        },
      },
    );
    const dispose = installModelChoiceSync({
      on: new FakeEventBus().on,
      whenReady: () => new Promise<void>(() => {}),
      reconcile: reconcileDeps(accessor),
      sync: syncDeps(accessor),
      logWarning: () => {},
    });
    dispose();
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(modeReads, 0);
  });
});

describe("registerStockSubagentModelChoiceGuard (absent bridge seams)", () => {
  function guardSurface(): {
    tools: object;
    guards: Array<(execution: {
      name?: unknown;
      arguments?: unknown;
      agent?: unknown;
    }) => string | undefined>;
  } {
    const guards: Array<(execution: {
      name?: unknown;
      arguments?: unknown;
      agent?: unknown;
    }) => string | undefined> = [];
    return {
      tools: {
        guard: (guard: (typeof guards)[number]) => {
          guards.push(guard);
          return () => {
            const index = guards.indexOf(guard);
            if (index >= 0) guards.splice(index, 1);
          };
        },
      },
      guards,
    };
  }

  it("refuses an explicit stock selection with the model-choice lock error", () => {
    const { tools, guards } = guardSurface();
    const agent = { session: { id: "session-1" } };
    const dispose = registerStockSubagentModelChoiceGuard({
      agent,
      tools,
      isModelUnlocked: () => false,
      logWarning: () => {},
    });
    assert.ok(dispose !== null);
    assert.equal(guards.length, 1);
    for (const args of [
      { provider: "provider-a", model: "model-a" },
      { model: "model-a" },
      { provider: "provider-a" },
      { reasoning_effort: "high" },
    ]) {
      assert.equal(
        guards[0]!({ name: "subagent", arguments: args, agent }),
        STOCK_WORKER_MODEL_CHOICE_LOCKED_ERROR,
      );
    }
    dispose!();
    assert.deepEqual(guards, []);
  });

  it("allows inherited-only spawns and an unlocked mirror", () => {
    const { tools, guards } = guardSurface();
    const agent = { session: { id: "session-1" } };
    let unlocked = false;
    const dispose = registerStockSubagentModelChoiceGuard({
      agent,
      tools,
      isModelUnlocked: () => unlocked,
      logWarning: () => {},
    });
    assert.equal(
      guards[0]!({ name: "subagent", arguments: { prompt: "work" }, agent }),
      undefined,
    );
    unlocked = true;
    assert.equal(
      guards[0]!({
        name: "subagent",
        arguments: { provider: "provider-a", model: "model-a" },
        agent,
      }),
      undefined,
    );
    // A call for another agent (or another tool) is not ours to gate.
    assert.equal(
      guards[0]!({
        name: "subagent",
        arguments: { model: "model-a" },
        agent: { session: { id: "other" } },
      }),
      undefined,
    );
    assert.equal(
      guards[0]!({ name: "read", arguments: { model: "model-a" }, agent }),
      undefined,
    );
    dispose!();
  });

  it("denies the stock subagent while locked when only a restrict seam exists", () => {
    const denied: string[][] = [];
    let lifted = false;
    const tools = {
      schemas: () => [{ name: "subagent" }, { name: "read" }],
      restrict: (filter: { readonly deny?: readonly string[] }) => {
        denied.push([...(filter.deny ?? [])]);
        return () => {
          lifted = true;
        };
      },
    };
    let unlocked = false;
    const dispose = registerStockSubagentModelChoiceGuard({
      agent: {},
      tools,
      isModelUnlocked: () => unlocked,
      logWarning: () => {},
    });
    assert.ok(dispose !== null);
    assert.deepEqual(denied, [["subagent"]]);
    dispose!();
    assert.equal(lifted, true);
    // An unlocked mirror permits explicit selection; nothing is denied.
    unlocked = true;
    assert.equal(
      registerStockSubagentModelChoiceGuard({
        agent: {},
        tools,
        isModelUnlocked: () => unlocked,
        logWarning: () => {},
      }),
      null,
    );
    assert.deepEqual(denied, [["subagent"]]);
  });

  it("does not restrict when the stock subagent is not visible", () => {
    const denied: string[][] = [];
    assert.equal(
      registerStockSubagentModelChoiceGuard({
        agent: {},
        tools: {
          schemas: () => [{ name: "read" }],
          restrict: (filter: { readonly deny?: readonly string[] }) => {
            denied.push([...(filter.deny ?? [])]);
            return () => {};
          },
        },
        isModelUnlocked: () => false,
        logWarning: () => {},
      }),
      null,
    );
    assert.deepEqual(denied, []);
  });

  it("stays null but says why when no guard or restriction seam exists", () => {
    const warnings: string[] = [];
    assert.equal(
      registerStockSubagentModelChoiceGuard({
        agent: {},
        tools: { schemas: () => [{ name: "subagent" }] },
        isModelUnlocked: () => false,
        logWarning: (message) => warnings.push(message),
      }),
      null,
    );
    assert.equal(warnings.length, 1);
    assert.match(warnings[0]!, /no tool guard and no tool restriction/);
  });

  it("does not restrict a surface whose registry is readable", () => {
    const denied: string[][] = [];
    assert.equal(
      registerStockSubagentModelChoiceGuard({
        agent: {},
        tools: {
          get: () => undefined,
          schemas: () => [{ name: "subagent" }],
          restrict: (filter: { readonly deny?: readonly string[] }) => {
            denied.push([...(filter.deny ?? [])]);
            return () => {};
          },
        },
        isModelUnlocked: () => false,
        logWarning: () => {},
      }),
      null,
    );
    assert.deepEqual(denied, []);
  });
});

describe("revision-guarded settings write", () => {
  it("sends the describe revision and retries one conflict", async () => {
    let revision = 3;
    const attempted: Array<number | undefined> = [];
    let simulateConcurrentEdit = true;
    const service = {
      describe: () => [settingsRow({ enabled: true, allowedModels: [] }, revision)],
      update: async (
        _ns: string,
        _patch: object,
        expectedRevision?: number,
      ) => {
        attempted.push(expectedRevision);
        if (simulateConcurrentEdit) {
          simulateConcurrentEdit = false;
          revision += 1; // the settings page wrote between read and update
          throw conflictError();
        }
        if (expectedRevision !== revision) throw conflictError();
      },
    };
    await writeSubagentModelSelectionSettings(
      adapterCtx(service),
      ROUTES,
    );
    assert.deepEqual(attempted, [3, 4]);
  });

  it("reports a clear error and writes nothing on a second conflict", async () => {
    let revision = 1;
    const service = {
      describe: () => {
        revision += 1;
        return [settingsRow({ enabled: true, allowedModels: [] }, revision)];
      },
      update: async () => {
        throw conflictError();
      },
    };
    let gateFlipped = false;
    await assert.rejects(
      async () => {
        await writeSubagentModelSelectionSettings(adapterCtx(service), ROUTES);
        gateFlipped = true;
      },
      /kept changing while the model choice was being written/,
    );
    assert.equal(gateFlipped, false);
  });

  it("keeps the legacy update-only service working without a revision", async () => {
    const calls: Array<number | undefined> = [];
    const service = {
      update: async (
        _ns: string,
        _patch: object,
        expectedRevision?: number,
      ) => {
        calls.push(expectedRevision);
      },
    };
    await writeSubagentModelSelectionSettings(adapterCtx(service), ROUTES);
    assert.deepEqual(calls, [undefined]);
  });

  it("does not retry an unrelated write failure", async () => {
    let calls = 0;
    const service = {
      describe: () => [settingsRow({ enabled: true, allowedModels: [] }, 1)],
      update: async () => {
        calls += 1;
        throw new Error("disk full");
      },
    };
    await assert.rejects(
      writeSubagentModelSelectionSettings(adapterCtx(service), ROUTES),
      /disk full/,
    );
    assert.equal(calls, 1);
  });
});
