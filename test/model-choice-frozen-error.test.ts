/**
 * Frozen-session translation in the stock worker-model bridge. A chat created
 * before a route was unlocked gets stock's internal route rejection; the
 * bridge must restate it as the actual remedy, naming the exact route.
 * Offline: a fake original stock tool, no dsh host, no inference.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  registerStockWorkerModelDefaultBridge,
  STOCK_WORKER_MODEL_CHOICE_LOCKED_ERROR,
  type StockWorkerToolDefinition,
} from "../src/adapter/stock-worker-model-default.js";

const A = { provider: "deepseek-official", model: "deepseek-flash" } as const;
const B = { provider: "qwen", model: "qwen4-max-preview" } as const;

/** The exact rejection the stock tool raises for a route added after the chat began. */
function stockRouteError(route: string): Error {
  return new Error(`child LLM route "${route}" is not allowed for this Session`);
}

interface RigOptions {
  /** Defaults to unlocked so the route-forwarding paths are reachable. */
  readonly unlocked?: boolean;
  readonly defaultRoute?: { readonly provider: string; readonly model: string } | undefined;
  /** The value the fake original stock tool throws; absent means it succeeds. */
  readonly failure?: () => unknown;
  /** Throw synchronously instead of returning a rejected promise. */
  readonly syncThrow?: boolean;
}

function bridgeRig(options: RigOptions = {}) {
  const agent = {};
  const listeners = new Set<() => void>();
  const calls: unknown[] = [];
  const stockDefinition: StockWorkerToolDefinition = {
    name: "subagent",
    execute(args: unknown) {
      calls.push(args);
      if (options.failure === undefined) return Promise.resolve("original result");
      const failure = options.failure();
      if (options.syncThrow === true) throw failure;
      return Promise.reject(failure);
    },
  };
  const inherited: StockWorkerToolDefinition = stockDefinition;
  let local: StockWorkerToolDefinition | undefined;
  let defaultReads = 0;
  const fire = () => { for (const callback of [...listeners]) callback(); };
  const dispose = registerStockWorkerModelDefaultBridge({
    agent,
    tools: {
      get(_name, scope) {
        assert.equal(scope, agent);
        return local ?? inherited;
      },
      executable(_name, scope) {
        assert.equal(scope, agent);
        return local ?? inherited;
      },
      register(definition) {
        local = definition;
        fire();
        return () => { if (local === definition) local = undefined; };
      },
    },
    inherited: () => ({ definition: inherited, executable: inherited }),
    onToolsChange(callback) {
      listeners.add(callback);
      return () => { listeners.delete(callback); };
    },
    async getDefault(exactAgent) {
      defaultReads++;
      assert.equal(exactAgent, agent);
      return options.defaultRoute;
    },
    isModelChoiceUnlocked: () => options.unlocked ?? true,
  });
  return {
    agent,
    calls,
    get wrapper(): StockWorkerToolDefinition {
      assert.ok(local, "bridge installed its own-layer shadow");
      return local;
    },
    get defaultReads() { return defaultReads; },
    dispose,
  };
}

function exec(rig: ReturnType<typeof bridgeRig>) {
  return { agent: rig.agent, signal: new AbortController().signal };
}

test("frozen-session rejection is replaced by a plain Error naming the route and the new-chat remedy", async () => {
  const raw = stockRouteError(`${B.provider}/${B.model}`);
  const rig = bridgeRig({ failure: () => raw, syncThrow: true });
  try {
    await assert.rejects(rig.wrapper.execute({ prompt: "work", ...B }, exec(rig)), (error: unknown) => {
      assert.ok(error instanceof Error, "rejection is an Error");
      assert.equal(error.constructor, Error, "translation must be a plain Error");
      assert.notEqual(error, raw, "raw stock rejection is not rethrown");
      assert.notEqual(error.message, raw.message, "message is rewritten, not passed through");
      assert.ok(error.message.includes(`"${B.provider}/${B.model}"`), "exact route is named: " + error.message);
      assert.match(error.message, /this chat started before the route was unlocked/);
      assert.match(error.message, /this session cannot use it/);
      assert.match(error.message, /open a new chat to use that route/);
      return true;
    });
    assert.equal(rig.calls.length, 1, "the original ran once before translation");
  } finally {
    rig.dispose();
  }
});

test("the request's explicit route wins over a different route quoted by stock", async () => {
  const rig = bridgeRig({ failure: () => stockRouteError(`${B.provider}/${B.model}`) });
  try {
    await assert.rejects(rig.wrapper.execute({ prompt: "work", ...A }, exec(rig)), (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.ok(error.message.includes(`"${A.provider}/${A.model}"`), error.message);
      assert.ok(!error.message.includes(B.model), "the quoted stock route must not override the request");
      return true;
    });
  } finally {
    rig.dispose();
  }
});

for (const other of [
  { label: "an unrelated Error", value: new Error("stock preflight failed for another reason") },
  { label: "a non-Error rejection", value: "stock rejected with a plain string" },
]) {
  test(`${other.label} passes through the bridge unchanged`, async () => {
    const rig = bridgeRig({ failure: () => other.value });
    try {
      await assert.rejects(rig.wrapper.execute({ prompt: "work", ...A }, exec(rig)),
        (error: unknown) => error === other.value);
      assert.equal(rig.calls.length, 1);
    } finally {
      rig.dispose();
    }
  });
}

for (const scenario of [
  { label: "with no stored default to forward", defaultRoute: undefined },
  { label: "on the stored-default forwarding path", defaultRoute: B },
]) {
  test("route is parsed from the stock error when the request names none: " + scenario.label, async () => {
    const route = `${B.provider}/${B.model}`;
    const rig = bridgeRig({ defaultRoute: scenario.defaultRoute, failure: () => stockRouteError(route) });
    try {
      await assert.rejects(rig.wrapper.execute({ prompt: "work" }, exec(rig)), (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.ok(error.message.includes(`"${route}"`), "parsed route is named: " + error.message);
        assert.match(error.message, /open a new chat to use that route/);
        return true;
      });
      assert.equal(rig.calls.length, 1);
    } finally {
      rig.dispose();
    }
  });
}

test("locked gate still rejects an explicit route before the original stock tool runs", async () => {
  const rig = bridgeRig({
    unlocked: false,
    failure: () => stockRouteError(`${A.provider}/${A.model}`),
  });
  try {
    await assert.rejects(rig.wrapper.execute({ prompt: "work", ...A }, exec(rig)), (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.equal(error.constructor, Error);
      assert.equal(error.message, STOCK_WORKER_MODEL_CHOICE_LOCKED_ERROR,
        "locked copy is unchanged and not translated");
      return true;
    });
    assert.equal(rig.calls.length, 0, "the original stock tool is never called while locked");
    assert.equal(rig.defaultReads, 0, "a locked call never reads the stored default");
  } finally {
    rig.dispose();
  }
});
