/**
 * Model-choice lifecycle failure modes.
 *
 * These tests are deliberately offline: a real in-memory accessor over a fake
 * durable row store, fake catalog/settings seams, fake bridge tools, and the
 * authored policy copy. No DSH service, no LLM, no filesystem.
 *
 * Four failure modes are pinned here:
 *
 * 1. Locking the accessor while a delegated worker call is already in flight
 *    must not cancel or re-judge that call; only the NEXT explicit call is
 *    refused.
 * 2. Two model-choice actions issued concurrently must serialize through the
 *    action runner: no settings write may land between another action's
 *    settings write and its durable mode write, the final state must be whole,
 *    and the later request must win.
 * 3. The Chinese dispatcher blocks must carry the per-route unlock wording and
 *    the single-team rule, not only the inherited-route sentence that the
 *    existing policy test pins.
 * 4. An inherited route missing from the listing must be followed by the exact
 *    actionable next-step line, not a vague success claim.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  MODEL_CHOICE_UNLOCK_COMMANDS,
  formatModelChoiceList,
  modelChoiceSettingsHash,
  runModelChoiceAction,
  type ModelChoiceActionDeps,
  type ModelChoiceModeAccessor,
  type ModelChoiceRouteLike,
} from "../src/core/model-choice-action.js";
import {
  createModelChoiceAccessor,
  type ModelChoiceRowStore,
  type ModelChoiceState,
} from "../src/core/model-choice.js";
import {
  STOCK_WORKER_MODEL_CHOICE_LOCKED_ERROR,
  registerStockWorkerModelDefaultBridge,
  type StockWorkerToolDefinition,
} from "../src/adapter/stock-worker-model-default.js";
import {
  buildDispatcherPolicySection,
  type DispatcherOrigin,
} from "../src/core/policy/prompts.js";
import { assembleSessionPolicy } from "../src/core/policy/assembler.js";

const ROUTES: readonly ModelChoiceRouteLike[] = [
  { provider: "alpha", model: "a-1" },
  { provider: "beta", model: "b-2" },
];

const DEAD_ROUTE: ModelChoiceRouteLike = { provider: "delta", model: "d-9" };

const LOCKED_STATE: ModelChoiceState = { mode: "locked", routes: [] };

function memoryAccessor(
  initial: ModelChoiceState,
  events?: string[],
): { readonly accessor: ModelChoiceModeAccessor; readonly rows: ModelChoiceState[] } {
  let row: ModelChoiceState | undefined = initial;
  const rows: ModelChoiceState[] = [];
  const store: ModelChoiceRowStore = {
    key: "profile_lifecycle_failure_modes",
    read: () => row,
    write: async (next) => {
      events?.push(`row:${next.mode}`);
      row = next;
      rows.push(next);
    },
  };
  return { accessor: createModelChoiceAccessor(store), rows };
}

interface HeldSettingsWriter {
  readonly writeSettings: (routes: readonly ModelChoiceRouteLike[]) => Promise<void>;
  readonly started: Promise<void>;
  readonly written: ModelChoiceRouteLike[][];
  release(): void;
}

/**
 * Hold only the FIRST settings write so a second action can be submitted while
 * the first action owns the gate. Later writes resolve immediately.
 */
function heldFirstSettingsWrite(events: string[]): HeldSettingsWriter {
  const written: ModelChoiceRouteLike[][] = [];
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let entered!: () => void;
  const started = new Promise<void>((resolve) => {
    entered = resolve;
  });
  return {
    written,
    started,
    release,
    async writeSettings(routes) {
      written.push([...routes]);
      const index = written.length;
      events.push(`settings:start:${index}`);
      if (index === 1) {
        entered();
        await gate;
      }
      events.push(`settings:end:${index}`);
    },
  };
}

function depsFor(
  accessor: ModelChoiceModeAccessor,
  writeSettings: (routes: readonly ModelChoiceRouteLike[]) => Promise<void>,
): ModelChoiceActionDeps {
  return {
    accessor,
    listRoutes: async () => ({ kind: "listed", routes: ROUTES }),
    writeSettings,
  };
}

