import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  createDispatcherTools,
  toToolParametersSchema,
  type DispatcherToolDef,
  type ModelChoiceActionRunner,
} from "../src/core/tools.js";
import { MODEL_CHOICE_TOOL } from "../src/core/policy/prompts.js";
import {
  MODEL_CHOICE_ACTIONS,
  MODEL_CHOICE_USAGE,
  type ModelChoiceActionDeps,
  type ModelChoiceActionName,
  type ModelChoiceActionResult,
  type ModelChoiceModeAccessor,
} from "../src/core/model-choice-action.js";
import {
  LOCKED_MODEL_CHOICE,
  type ModelChoiceUpdatedBy,
} from "../src/core/model-choice.js";
import { FakeDshHost } from "../src/core/fake-host.js";
import { createMultitask } from "../src/core/multitask.js";

interface ParameterNode {
  type: string;
  required?: boolean;
  enum?: readonly string[];
  description?: string;
  additionalProperties?: boolean;
  properties?: Record<string, ParameterNode>;
  items?: ParameterNode;
}

interface RecordedCall {
  readonly action: ModelChoiceActionName;
  readonly actor: ModelChoiceUpdatedBy;
  readonly request: { readonly routes?: readonly { provider: string; model: string }[] } | undefined;
}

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

function deps(): ModelChoiceActionDeps {
  return {
    accessor: accessorDouble(),
    listRoutes: async () => ({ kind: "listed", routes: [] }),
    writeSettings: async () => undefined,
  };
}

function toolFor(runModelChoice?: ModelChoiceActionRunner): DispatcherToolDef {
  const tools = createDispatcherTools({
    multitask: createMultitask(new FakeDshHost()),
    getSessionId: () => "disp-1",
    modelChoice: deps(),
    // exactOptionalPropertyTypes: only add the seam when a runner is given.
    ...(runModelChoice === undefined ? {} : { runModelChoice }),
  });
  const tool = tools.find((entry) => entry.name === MODEL_CHOICE_TOOL);
  assert.ok(tool, "model_choice missing from the dispatcher surface");
  return tool;
}

function rig(): { readonly tool: DispatcherToolDef; readonly calls: RecordedCall[] } {
  const calls: RecordedCall[] = [];
  const tool = toolFor(async (action, actor, _deps, request) => {
    calls.push({ action, actor, request });
    return { ok: true, action, unlocked: true, text: `ran ${action}` };
  });
  return { tool, calls };
}

describe("model_choice tool schema: routes", () => {
  it("keeps the action enum unchanged and adds one optional routes array", () => {
    const tool = toolFor();
    const parameters = tool.parameters as ParameterNode;
    assert.equal(parameters.type, "object");
    assert.equal(parameters.additionalProperties, false);
    assert.deepEqual(Object.keys(parameters.properties ?? {}).sort(), [
      "action",
      "routes",
    ]);
    assert.notEqual(parameters.properties?.action?.required, true);
    assert.equal(parameters.properties?.action?.type, "string");
    assert.deepEqual(parameters.properties?.action?.enum, [...MODEL_CHOICE_ACTIONS]);

    const routes = parameters.properties?.routes;
    assert.ok(routes, "routes property missing");
    assert.equal(routes.type, "array");
    assert.notEqual(routes.required, true);
    assert.equal(routes.enum, undefined, "routes must not pin real ids");
    assert.equal(routes.items?.type, "object");
    assert.equal(routes.items?.additionalProperties, false);
    assert.deepEqual(Object.keys(routes.items?.properties ?? {}).sort(), [
      "model",
      "provider",
    ]);
    assert.equal(routes.items?.properties?.provider?.type, "string");
    assert.equal(routes.items?.properties?.provider?.required, true);
    assert.equal(routes.items?.properties?.model?.type, "string");
    assert.equal(routes.items?.properties?.model?.required, true);
    assert.equal(routes.items?.properties?.provider?.enum, undefined);
    assert.equal(routes.items?.properties?.model?.enum, undefined);
  });

  it("serializes to an optional root property with required provider/model items", () => {
    const serialized = toToolParametersSchema(toolFor().parameters) as {
      required?: string[];
      properties: Record<string, ParameterNode>;
    };
    assert.equal(serialized.required, undefined);
    const routes = serialized.properties.routes!;
    assert.equal(routes.type, "array");
    assert.equal(routes.additionalProperties, undefined);
    assert.deepEqual(routes.items?.required, ["provider", "model"]);
    assert.equal(routes.items?.additionalProperties, false);
    assert.ok(!JSON.stringify(routes).includes('"enum"'));
  });
});

describe("model_choice tool handler: route forwarding", () => {
  it("unlock with routes omitted forwards no request", async () => {
    const { tool, calls } = rig();
    const result = (await tool.execute({ action: "unlock" })) as ModelChoiceActionResult;
    assert.equal(result.ok, true);
    assert.deepEqual(calls, [
      { action: "unlock", actor: "dispatcher", request: undefined },
    ]);
  });

  it("unlock with an explicit empty array forwards that array, not all mode", async () => {
    const routes: readonly { provider: string; model: string }[] = [];
    const { tool, calls } = rig();
    const result = (await tool.execute({ action: "unlock", routes })) as ModelChoiceActionResult;
    assert.equal(result.ok, true);
    assert.deepEqual(calls[0]?.request, { routes: [] });
    assert.equal(calls[0]?.request?.routes, routes, "array must be passed through by reference");
  });

  it("unlock with routes forwards them verbatim without catalog validation", async () => {
    const routes = [
      { provider: "alpha", model: "a-model" },
      { provider: "gamma", model: "not-in-the-catalog" },
    ];
    const { tool, calls } = rig();
    await tool.execute({ action: "unlock", routes });
    assert.equal(calls[0]?.actor, "dispatcher");
    assert.equal(calls[0]?.request?.routes, routes);
  });

  it("status/list/lock reject any supplied routes (even empty) without calling the action", async () => {
    for (const action of ["status", "list", "lock"] as const) {
      for (const routes of [[], [{ provider: "alpha", model: "a-model" }]]) {
        const { tool, calls } = rig();
        const result = (await tool.execute({ action, routes })) as ModelChoiceActionResult;
        assert.equal(result.ok, false, `${action} routes=${JSON.stringify(routes)}`);
        assert.equal(result.text, MODEL_CHOICE_USAGE);
        assert.equal(calls.length, 0, "a non-unlock action must not run");
      }
    }
  });

  it("status/list/lock with routes omitted still run the action", async () => {
    for (const action of ["status", "list", "lock"] as const) {
      const { tool, calls } = rig();
      const result = (await tool.execute({ action })) as ModelChoiceActionResult;
      assert.equal(result.ok, true);
      assert.equal(calls[0]?.action, action);
      assert.equal(calls[0]?.request, undefined);
    }
  });

  it("unknown actions keep the usage refusal and never run the action", async () => {
    const { tool, calls } = rig();
    const result = (await tool.execute({ action: "unlock-everything" })) as ModelChoiceActionResult;
    assert.equal(result.ok, false);
    assert.equal(result.text, MODEL_CHOICE_USAGE);
    assert.equal(calls.length, 0);
  });

  it("a non-array routes value on unlock is a usage refusal", async () => {
    const { tool, calls } = rig();
    const result = (await tool.execute({ action: "unlock", routes: "alpha/a-model" })) as ModelChoiceActionResult;
    assert.equal(result.ok, false);
    assert.equal(result.text, MODEL_CHOICE_USAGE);
    assert.equal(calls.length, 0);
  });
});
