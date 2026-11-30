/**
 * Teardown restore seam for the uncommitted model-choice feature: the
 * pre-plugin row is captured at boot and put back only while it still equals
 * the plugin's last write.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { AdapterContext } from "../src/adapter/cordis-dsh-host.js";
import {
  createSubagentModelSelectionSettingsSeam,
  NEUTRAL_SUBAGENT_MODEL_SELECTION_SETTINGS,
  restoreSubagentModelSelectionSettings,
  SUBAGENT_MODEL_SELECTION_SETTINGS_NAMESPACE,
  type SubagentModelSelectionBootRow,
  type SubagentModelSelectionLastWritten,
  type SubagentModelSelectionPayload,
  type SubagentModelSelectionSnapshot,
} from "../src/adapter/model-choice-settings.js";
import { createModelChoiceSettingsWriteGate } from "../src/plugin.js";
import {
  hashRoutes,
  reconcileModelChoice,
  type ModelChoiceReconcileAccessor,
} from "../src/core/model-choice-reconcile.js";

const NS = SUBAGENT_MODEL_SELECTION_SETTINGS_NAMESPACE;
const ALPHA = { provider: "alpha", model: "a-1" };
const BETA = { provider: "beta", model: "b-2" };

interface Row {
  readonly ns: string;
  value: unknown;
  revision: number;
}

function payload(
  enabled: boolean,
  routes: readonly { provider: string; model: string }[],
): SubagentModelSelectionPayload {
  return { enabled, allowedModels: routes.map((route) => ({ ...route })) };
}

function harness(
  initial: readonly Row[],
  options: {
    readonly conflicts?: number;
    readonly unavailable?: boolean;
    /** Hold every update until this settles (in-flight ordering tests). */
    readonly updateGate?: Promise<void>;
    /** Never settle any update (restore-timeout tests). */
    readonly hangWrites?: boolean;
    /** Never settle the FIRST update; later updates work (drain tests). */
    readonly hangFirstWrite?: boolean;
  } = {},
) {
  const rows = initial.map((row) => ({ ...row }));
  const updates: Array<{ readonly patch: unknown; readonly revision?: number }> =
    [];
  let conflicts = options.conflicts ?? 0;
  let updateCalls = 0;
  const service = {
    describe: () => rows.map((row) => ({ ...row })),
    update: async (namespace: string, patch: object, revision?: number) => {
      const call = updateCalls;
      updateCalls += 1;
      if (
        options.hangWrites === true ||
        (options.hangFirstWrite === true && call === 0)
      ) {
        return new Promise<void>(() => {});
      }
      if (options.updateGate !== undefined) await options.updateGate;
      if (conflicts > 0) {
        conflicts -= 1;
        const error = new Error("row changed");
        error.name = "SettingsConflictError";
        throw error;
      }
      updates.push({
        patch,
        ...(revision === undefined ? {} : { revision }),
      });
      const index = rows.findIndex((row) => row.ns === namespace);
      if (index >= 0) {
        const current = rows[index]!;
        rows[index] = {
          ns: namespace,
          value: { ...(current.value as object), ...patch },
          revision: current.revision + 1,
        };
      } else {
        rows.push({ ns: namespace, value: { ...patch }, revision: 1 });
      }
    },
  };
  const ctx = {
    get: (name: string) =>
      !options.unavailable && name === "settings" ? service : undefined,
  } as unknown as AdapterContext;
  return {
    seam: createSubagentModelSelectionSettingsSeam(ctx),
    rows,
    updates,
  };
}

function bootValid(route = ALPHA): SubagentModelSelectionBootRow {
  return {
    status: "valid",
    payload: payload(false, [route]),
    revision: 1,
  };
}

function lastWritten(route = ALPHA): SubagentModelSelectionLastWritten {
  return { payload: payload(false, [route]), revision: 1 };
}

