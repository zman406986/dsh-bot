/**
 * Independent-review regressions for the model-choice gate error surface.
 *
 * Offline and pure-unit: a fake stock bridge and FakeDshHost only. No host
 * package, no inference, no timers. Three defects are pinned here:
 *  1. the unlocked stock-worker bridge must carry reasoning_effort (caller
 *     value or the stored default route) instead of dropping it;
 *  2. a readiness/modelChoiceReady rejection is a READ failure, never a lock;
 *  3. the true locked path still reports the locked message verbatim.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  MODEL_CHOICE_LOCK_STATE_UNREADABLE_ERROR,
  registerStockWorkerModelDefaultBridge,
  type StockWorkerModelRoute,
  type StockWorkerToolDefinition,
} from "../src/adapter/stock-worker-model-default.js";
import { FakeDshHost } from "../src/core/fake-host.js";
import { createMultitask } from "../src/core/multitask.js";
import type { ModelChoiceActionDeps } from "../src/core/model-choice-action.js";
import type { ModelChoiceState } from "../src/core/model-choice.js";
import {
  SPAWN_MODEL_CHOICE_LOCKED_ERROR,
  SPAWN_MODEL_CHOICE_READ_ERROR,
  createDispatcherTools,
  type DispatcherToolDef,
} from "../src/core/tools.js";
import type {
  DispatcherSpawnOptions,
  DispatcherSpawnResult,
} from "../src/core/types.js";

const ROUTE: StockWorkerModelRoute = {
  provider: "qwen",
  model: "qwen4-max-preview",
  reasoning_effort: "medium",
};

const ALL: ModelChoiceState = { mode: "all", routes: [] };
const SUBSET: ModelChoiceState = {
  mode: "subset",
  routes: [{ provider: ROUTE.provider, model: ROUTE.model }],
};
const LOCKED: ModelChoiceState = { mode: "locked", routes: [] };

/** The synchronous accessor half of ModelChoiceActionDeps, over a fixed row. */
function accessorDouble(state: ModelChoiceState): ModelChoiceActionDeps["accessor"] {
  return {
    mode: () => state.mode,
    routes: () => state.routes,
    isUnlocked: () => state.mode !== "locked",
    state: () => state,
    refresh: async () => state,
    whenReady: async () => undefined,
    setMode: async () => state,
  };
}

function bridgeRig(options: {
  readonly unlocked: () => boolean;
  readonly route?: StockWorkerModelRoute;
  readonly ready?: () => Promise<void>;
}) {
  const agent = {};
  const listeners = new Set<() => void>();
  const stockCalls: Array<{ args: unknown; exec: unknown }> = [];
  const stockDefinition: StockWorkerToolDefinition = {
    name: "subagent",
    description: "stock",
    parameters: {},
    async execute(args: unknown, exec: unknown): Promise<unknown> {
      stockCalls.push({ args, exec });
      return "stock result";
    },
  };
  let local: StockWorkerToolDefinition | undefined;
  let defaultReads = 0;
  const fire = (): void => {
    for (const listener of [...listeners]) listener();
  };
  const tools = {
    get(_name: string, scope: object): StockWorkerToolDefinition | undefined {
      assert.equal(scope, agent);
      return local ?? stockDefinition;
    },
    executable(_name: string, scope: object): StockWorkerToolDefinition | undefined {
      assert.equal(scope, agent);
      return local ?? stockDefinition;
    },
    register(definition: StockWorkerToolDefinition): () => void {
      assert.equal(local, undefined, "own-layer duplicate must never be registered");
      local = definition;
      fire();
      return () => {
        if (local === definition) {
          local = undefined;
          fire();
        }
      };
    },
  };
  const dispose = registerStockWorkerModelDefaultBridge({
    agent,
    tools,
    inherited: () => ({ definition: stockDefinition, executable: stockDefinition }),
    onToolsChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async getDefault(exactAgent) {
      assert.equal(exactAgent, agent);
      defaultReads++;
      return options.route;
    },
    isModelChoiceUnlocked: options.unlocked,
    ...(options.ready === undefined ? {} : { modelChoiceReady: options.ready }),
  });
  const wrapper = tools.get("subagent", agent);
  assert.ok(wrapper !== undefined && wrapper !== stockDefinition);
  return {
    agent,
    wrapper,
    stockCalls,
    dispose,
    get defaultReads(): number {
      return defaultReads;
    },
  };
}

