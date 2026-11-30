/**
 * Model routing for workers: who decides which provider/model a worker runs
 * on, and what happens when the stock tool refuses a route.
 *
 * Driven through two shipped seams with fakes: the pure route gate, and the
 * stock-tool bridge wired to a fake tool registry and a spawn spy.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  registerStockWorkerModelDefaultBridge,
  frozenPolicyBypassedNotice,
  stockWorkerNotice,
} from "../src/adapter/stock-worker-model-default.js";
import {
  resolveModelRoute,
  type ModelRouteGateSettings,
} from "../src/core/model-route-gate.js";

/** Two routes nobody is allowed to be surprised by. */
const OPENAI = { provider: "openai", model: "gpt-x" };
const ANTHROPIC = { provider: "anthropic", model: "claude-y" };
const OFF_LIST = { provider: "mistral", model: "large" };

/** Settings whose allowed list is open: no route is refused. */
const GATE_OFF: ModelRouteGateSettings = { allowedRoutes: [] };

/** Settings allowing exactly OPENAI and ANTHROPIC. */
const GATE_ON: ModelRouteGateSettings = { allowedRoutes: [OPENAI, ANTHROPIC] };

test("a worker's route: explicit first, then the stored default, then settings, else inherit", () => {
  // Explicit, on the list: wins over any default.
  const explicit = resolveModelRoute(GATE_ON, "worker", OPENAI, []);
  assert.ok(explicit.kind === "route");
  assert.deepEqual(explicit.route, OPENAI);
  assert.equal(explicit.source, "explicit");

  // No explicit: the dispatcher's stored default comes before the settings one.
  const settingsDefault: ModelRouteGateSettings = { ...GATE_ON, workerDefault: OPENAI };
  const storedWins = resolveModelRoute(settingsDefault, "worker", undefined, [ANTHROPIC]);
  assert.ok(storedWins.kind === "route");
  assert.deepEqual(storedWins.route, ANTHROPIC);
  assert.equal(storedWins.source, "default");

  // A stored default the list refuses is skipped (with a notice) for the next one.
  const skipped = resolveModelRoute(settingsDefault, "worker", undefined, [OFF_LIST, ANTHROPIC]);
  assert.ok(skipped.kind === "route");
  assert.deepEqual(skipped.route, ANTHROPIC);
  assert.equal(skipped.notices.length, 1);

  // Neither explicit nor stored: the settings default for the role.
  const fromSettings = resolveModelRoute(settingsDefault, "worker", undefined, []);
  assert.ok(fromSettings.kind === "route");
  assert.deepEqual(fromSettings.route, OPENAI);

  // Nothing anywhere: inherit, with no route attached.
  const inherit = resolveModelRoute(GATE_ON, "worker", undefined, []);
  assert.equal(inherit.kind, "inherit");
});

test("an empty allowed list gates nothing: an off-list route passes", () => {
  const decision = resolveModelRoute(GATE_OFF, "worker", OFF_LIST, []);
  assert.ok(decision.kind === "route");
  assert.deepEqual(decision.route, OFF_LIST);
  assert.equal(decision.source, "explicit");
});

test("a non-empty allowed list refuses an off-list route and names the allowed ones", () => {
  const decision = resolveModelRoute(GATE_ON, "worker", OFF_LIST, []);
  assert.equal(decision.kind, "rejected");
  assert.ok(decision.kind === "rejected");
  // The refusal tells the caller what IS allowed, in the model's own terms.
  assert.match(decision.message, /openai\/gpt-x/);
  assert.match(decision.message, /anthropic\/claude-y/);
  assert.match(decision.message, /mistral\/large/);
});