describe("model-choice settings snapshot", () => {
  it("classifies absent, valid, enabled-empty and malformed rows", () => {
    assert.equal(harness([]).seam.inspect().status, "absent");

    const valid = harness([
      { ns: NS, value: { enabled: false, allowedModels: [ALPHA] }, revision: 3 },
    ]).seam.inspect();
    assert.equal(valid.status, "valid");
    if (valid.status === "valid") {
      assert.equal(valid.payload.enabled, false);
      assert.deepEqual(valid.payload.allowedModels, [ALPHA]);
      assert.equal(valid.revision, 3);
    }

    const enabledEmpty = harness([
      { ns: NS, value: { enabled: true, allowedModels: [] }, revision: 4 },
    ]).seam.inspect();
    assert.equal(enabledEmpty.status, "invalid");

    const duplicate = harness([
      {
        ns: NS,
        value: { enabled: true, allowedModels: [ALPHA, ALPHA] },
        revision: 5,
      },
    ]).seam.inspect();
    assert.equal(duplicate.status, "invalid");
  });

  it("reads unreadable when no settings service is mounted", () => {
    const state = harness([], { unavailable: true }).seam.inspect();
    assert.equal(state.status, "unreadable");
  });
});

describe("restoreSubagentModelSelectionSettings", () => {
  it("writes the captured boot payload back when the row is unchanged", async () => {
    const state = harness([
      { ns: NS, value: { enabled: false, allowedModels: [ALPHA] }, revision: 2 },
    ]);
    const warnings: string[] = [];
    const outcome = await restoreSubagentModelSelectionSettings(
      state.seam,
      bootValid(),
      lastWritten(),
      (message) => warnings.push(message),
    );

    assert.equal(outcome.kind, "restored-boot");
    assert.equal(warnings.length, 0);
    assert.deepEqual(state.updates[0]?.patch, {
      enabled: false,
      allowedModels: [ALPHA],
    });
  });

  it("writes neutral when the pre-plugin row was absent", async () => {
    const state = harness([
      { ns: NS, value: { enabled: false, allowedModels: [ALPHA] }, revision: 2 },
    ]);
    const outcome = await restoreSubagentModelSelectionSettings(
      state.seam,
      { status: "absent" },
      lastWritten(),
      () => {},
    );

    assert.equal(outcome.kind, "restored-neutral");
    assert.deepEqual(state.updates[0]?.patch, {
      enabled: false,
      allowedModels: [],
    });
  });

  it("writes neutral when the pre-plugin row was invalid", async () => {
    const state = harness([
      { ns: NS, value: { enabled: false, allowedModels: [] }, revision: 2 },
    ]);
    const outcome = await restoreSubagentModelSelectionSettings(
      state.seam,
      { status: "invalid", detail: "enabled with an empty allowlist" },
      { payload: NEUTRAL_SUBAGENT_MODEL_SELECTION_SETTINGS, revision: 2 },
      () => {},
    );

    assert.equal(outcome.kind, "restored-neutral");
    assert.deepEqual(state.updates[0]?.patch, NEUTRAL_SUBAGENT_MODEL_SELECTION_SETTINGS);
  });

  it("leaves a row that changed after the last write untouched and logs it", async () => {
    const state = harness([
      { ns: NS, value: { enabled: true, allowedModels: [BETA] }, revision: 9 },
    ]);
    const warnings: string[] = [];
    const outcome = await restoreSubagentModelSelectionSettings(
      state.seam,
      bootValid(ALPHA),
      lastWritten(ALPHA),
      (message) => warnings.push(message),
    );

    assert.equal(outcome.kind, "left-external-edit");
    assert.equal(state.updates.length, 0);
    assert.equal(warnings.length, 1);
    assert.match(warnings[0]!, /changed after the plugin's last write/);
    assert.match(warnings[0]!, /left untouched/);
  });

  it("does nothing when the row is absent", async () => {
    const state = harness([]);
    const warnings: string[] = [];
    const outcome = await restoreSubagentModelSelectionSettings(
      state.seam,
      { status: "absent" },
      lastWritten(),
      (message) => warnings.push(message),
    );

    assert.equal(outcome.kind, "left-absent");
    assert.equal(state.updates.length, 0);
    assert.equal(warnings.length, 0);
  });

  it("heals an invalid row it never wrote and logs the heal", async () => {
    const state = harness([
      { ns: NS, value: { enabled: true, allowedModels: [] }, revision: 3 },
    ]);
    const warnings: string[] = [];
    const outcome = await restoreSubagentModelSelectionSettings(
      state.seam,
      { status: "invalid", detail: "enabled with an empty allowlist" },
      undefined,
      (message) => warnings.push(message),
    );

    assert.equal(outcome.kind, "healed-invalid");
    assert.equal(state.updates.length, 1);
    assert.deepEqual(state.updates[0]?.patch, NEUTRAL_SUBAGENT_MODEL_SELECTION_SETTINGS);
    assert.deepEqual(state.rows[0]?.value, NEUTRAL_SUBAGENT_MODEL_SELECTION_SETTINGS);
    assert.equal(warnings.length, 1);
    assert.match(warnings[0]!, /is invalid/);
    assert.match(warnings[0]!, /healed to the neutral payload/);
  });

  it("heals an externally invalid row that differs from the last write", async () => {
    const state = harness([
      { ns: NS, value: { enabled: true, allowedModels: [] }, revision: 9 },
    ]);
    const warnings: string[] = [];
    const outcome = await restoreSubagentModelSelectionSettings(
      state.seam,
      bootValid(ALPHA),
      lastWritten(ALPHA),
      (message) => warnings.push(message),
    );

    assert.equal(outcome.kind, "healed-invalid");
    assert.equal(state.updates.length, 1);
    assert.deepEqual(state.updates[0]?.patch, NEUTRAL_SUBAGENT_MODEL_SELECTION_SETTINGS);
    assert.deepEqual(state.rows[0]?.value, NEUTRAL_SUBAGENT_MODEL_SELECTION_SETTINGS);
    assert.match(warnings[0]!, /native DSH throws|is invalid/);
  });

  it("bounds a hung restore write, logs recovery, and still finishes teardown", async () => {
    const state = harness(
      [
        {
          ns: NS,
          value: { enabled: false, allowedModels: [ALPHA] },
          revision: 2,
        },
      ],
      { hangWrites: true },
    );
    const warnings: string[] = [];
    const started = Date.now();
    const outcome = await restoreSubagentModelSelectionSettings(
      state.seam,
      bootValid(ALPHA),
      lastWritten(ALPHA),
      (message) => warnings.push(message),
      { writeTimeoutMs: 20 },
    );

    assert.equal(outcome.kind, "write-timeout");
    if (outcome.kind === "write-timeout") {
      assert.equal(outcome.attempted, "boot");
      assert.equal(outcome.timeoutMs, 20);
    }
    assert.equal(state.updates.length, 0);
    assert.equal(warnings.length, 1);
    assert.match(warnings[0]!, /did not finish within 20ms/);
    assert.match(warnings[0]!, /bounded restore write/);
    assert.match(warnings[0]!, /Recovery/);
    assert.ok(Date.now() - started < 1000, "teardown-style restore resolves promptly");
  });

  it("corrects a late write that lands after restore with one re-inspect", async () => {
    const initial = payload(false, [ALPHA]);
    const widened = payload(true, [ALPHA, BETA]);
    const snapshots: readonly SubagentModelSelectionSnapshot[] = [
      { status: "valid", payload: initial, revision: 2 },
      { status: "valid", payload: widened, revision: 3 },
      { status: "valid", payload: initial, revision: 4 },
    ];
    const writes: SubagentModelSelectionPayload[] = [];
    let reads = 0;
    const seam = {
      inspect: () => {
        const snapshot = snapshots[Math.min(reads, snapshots.length - 1)]!;
        reads += 1;
        return snapshot;
      },
      write: async (next: SubagentModelSelectionPayload) => {
        writes.push(next);
        return writes.length;
      },
    };
    const warnings: string[] = [];
    const outcome = await restoreSubagentModelSelectionSettings(
      seam,
      bootValid(),
      lastWritten(),
      (message) => warnings.push(message),
    );

    assert.equal(outcome.kind, "restored-boot");
    assert.equal(writes.length, 2, "one restore write plus one correction write");
    assert.deepEqual(writes[0], payload(false, [ALPHA]));
    assert.deepEqual(writes[1], payload(false, [ALPHA]));
    assert.equal(warnings.length, 1);
    assert.match(warnings[0]!, /late settings write landed after restore/);
    assert.match(warnings[0]!, /rewritten once to the restored value/);
  });

  it("logs the residual and stops after one late-write correction", async () => {
    const initial = payload(false, [ALPHA]);
    const widened = payload(true, [ALPHA, BETA]);
    const snapshots: readonly SubagentModelSelectionSnapshot[] = [
      { status: "valid", payload: initial, revision: 2 },
      { status: "valid", payload: widened, revision: 3 },
      { status: "valid", payload: widened, revision: 4 },
    ];
    const writes: SubagentModelSelectionPayload[] = [];
    let reads = 0;
    const seam = {
      inspect: () => {
        const snapshot = snapshots[Math.min(reads, snapshots.length - 1)]!;
        reads += 1;
        return snapshot;
      },
      write: async (next: SubagentModelSelectionPayload) => {
        writes.push(next);
        return writes.length;
      },
    };
    const warnings: string[] = [];
    const outcome = await restoreSubagentModelSelectionSettings(
      seam,
      bootValid(),
      lastWritten(),
      (message) => warnings.push(message),
    );

    assert.equal(outcome.kind, "restored-boot");
    assert.equal(writes.length, 2, "no loop: only one correction write");
    assert.equal(warnings.length, 2);
    assert.match(warnings[1]!, /still landed after one correction/);
    assert.match(warnings[1]!, /no further write was attempted/);
  });

  it("logs the manual neutral repair and never throws on a second conflict", async () => {
    const state = harness(
      [
        { ns: NS, value: { enabled: false, allowedModels: [ALPHA] }, revision: 2 },
      ],
      { conflicts: 2 },
    );
    const warnings: string[] = [];
    const outcome = await restoreSubagentModelSelectionSettings(
      state.seam,
      { status: "absent" },
      lastWritten(),
      (message) => warnings.push(message),
    );

    assert.equal(outcome.kind, "write-failed");
    assert.equal(state.updates.length, 0);
    assert.equal(warnings.length, 1);
    assert.match(warnings[0]!, /subagent-model-selection-settings/);
    assert.match(warnings[0]!, /"enabled":false/);
    assert.match(warnings[0]!, /Recovery/);
  });
});


describe("model-choice teardown write block", () => {
  it("a reconcile write after teardown starts records no update and keeps the restored row", async () => {
    const state = harness([
      {
        ns: NS,
        value: { enabled: true, allowedModels: [ALPHA] },
        revision: 1,
      },
    ]);
    const warnings: string[] = [];
    const gate = createModelChoiceSettingsWriteGate(state.seam, (message) =>
      warnings.push(message),
    );
    // One ordinary plugin write sets the lastWritten marker.
    await gate.write({ enabled: true, allowedModels: [BETA] });
    assert.equal(state.updates.length, 1);

    // Teardown starts: block the choke, then restore writes via the seam.
    gate.block();
    await state.seam.write(NEUTRAL_SUBAGENT_MODEL_SELECTION_SETTINGS);
    assert.equal(state.updates.length, 2);
    assert.deepEqual(state.rows[0]?.value, {
      enabled: false,
      allowedModels: [],
    });

    // A session created during unload drives reconcile-all; its write must
    // be refused, not re-open the row.
    const accessor: ModelChoiceReconcileAccessor = {
      mode: () => "all",
      routes: () => [],
      state: () => ({ mode: "all", routes: [] }),
      setMode: async () => {},
    };
    const outcome = await reconcileModelChoice({
      accessor,
      listRoutes: async () => ({ kind: "listed", routes: [ALPHA] }),
      readSettings: async () => undefined,
      // Force the reconcile into its heal path so it actually attempts a
      // settings write after the block.
      inspectSettings: async () => ({
        kind: "invalid",
        detail: "enabled with an empty allowlist",
      }),
      writeSettings: async (routes) => {
        await gate.write({ enabled: true, allowedModels: routes });
      },
      writeNeutralSettings: async () => {
        await gate.write(NEUTRAL_SUBAGENT_MODEL_SELECTION_SETTINGS);
      },
    });

    // The restored neutral row makes the unlocked-mode reconcile relock; its
    // neutral write is the reconcile-driven write the gate must refuse, which
    // must abort the transaction rather than commit "locked" over the row.
    assert.equal(outcome.decision, "error");
    assert.match(outcome.reason!, /was not written because teardown\/restore had already begun/);
    assert.equal(state.updates.length, 2);
    assert.deepEqual(state.rows[0]?.value, {
      enabled: false,
      allowedModels: [],
    });
    assert.equal(warnings.length, 1);
    assert.match(warnings[0]!, /write skipped: teardown\/restore has begun/);
  });

  it("a blocked reconcile write commits no setMode and no settings hash", async () => {
    const state = harness([
      {
        ns: NS,
        value: { enabled: true, allowedModels: [ALPHA] },
        revision: 1,
      },
    ]);
    const gate = createModelChoiceSettingsWriteGate(state.seam, () => {});
    const calls: Array<{ readonly mode: string; readonly settingsHash?: string }> =
      [];
    const accessor: ModelChoiceReconcileAccessor = {
      mode: () => "all",
      routes: () => [],
      state: () => ({
        mode: "all",
        routes: [],
        settingsHash: hashRoutes([ALPHA]),
      }),
      setMode: async (mode, _routes, _updatedBy, settingsHash) => {
        calls.push(
          settingsHash === undefined ? { mode } : { mode, settingsHash },
        );
      },
    };
    gate.block();
    const outcome = await reconcileModelChoice({
      accessor,
      listRoutes: async () => ({ kind: "listed", routes: [ALPHA] }),
      readSettings: async () => ({ routes: [ALPHA] }),
      inspectSettings: async () => ({
        kind: "valid",
        enabled: true,
        routes: [ALPHA],
      }),
      writeSettings: async (routes) => {
        await gate.write({ enabled: true, allowedModels: routes });
      },
      writeNeutralSettings: async () => {
        await gate.write(NEUTRAL_SUBAGENT_MODEL_SELECTION_SETTINGS);
      },
    });

    assert.equal(outcome.decision, "error");
    assert.equal(calls.length, 0, "no durable mode/hash commit after a blocked write");
    assert.equal(state.updates.length, 0, "the settings row was never written");
    assert.match(outcome.reason!, /reconcile was aborted/);
    assert.match(outcome.reason!, /settings hash .* left unchanged/);
  });

  it("a blocked relock write does not commit locked over the durable unlock", async () => {
    const state = harness([
      {
        ns: NS,
        value: { enabled: true, allowedModels: [] },
        revision: 1,
      },
    ]);
    const gate = createModelChoiceSettingsWriteGate(state.seam, () => {});
    const calls: string[] = [];
    const accessor: ModelChoiceReconcileAccessor = {
      mode: () => "all",
      routes: () => [],
      state: () => ({ mode: "all", routes: [] }),
      setMode: async (mode) => {
        calls.push(mode);
      },
    };
    gate.block();
    const outcome = await reconcileModelChoice({
      accessor,
      listRoutes: async () => ({ kind: "listed", routes: [ALPHA] }),
      readSettings: async () => ({ routes: [ALPHA] }),
      inspectSettings: async () => ({
        kind: "invalid",
        detail: "enabled with an empty allowlist",
      }),
      writeSettings: async (routes) => {
        await gate.write({ enabled: true, allowedModels: routes });
      },
      writeNeutralSettings: async () => {
        await gate.write(NEUTRAL_SUBAGENT_MODEL_SELECTION_SETTINGS);
      },
    });

    assert.equal(outcome.decision, "error");
    assert.equal(calls.length, 0, "no durable 'locked' over the existing unlock");
    assert.equal(state.updates.length, 0);
    assert.match(outcome.reason!, /reconcile was aborted/);
  });
});

describe("model-choice teardown ordering", () => {
  it("drains an in-flight write before restore, so the restored row wins", async () => {
    let release!: () => void;
    const updateGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const state = harness(
      [
        {
          ns: NS,
          value: { enabled: false, allowedModels: [ALPHA] },
          revision: 2,
        },
      ],
      { updateGate },
    );
    const warnings: string[] = [];
    const gate = createModelChoiceSettingsWriteGate(state.seam, (message) =>
      warnings.push(message),
    );
    // Capture the pre-plugin row, then start a write that cannot settle yet.
    gate.inspect();
    const inFlight = gate.write({ enabled: true, allowedModels: [BETA] });
    await new Promise<void>((resolve) => setImmediate(resolve));

    // Teardown order: block, then drain in-flight writes.
    gate.block();
    let drained = false;
    const drain = gate.settleWrites().then(() => {
      drained = true;
    });
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.equal(drained, false, "drain waits for the in-flight write");
    assert.equal(state.updates.length, 0, "the write is still in flight");

    release();
    await inFlight;
    await drain;
    assert.equal(drained, true, "the drain settles once the write does");
    assert.equal(state.updates.length, 1, "the in-flight update landed");

    // Only now does the restore inspect the row; without the drain it would
    // have seen no last write and left the late settle in place.
    const outcome = await restoreSubagentModelSelectionSettings(
      state.seam,
      gate.bootRow(),
      gate.lastWritten(),
      (message) => warnings.push(message),
    );
    assert.equal(outcome.kind, "restored-boot");
    assert.equal(state.updates.length, 2);
    assert.deepEqual(state.rows[0]?.value, {
      enabled: false,
      allowedModels: [ALPHA],
    });
  });

  it("bounds a hung in-flight write, logs, and still runs the restore", async () => {
    const state = harness(
      [
        {
          ns: NS,
          value: { enabled: true, allowedModels: [] },
          revision: 7,
        },
      ],
      { hangFirstWrite: true },
    );
    const warnings: string[] = [];
    const gate = createModelChoiceSettingsWriteGate(state.seam, (message) =>
      warnings.push(message),
    );
    gate.inspect();
    const inFlight = gate.write({ enabled: true, allowedModels: [BETA] });
    await new Promise<void>((resolve) => setImmediate(resolve));

    gate.block();
    const started = Date.now();
    await gate.settleWrites(20);
    assert.ok(Date.now() - started < 1000, "drain timeout releases teardown");
    assert.equal(warnings.length, 1);
    assert.ok(warnings[0]!.includes(NS), "drain log names the settings namespace");
    assert.match(warnings[0]!, /did not drain within 20ms/);
    assert.equal(state.updates.length, 0, "the stuck write never landed");

    const outcome = await restoreSubagentModelSelectionSettings(
      state.seam,
      gate.bootRow(),
      gate.lastWritten(),
      (message) => warnings.push(message),
    );
    assert.equal(outcome.kind, "healed-invalid");
    assert.equal(state.updates.length, 1, "restore ran after the bounded drain");
    assert.deepEqual(
      state.rows[0]?.value,
      NEUTRAL_SUBAGENT_MODEL_SELECTION_SETTINGS,
    );
    assert.match(warnings[1]!, /healed to the neutral payload/);
    void inFlight;
  });
});
