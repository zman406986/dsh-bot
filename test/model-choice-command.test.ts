import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { createModelChoiceCommand } from "../src/adapter/model-choice-command.js";
import type {
  AdapterContext,
  AgentLike,
  CommandResultLike,
} from "../src/adapter/cordis-dsh-host.js";
import {
  LOCKED_MODEL_CHOICE,
  type ModelChoiceUpdatedBy,
} from "../src/core/model-choice.js";
import {
  MODEL_CHOICE_ACTIONS,
  MODEL_CHOICE_COMMAND_USAGE,
  type ModelChoiceActionDeps,
  type ModelChoiceActionName,
  type ModelChoiceActionRequest,
  type ModelChoiceActionResult,
  type ModelChoiceModeAccessor,
} from "../src/core/model-choice-action.js";

const AGENT = { session: { id: "chat-1" } } as unknown as AgentLike;

function accessorDouble(): ModelChoiceModeAccessor {
  return {
    mode: () => "locked",
    routes: () => [],
    isUnlocked: () => false,
    state: () => LOCKED_MODEL_CHOICE,
    refresh: async () => LOCKED_MODEL_CHOICE,
    setMode: async () => LOCKED_MODEL_CHOICE,
    whenReady: async () => undefined,
  };
}

interface RecordedCall {
  readonly action: ModelChoiceActionName;
  readonly actor: ModelChoiceUpdatedBy;
  readonly request: ModelChoiceActionRequest | undefined;
}

interface Rig {
  readonly calls: RecordedCall[];
  run(rawInput?: string): Promise<CommandResultLike>;
}

function rig(): Rig {
  const calls: RecordedCall[] = [];
  const deps: ModelChoiceActionDeps = {
    accessor: accessorDouble(),
    listRoutes: async () => ({ kind: "listed", routes: [] }),
    writeSettings: async () => undefined,
  };
  const command = createModelChoiceCommand({
    ctx: {} as AdapterContext,
    deps,
    runAction: async (action, actor, _deps, request): Promise<ModelChoiceActionResult> => {
      calls.push({ action, actor, request });
      return { ok: true, action, unlocked: true, text: `ran ${action}` };
    },
  });
  return {
    calls,
    async run(rawInput) {
      // exactOptionalPropertyTypes: omit rawInput rather than passing undefined.
      const invocation =
        rawInput === undefined
          ? { commandId: "model-choice", agent: AGENT }
          : { commandId: "model-choice", agent: AGENT, rawInput };
      return command.handler(invocation);
    },
  };
}

function routesOf(call: RecordedCall | undefined): readonly { provider: string; model: string }[] | undefined {
  return call?.request?.routes;
}

describe("/model-choice human grammar", () => {
  it("bare and status/list/lock run with no route request", async () => {
    for (const rawInput of [undefined, "", "   ", "status", "list", "lock", "STATUS"]) {
      const r = rig();
      const result = await r.run(rawInput);
      assert.equal(result.kind, "success", `rawInput=${String(rawInput)}`);
      assert.equal(r.calls.length, 1);
      assert.equal(r.calls[0]!.actor, "human");
      assert.equal(r.calls[0]!.request, undefined);
    }
    assert.deepEqual(MODEL_CHOICE_ACTIONS, ["status", "list", "unlock", "lock"]);
  });

  it("unlock bare and unlock with only whitespace mean all mode (request omitted)", async () => {
    for (const rawInput of ["unlock", "unlock   ", "unlock\t\n  "]) {
      const r = rig();
      const result = await r.run(rawInput);
      assert.equal(result.kind, "success");
      assert.equal(r.calls[0]!.action, "unlock");
      assert.equal(r.calls[0]!.request, undefined);
    }
  });

  it("unlock accepts a whitespace-separated route list", async () => {
    const r = rig();
    await r.run("unlock alpha/a-model beta/b-model");
    assert.deepEqual(routesOf(r.calls[0]), [
      { provider: "alpha", model: "a-model" },
      { provider: "beta", model: "b-model" },
    ]);
  });

  it("unlock accepts a comma-separated route list", async () => {
    const r = rig();
    await r.run("unlock alpha/a-model,beta/b-model");
    assert.deepEqual(routesOf(r.calls[0]), [
      { provider: "alpha", model: "a-model" },
      { provider: "beta", model: "b-model" },
    ]);
  });

  it("unlock accepts a mixed comma/space list and the action token is case-insensitive", async () => {
    const r = rig();
    await r.run("UNLOCK alpha/a-model,beta/b-model gamma/c-model");
    assert.equal(r.calls[0]!.action, "unlock");
    assert.deepEqual(routesOf(r.calls[0]), [
      { provider: "alpha", model: "a-model" },
      { provider: "beta", model: "b-model" },
      { provider: "gamma", model: "c-model" },
    ]);
  });

  it("duplicate routes collapse in order before the action sees them", async () => {
    const r = rig();
    await r.run("unlock alpha/a-model beta/b-model alpha/a-model");
    assert.deepEqual(routesOf(r.calls[0]), [
      { provider: "alpha", model: "a-model" },
      { provider: "beta", model: "b-model" },
    ]);
  });

  it("an invalid route token is a parse error naming the token and provider/model shape", async () => {
    const r = rig();
    const result = await r.run("unlock alpha/a-model bogus");
    assert.equal(result.kind, "error");
    assert.match(String(result.text), /bogus/);
    assert.match(String(result.text), /provider\/model/);
    assert.equal(r.calls.length, 0);
  });

  it("a route token with more than one slash is invalid", async () => {
    const r = rig();
    const result = await r.run("unlock alpha/a/1");
    assert.equal(result.kind, "error");
    assert.match(String(result.text), /alpha\/a\/1/);
    assert.match(String(result.text), /provider\/model/);
    assert.equal(r.calls.length, 0);
  });

  it("a separators-only list is a parse error and never all mode", async () => {
    for (const rawInput of ["unlock ,", "unlock  ,  ", "unlock , ,, "]) {
      const r = rig();
      const result = await r.run(rawInput);
      assert.equal(result.kind, "error", rawInput);
      assert.match(String(result.text), /provider\/model/);
      assert.equal(r.calls.length, 0, "no action call may turn ',' into all mode");
    }
  });

  it("non-unlock actions reject any extra token as a usage error", async () => {
    for (const action of ["status", "list", "lock"]) {
      for (const suffix of ["a/b", ",", "a/b,c/d"]) {
        const r = rig();
        const result = await r.run(`${action} ${suffix}`);
        assert.equal(result.kind, "error", `${action} ${suffix}`);
        assert.equal(result.text, MODEL_CHOICE_COMMAND_USAGE);
        assert.equal(r.calls.length, 0);
      }
    }
  });

  it("an unknown action is a usage error and changes nothing", async () => {
    const r = rig();
    const result = await r.run("frobnicate a/b");
    assert.equal(result.kind, "error");
    assert.equal(result.text, MODEL_CHOICE_COMMAND_USAGE);
    assert.equal(r.calls.length, 0);
  });

  it("unlock's trailing words are parsed as routes, not ignored", async () => {
    const r = rig();
    const result = await r.run("unlock now please");
    assert.equal(result.kind, "error");
    assert.match(String(result.text), /now/);
    assert.match(String(result.text), /provider\/model/);
    assert.equal(r.calls.length, 0);
  });
});