test("unlocked bridge carries caller reasoning_effort with the stored route", async () => {
  const rig = bridgeRig({ unlocked: () => true, route: ROUTE });
  try {
    const exec = { agent: rig.agent };
    assert.equal(
      await rig.wrapper.execute({ prompt: "work", reasoning_effort: "high" }, exec),
      "stock result",
    );
    assert.deepEqual(rig.stockCalls[0]?.args, {
      prompt: "work",
      reasoning_effort: "high",
      provider: ROUTE.provider,
      model: ROUTE.model,
    });
    assert.equal(rig.defaultReads, 1);
  } finally {
    rig.dispose();
  }
});

test("unlocked bridge forwards the stored route reasoning_effort", async () => {
  const rig = bridgeRig({ unlocked: () => true, route: ROUTE });
  try {
    const exec = { agent: rig.agent };
    assert.equal(await rig.wrapper.execute({ prompt: "work" }, exec), "stock result");
    assert.deepEqual(rig.stockCalls[0]?.args, {
      prompt: "work",
      provider: ROUTE.provider,
      model: ROUTE.model,
      reasoning_effort: "medium",
    });
  } finally {
    rig.dispose();
  }
});

test("all-mode and subset-mode unlocks both pass reasoning_effort through", async () => {
  for (const state of [ALL, SUBSET]) {
    const accessor = accessorDouble(state);
    const rig = bridgeRig({ unlocked: () => accessor.isUnlocked(), route: ROUTE });
    try {
      const exec = { agent: rig.agent };
      await rig.wrapper.execute({ prompt: "work", reasoning_effort: "low" }, exec);
      assert.deepEqual(rig.stockCalls[0]?.args, {
        prompt: "work",
        reasoning_effort: "low",
        provider: ROUTE.provider,
        model: ROUTE.model,
      }, state.mode + " unlock must not drop reasoning_effort");
    } finally {
      rig.dispose();
    }
  }
});

test("locked bridge still rejects explicit reasoning_effort", async () => {
  const rig = bridgeRig({ unlocked: () => false, route: ROUTE });
  try {
    await assert.rejects(
      rig.wrapper.execute({ prompt: "work", reasoning_effort: "high" }, { agent: rig.agent }),
      (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.match(error.message, /^model choice is locked:/);
        assert.notEqual(error.message, MODEL_CHOICE_LOCK_STATE_UNREADABLE_ERROR);
        return true;
      },
    );
    assert.equal(rig.stockCalls.length, 0, "stock is never called while locked");
    assert.equal(rig.defaultReads, 0, "locked call never reads the stored default");
  } finally {
    rig.dispose();
  }
});

test("bridge readiness rejection reports unreadable lock state, not locked", async () => {
  const rig = bridgeRig({
    unlocked: () => true,
    route: ROUTE,
    ready: async () => {
      throw new Error("startup model-choice read failed");
    },
  });
  try {
    await assert.rejects(
      rig.wrapper.execute({ prompt: "work", provider: ROUTE.provider, model: ROUTE.model },
        { agent: rig.agent }),
      (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.equal(error.constructor, Error, "plain Error");
        assert.equal(error.message, MODEL_CHOICE_LOCK_STATE_UNREADABLE_ERROR);
        assert.doesNotMatch(error.message, /model choice is locked/);
        return true;
      },
    );
    assert.equal(rig.stockCalls.length, 0, "fail closed: no stock call after the read failure");
    assert.equal(rig.defaultReads, 0);
  } finally {
    rig.dispose();
  }
});

test("bridge true locked path keeps the locked message", async () => {
  const rig = bridgeRig({
    unlocked: () => false,
    route: ROUTE,
    ready: async () => undefined,
  });
  try {
    await assert.rejects(
      rig.wrapper.execute({ prompt: "work", provider: ROUTE.provider, model: ROUTE.model },
        { agent: rig.agent }),
      (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.match(error.message, /^model choice is locked:/);
        assert.notEqual(error.message, MODEL_CHOICE_LOCK_STATE_UNREADABLE_ERROR);
        return true;
      },
    );
    assert.equal(rig.stockCalls.length, 0);
  } finally {
    rig.dispose();
  }
});