/** A fake stock tool registry plus spies for the two host-side effects. */
function bridgeRig(options: {
  settings: ModelRouteGateSettings;
  commandRouteAllowed?: (route: typeof OPENAI) => boolean;
  /** What the fake stock tool throws, when it refuses. */
  stockRefusal?: string;
}) {
  const agent = {};
  const stockCalls: Array<{ args: unknown; exec: unknown }> = [];
  const spawns: Array<{ request: Record<string, unknown>; exec: unknown }> = [];
  const stock = {
    name: "subagent",
    async execute(args: unknown, exec: unknown): Promise<unknown> {
      stockCalls.push({ args, exec });
      if (options.stockRefusal !== undefined) throw new Error(options.stockRefusal);
      return { ok: true, via: "stock" };
    },
    render(_args: unknown, _value: unknown): unknown {
      return [{ type: "text", text: "started subagent" }];
    },
  };
  const registered = new Map<string, typeof stock>();
  const tools = {
    get: (name: string, scope: object) =>
      scope === agent ? registered.get(name) ?? (name === "subagent" ? stock : undefined) : undefined,
    executable: (name: string, scope: object) => tools.get(name, scope),
    register: (definition: typeof stock) => {
      registered.set(definition.name ?? "", definition);
      return () => registered.delete(definition.name ?? "");
    },
  };
  registerStockWorkerModelDefaultBridge({
    agent,
    tools,
    inherited: () => ({ definition: stock, executable: stock }),
    onToolsChange: () => () => {},
    getDefault: async () => undefined,
    isModelChoiceUnlocked: () => true,
    modelRouteGate: () => options.settings,
    ...(options.commandRouteAllowed === undefined
      ? {}
      : { commandRouteAllowed: options.commandRouteAllowed }),
    spawnDirect: async (request: Record<string, unknown>, exec: unknown) => {
      spawns.push({ request, exec });
      return { ok: true, via: "direct" };
    },
  });
  const execute = (request: Record<string, unknown>) =>
    tools.get("subagent", agent)!.execute!(request, { agent });
  const render = (request: Record<string, unknown>, value: unknown) =>
    tools.get("subagent", agent)!.render!(request, value);
  return { stockCalls, spawns, execute, render };
}

test("a frozen stock refusal of a licensed route spawns the same request directly, once", async () => {
  const refusal = `Model "openai/gpt-x" is not allowed for this Session`;
  // Licensed by the settings gate (non-empty list containing the route).
  const bySettings = bridgeRig({ settings: GATE_ON, stockRefusal: refusal });
  const request = { task: "summarize", ...OPENAI };
  const result = await bySettings.execute(request);
  assert.equal(bySettings.stockCalls.length, 1);
  assert.equal(bySettings.spawns.length, 1);
  assert.equal(bySettings.spawns[0]?.request, request, "the very same request, route included");
  // The raw result stays exactly what spawnDirect answered: no notice property
  // on a schema-closed tool result. The notice rides out-of-band for render.
  assert.deepEqual(result, { ok: true, via: "direct" });
  assert.equal(stockWorkerNotice(result)?.includes("openai/gpt-x"), true);

  // Licensed by the model_choice command alone (settings gate off).
  const byCommand = bridgeRig({
    settings: GATE_OFF,
    stockRefusal: refusal,
    commandRouteAllowed: (route) => route.provider === "openai",
  });
  const direct = await byCommand.execute({ task: "summarize", ...OPENAI });
  assert.equal(byCommand.spawns.length, 1);
  assert.deepEqual(byCommand.spawns[0]?.request, { task: "summarize", ...OPENAI });
  assert.equal(stockWorkerNotice(direct)?.includes("openai/gpt-x"), true);
});

test("a bypass notice appends to the rendered text without touching the tool result", async () => {
  const refusal = `Model "openai/gpt-x" is not allowed for this Session`;
  const rig = bridgeRig({ settings: GATE_ON, stockRefusal: refusal });
  const request = { task: "summarize", ...OPENAI };
  const result = await rig.execute(request);
  // The caller validates the raw tool result before render: it must carry no
  // property the stock schema does not declare.
  assert.deepEqual(result, { ok: true, via: "direct" });
  assert.deepEqual(Object.keys(result as Record<string, unknown>).sort(), ["ok", "via"]);
  // Render is where the dispatcher sees it: stock's block, then the notice.
  assert.deepEqual(rig.render(request, result), [
    { type: "text", text: "started subagent" },
    { type: "text", text: frozenPolicyBypassedNotice("openai/gpt-x") },
  ]);
});

test("an unlicensed frozen refusal is translated, never spawned", async () => {
  const refusal = `Model "openai/gpt-x" is not allowed for this Session`;
  // Gate off, command unlocked, spawnDirect wired — but nothing licenses the route.
  const rig = bridgeRig({ settings: GATE_OFF, stockRefusal: refusal });
  await assert.rejects(rig.execute({ task: "summarize", ...OPENAI }), /openai\/gpt-x/);
  assert.equal(rig.spawns.length, 0);
});

test("a request with no route inherits and is never refused by the bridge", async () => {
  const rig = bridgeRig({ settings: GATE_ON });
  const request = { task: "summarize" };
  const result = await rig.execute(request);
  // Stock saw exactly the request the dispatcher sent, and answered it.
  assert.deepEqual(rig.stockCalls.map((c) => c.args), [request]);
  assert.equal(rig.spawns.length, 0);
  assert.deepEqual(result, { ok: true, via: "stock" });
});