describe("model-choice lifecycle failure modes", () => {
  it("case 1: a lock during an in-flight worker call completes that call and refuses only the next explicit one", async () => {
    const { accessor } = memoryAccessor({ mode: "all", routes: [] });
    await accessor.refresh();
    assert.equal(accessor.isUnlocked(), true, "fixture starts unlocked");

    const agent = {};
    const originalCalls: Array<{ args: unknown; exec: unknown }> = [];
    let releaseOriginal!: (value: string) => void;
    const originalResult = new Promise<string>((resolve) => {
      releaseOriginal = resolve;
    });
    let markEntered!: () => void;
    const originalEntered = new Promise<void>((resolve) => {
      markEntered = resolve;
    });
    const original: StockWorkerToolDefinition = {
      name: "subagent",
      async execute(args, exec) {
        originalCalls.push({ args, exec });
        markEntered();
        return originalResult;
      },
    };

    let shadow: StockWorkerToolDefinition | undefined;
    const tools = {
      get: () => shadow ?? original,
      executable: () => shadow ?? original,
      register(definition: StockWorkerToolDefinition) {
        shadow = definition;
        return () => {
          if (shadow === definition) shadow = undefined;
        };
      },
    };
    const dispose = registerStockWorkerModelDefaultBridge({
      agent,
      tools,
      inherited: () => ({ definition: original, executable: original }),
      onToolsChange: () => () => {},
      getDefault: async () => ({ provider: "beta", model: "b-2" }),
      isModelChoiceUnlocked: () => accessor.isUnlocked(),
    });
    try {
      const bridge = shadow;
      assert.ok(bridge, "bridge registered the stock shadow");
      const controller = new AbortController();
      const exec = { agent, signal: controller.signal };

      const inFlight = bridge.execute({ prompt: "worker work" }, exec);
      await originalEntered;
      assert.equal(originalCalls.length, 1, "the original is actually running");

      // The original is parked. Lock the profile through the real action.
      const locked = await runModelChoiceAction("lock", "human", { accessor });
      assert.equal(locked.ok, true, locked.text);
      assert.equal(accessor.isUnlocked(), false);
      assert.equal(accessor.mode(), "locked");

      // Resolve the original while the profile is locked.
      releaseOriginal("original completed");
      assert.equal(await inFlight, "original completed", "an in-flight call is not cancelled or re-judged");
      assert.equal(controller.signal.aborted, false, "the bridge never aborts the caller's signal");
      assert.equal(originalCalls.length, 1);
      assert.deepEqual(originalCalls[0]?.args, { prompt: "worker work", provider: "beta", model: "b-2" });
      assert.equal(originalCalls[0]?.exec, exec, "the same exec reaches the original");

      // Only a call started AFTER the lock is refused.
      await assert.rejects(
        bridge.execute({ prompt: "next", provider: "alpha", model: "a-1" }, exec),
        (error: unknown) => {
          assert.ok(error instanceof Error);
          assert.equal(error.message, STOCK_WORKER_MODEL_CHOICE_LOCKED_ERROR);
          assert.ok(error.message.includes(MODEL_CHOICE_UNLOCK_COMMANDS));
          return true;
        },
      );
      assert.equal(originalCalls.length, 1, "the refused call never reaches the original");
    } finally {
      dispose();
    }
  });

  it("case 2a: a lock queued behind an in-flight unlock cannot interleave or overwrite the durable state", async () => {
    const events: string[] = [];
    const { accessor, rows } = memoryAccessor(LOCKED_STATE, events);
    await accessor.refresh();
    const writer = heldFirstSettingsWrite(events);
    const deps = depsFor(accessor, writer.writeSettings);

    const unlockPending = runModelChoiceAction("unlock", "human", deps, {
      routes: [ROUTES[0]!],
    });
    await writer.started;
    assert.deepEqual(events, ["settings:start:1"], "the first action owns the gate");
    assert.equal(accessor.mode(), "locked", "the settings write is not paired with a mode flip yet");
    assert.equal(rows.length, 0, "no durable mode row has been written yet");

    const lockPending = runModelChoiceAction("lock", "human", deps);
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.deepEqual(
      events,
      ["settings:start:1"],
      "the queued lock must not touch settings or state while unlock is in flight",
    );
    assert.equal(accessor.mode(), "locked", "the lock task is still waiting on the gate");
    assert.equal(rows.length, 0);

    writer.release();
    const unlocked = await unlockPending;
    assert.equal(unlocked.ok, true, unlocked.text);
    assert.ok(unlocked.text.includes("UNLOCKED in SUBSET mode"));
    // The queued lock may already have run by the time this continuation
    // resumes; the event log below proves the subset pair landed first.
    const locked = await lockPending;
    assert.equal(locked.ok, true, locked.text);

    // Exact event order: one settings/state pair per action, never interleaved.
    assert.deepEqual(events, [
      "settings:start:1",
      "settings:end:1",
      "row:subset",
      "row:locked",
    ]);
    assert.equal(rows.length, 2, "exactly one durable row write per action");
    assert.equal(rows[0]?.mode, "subset");
    assert.deepEqual(rows[0]?.routes, [ROUTES[0]!]);
    assert.equal(rows[1]?.mode, "locked");
    assert.deepEqual(rows[1]?.routes, [], "a locked row never carries a torn route list");

    // Last write wins: lock was requested second and owns the final mode.
    assert.equal(accessor.mode(), "locked");
    assert.equal(accessor.state().mode, "locked");
    assert.deepEqual(accessor.routes(), []);
    assert.deepEqual(writer.written, [[ROUTES[0]!]], "lock deliberately leaves the settings row alone");
  });

  it("case 2b: concurrent unlocks serialize their settings/state pairs and the second list wins whole", async () => {
    const events: string[] = [];
    const { accessor, rows } = memoryAccessor(LOCKED_STATE, events);
    await accessor.refresh();
    const writer = heldFirstSettingsWrite(events);
    const deps = depsFor(accessor, writer.writeSettings);

    const first = runModelChoiceAction("unlock", "human", deps, {
      routes: [ROUTES[0]!],
    });
    await writer.started;
    const second = runModelChoiceAction("unlock", "human", deps, {
      routes: [ROUTES[1]!],
    });
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.deepEqual(events, ["settings:start:1"], "the second unlock is still queued");
    assert.deepEqual(writer.written, [[ROUTES[0]!]]);

    writer.release();
    const [firstResult, secondResult] = await Promise.all([first, second]);
    assert.equal(firstResult.ok, true, firstResult.text);
    assert.equal(secondResult.ok, true, secondResult.text);

    assert.deepEqual(events, [
      "settings:start:1",
      "settings:end:1",
      "row:subset",
      "settings:start:2",
      "settings:end:2",
      "row:subset",
    ]);
    assert.equal(rows.length, 2);
    assert.deepEqual(rows[0]?.routes, [ROUTES[0]!]);
    assert.deepEqual(rows[1]?.routes, [ROUTES[1]!]);

    // The final durable pair is the second action's list in both halves.
    assert.equal(accessor.mode(), "subset");
    assert.deepEqual(accessor.routes(), [ROUTES[1]!]);
    assert.deepEqual(accessor.state().routes, [ROUTES[1]!]);
    assert.deepEqual(writer.written.at(-1), [ROUTES[1]!]);
    assert.equal(
      accessor.state().settingsHash,
      modelChoiceSettingsHash([ROUTES[1]!]),
      "the row fingerprint belongs to the same list as the final state",
    );
  });

  it("case 3: ZH dispatcher blocks carry per-route unlock wording and the single-team rule, not only the inherited line", () => {
    const inheritedLine = "默认只使用继承来的 `provider`、`model` 和推理等级。";
    for (const origin of ["user", "spawned"] as const satisfies readonly DispatcherOrigin[]) {
      const zh = buildDispatcherPolicySection(origin, 2, "zh");
      assert.equal(
        assembleSessionPolicy(true, origin, 2, "zh"),
        zh,
        `${origin}: assembled session policy must be the same ZH block`,
      );

      const routeBullet = zh
        .split("\n")
        .find((line) => line.startsWith("- 默认只使用继承来的"));
      assert.ok(routeBullet, `${origin}: inherited-route bullet is missing`);
      assert.ok(routeBullet.includes(inheritedLine), `${origin}: inherited line drifted`);

      // The per-route wording is in the SAME bullet, after the inherited line:
      // a lock is not "inherited only" as the only rule.
      const afterInherited = routeBullet.slice(
        routeBullet.indexOf(inheritedLine) + inheritedLine.length,
      );
      assert.ok(
        afterInherited.includes("/model-choice unlock [routes...]"),
        `${origin}: per-route human unlock wording`,
      );
      assert.ok(
        afterInherited.includes("`routes` 数组"),
        `${origin}: dispatcher unlock routes array`,
      );
      assert.ok(
        afterInherited.includes("列出的集合只解锁其中的路由"),
        `${origin}: per-route subset meaning`,
      );
      assert.ok(
        afterInherited.includes("其他路由会被宿主拒绝"),
        `${origin}: out-of-subset refusal`,
      );

      // The single-team rule is its own bullet in both dispatcher classes.
      assert.ok(
        zh.includes("- 如果这项工作只需要一个团队，就不要召唤调度器。"),
        `${origin}: single-team rule is missing from the ZH dispatcher block`,
      );
    }
  });

  it("case 4: a missing inherited route is followed by the exact actionable next step", async () => {
    const { accessor } = memoryAccessor(LOCKED_STATE);
    await accessor.refresh();
    const result = await runModelChoiceAction("list", "human", {
      accessor,
      listRoutes: async () => ({ kind: "listed", routes: ROUTES }),
      inheritedRoute: () => DEAD_ROUTE,
    });
    assert.equal(result.ok, true, result.text);
    assert.ok(
      !result.text.includes("[inherited route]"),
      "a missing inherited route must never be marked as listed",
    );

    const lines = result.text.split("\n");
    const missingAt = lines.findIndex((line) =>
      line.includes("delta/d-9 is not in this listing"),
    );
    assert.ok(missingAt >= 0, "the list names the missing inherited route");

    const nextStep = lines[missingAt + 1];
    assert.equal(
      nextStep,
      "Model choice is currently LOCKED. Run status for the next step.",
      "the missing-route notice must be followed by the pinned actionable line",
    );
    assert.ok(
      result.text.endsWith("Run status for the next step."),
      "the list ends on the next-step pointer, not on a success claim",
    );

    // The pure formatter is the same contract, independent of the runner.
    const copy = formatModelChoiceList(
      { kind: "listed", routes: ROUTES },
      DEAD_ROUTE,
      "locked",
    );
    assert.equal(copy.ok, true);
    assert.ok(copy.text.includes("delta/d-9 is not in this listing"));
    assert.ok(copy.text.endsWith("Model choice is currently LOCKED. Run status for the next step."));
  });
});