function spawnRig(options: {
  readonly state?: ModelChoiceState;
  readonly ready?: () => Promise<void>;
}): { readonly tool: DispatcherToolDef; readonly spawnCalls: DispatcherSpawnOptions[] } {
  const host = new FakeDshHost();
  const multitask = createMultitask(host);
  const spawnCalls: DispatcherSpawnOptions[] = [];
  const state = options.state ?? LOCKED;
  const tools = createDispatcherTools({
    multitask,
    getSessionId: () => "disp-1",
    modelChoice: { accessor: accessorDouble(state) },
    ...(options.ready === undefined ? {} : { modelChoiceReady: options.ready }),
    async spawnDispatcher(opts: DispatcherSpawnOptions): Promise<DispatcherSpawnResult> {
      spawnCalls.push(opts);
      return { dispatcherId: "disp-2" };
    },
  });
  const tool = tools.find((entry) => entry.name === "spawn_dispatcher");
  assert.ok(tool, "missing spawn_dispatcher tool");
  return { tool, spawnCalls };
}

test("spawn readiness rejection reports unreadable lock state, not locked", async () => {
  const rig = spawnRig({
    state: ALL,
    ready: async () => {
      throw new Error("startup model-choice read failed");
    },
  });
  await assert.rejects(
    rig.tool.execute({ title: "Peer", prompt: "Handle it.", model: "qwen/qwen4-max-preview" }),
    (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.equal(error.constructor, Error, "plain Error");
      assert.equal(error.message, SPAWN_MODEL_CHOICE_READ_ERROR);
      assert.doesNotMatch(error.message, /model choice is locked/);
      assert.notEqual(error.message, SPAWN_MODEL_CHOICE_LOCKED_ERROR);
      return true;
    },
  );
  assert.equal(rig.spawnCalls.length, 0, "fail closed: the host spawn seam is never called");
});

test("spawn true locked path keeps the locked message", async () => {
  const rig = spawnRig({ state: LOCKED, ready: async () => undefined });
  await assert.rejects(
    rig.tool.execute({ title: "Peer", prompt: "Handle it.", model: "qwen/qwen4-max-preview" }),
    (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.equal(error.message, SPAWN_MODEL_CHOICE_LOCKED_ERROR);
      assert.notEqual(error.message, SPAWN_MODEL_CHOICE_READ_ERROR);
      return true;
    },
  );
  assert.equal(rig.spawnCalls.length, 0);
});

test("spawn gate counts any present non-null model/worker_model as explicit", async () => {
  // Locked: a malformed non-string choice is still an explicit selection. It
  // must hit the same locked refusal, not slip past the gate and surface the
  // downstream type check (which would hand the caller a different answer).
  for (const args of [
    { title: "Peer", prompt: "Handle it.", model: { provider: "qwen", model: "qwen4-max-preview" } },
    { title: "Peer", prompt: "Handle it.", worker_model: 42 },
  ]) {
    const locked = spawnRig({ state: LOCKED, ready: async () => undefined });
    await assert.rejects(
      locked.tool.execute(args),
      (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.equal(error.message, SPAWN_MODEL_CHOICE_LOCKED_ERROR);
        assert.notEqual(error.message, SPAWN_MODEL_CHOICE_READ_ERROR);
        return true;
      },
    );
    assert.equal(locked.spawnCalls.length, 0, "no host spawn while locked");
  }
  // Unlocked: the gate must not refuse. The malformed value is left alone by
  // the gate and reported by the existing downstream string guard instead, so
  // the error names the type and never the lock.
  for (const args of [
    { title: "Peer", prompt: "Handle it.", model: { provider: "qwen", model: "qwen4-max-preview" } },
    { title: "Peer", prompt: "Handle it.", worker_model: 42 },
  ]) {
    const unlocked = spawnRig({ state: ALL, ready: async () => undefined });
    await assert.rejects(
      unlocked.tool.execute(args),
      (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.notEqual(error.message, SPAWN_MODEL_CHOICE_LOCKED_ERROR);
        assert.match(error.message, /must be a string when provided/);
        return true;
      },
    );
    assert.equal(unlocked.spawnCalls.length, 0);
  }
});
