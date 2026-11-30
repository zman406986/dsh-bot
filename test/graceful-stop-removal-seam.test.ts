/**
 * The model-choice row is a shared DSH row: a graceful stop that hands the
 * tree to dsh before this plugin's disposer runs cannot write through the
 * settings service, so a widened row would survive. The hook holds dsh's
 * signal listeners, restores the row while the app is still up, and only then
 * re-emits the signal.
 *
 * One behavior test: a SIGTERM on a widened row restores it before dsh's own
 * shutdown listener sees the signal. It drives the shipped hook and the real
 * restore through a fake process and a fake settings row.
 */
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "node:test";

import {
  installGracefulStopRestore,
  type GracefulStopProcessLike,
} from "../src/adapter/graceful-stop-restore.js";
import {
  restoreSubagentModelSelectionSettings,
  type SubagentModelSelectionPayload,
  type SubagentModelSelectionSnapshot,
} from "../src/adapter/model-choice-settings.js";

const WIDENED: SubagentModelSelectionPayload = {
  enabled: true,
  allowedModels: [{ provider: "deepseek", model: "deepseek-chat" }],
};
const BOOT: SubagentModelSelectionPayload = {
  enabled: true,
  allowedModels: [],
};

test("a graceful stop restores the widened stock row before dsh shuts down", async () => {
  const emitter = new EventEmitter();
  // EventEmitter's listener type is narrower than the injectable process seam.
  const fakeProcess: GracefulStopProcessLike = {
    listeners: (event) =>
      emitter.listeners(event) as Array<(...args: unknown[]) => unknown>,
    removeListener: (event, listener) => emitter.removeListener(event, listener),
    on: (event, listener) => emitter.on(event, listener),
    prependListener: (event, listener) => emitter.prependListener(event, listener),
    emit: (event, ...args) => emitter.emit(event, ...args),
  };
  let row: SubagentModelSelectionSnapshot = {
    status: "valid",
    payload: WIDENED,
    revision: 2,
  };

  // dsh's own shutdown controller is already listening when the plugin loads.
  let rowWhenDshSawSignal: SubagentModelSelectionSnapshot | undefined;
  const dshSawSignal = new Promise<void>((resolve) => {
    emitter.on("SIGTERM", () => {
      rowWhenDshSawSignal = row;
      resolve();
    });
  });

  const seam = {
    inspect: (): SubagentModelSelectionSnapshot => row,
    write: async (payload: SubagentModelSelectionPayload): Promise<number> => {
      row = { status: "valid", payload, revision: 3 };
      return 3;
    },
  };
  const warnings: string[] = [];
  const hook = installGracefulStopRestore({
    process: fakeProcess,
    restore: () =>
      restoreSubagentModelSelectionSettings(
        seam,
        { status: "valid", payload: BOOT, revision: 1 },
        { payload: WIDENED, revision: 2 },
        (message) => warnings.push(message),
      ).then(() => undefined),
  });

  fakeProcess.emit("SIGTERM");
  await dshSawSignal;

  assert.deepEqual(
    rowWhenDshSawSignal,
    { status: "valid", payload: BOOT, revision: 3 },
    "the row is back at its pre-plugin payload before dsh disposes",
  );
  assert.deepEqual(row, rowWhenDshSawSignal, "the durable row matches what dsh saw");
  assert.deepEqual(warnings, [], "a completed restore is silent");
  assert.equal(
    fakeProcess.listeners("SIGTERM").length,
    1,
    "the hook handed the signal back exactly once",
  );
  hook.dispose();
});
