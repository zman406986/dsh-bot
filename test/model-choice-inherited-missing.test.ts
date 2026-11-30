/**
 * Regression pin for the inherited-route guidance on `model_choice status`.
 *
 * `list` already names an inherited route that is absent from the catalog, but
 * `status` used to end on the generic "Run status for the next step" pointer
 * even when that route had vanished. Status now appends one actionable line:
 *
 *   Inherited route "provider/model" is no longer available. Unlock a listed
 *   route and start a new chat to use it.
 *
 * The line is emitted only when the catalog is readable and the inherited
 * route is provably absent. An unavailable catalog (or an unreadable
 * provider) never turns into a missing-route claim; the note is omitted.
 *
 * Offline only: a fake in-memory accessor and fake catalog seams. Every
 * provider/model id here is synthetic.
 */
import { strict as assert } from "node:assert";
import { test } from "node:test";

import {
  runModelChoiceAction,
  type ModelChoiceActionDeps,
  type ModelChoiceModeAccessor,
  type ModelChoiceRouteLike,
} from "../src/core/model-choice-action.js";
import type {
  ModelChoiceMode,
  ModelChoiceState,
} from "../src/core/model-choice.js";

const LIVE_A: ModelChoiceRouteLike = {
  provider: "synthetic-alpha",
  model: "model-live-a",
};
const LIVE_B: ModelChoiceRouteLike = {
  provider: "synthetic-beta",
  model: "model-live-b",
};
const GONE: ModelChoiceRouteLike = {
  provider: "synthetic-gone",
  model: "model-retired",
};
const LIVE_ROUTES: readonly ModelChoiceRouteLike[] = [LIVE_A, LIVE_B];

/** The exact added line: names the route, then the action that can fix it. */
function missingInheritedLine(route: ModelChoiceRouteLike): string {
  return `Inherited route "${route.provider}/${route.model}" is no longer available. Unlock a listed route and start a new chat to use it.`;
}

/** Structural accessor; no DSH store and no real model-choice row. */
function fakeAccessor(
  mode: ModelChoiceMode,
  routes: readonly ModelChoiceRouteLike[] = [],
): ModelChoiceModeAccessor {
  let current: ModelChoiceState = {
    mode,
    routes: mode === "subset" ? [...routes] : [],
  };
  return {
    mode: () => current.mode,
    routes: () => current.routes,
    isUnlocked: () => current.mode !== "locked",
    state: () => current,
    refresh: async () => current,
    whenReady: async () => undefined,
    setMode: async (nextMode, nextRoutes, actor, settingsHash) => {
      current = {
        mode: nextMode,
        routes: nextMode === "subset" ? [...nextRoutes] : [],
        updatedAt: "2026-11-30T00:00:00.000Z",
        updatedBy: actor,
        ...(settingsHash === undefined ? {} : { settingsHash }),
      };
      return current;
    },
  };
}

function depsFor(
  accessor: ModelChoiceModeAccessor,
  listRoutes: ModelChoiceActionDeps["listRoutes"],
  inheritedRoute?: ModelChoiceActionDeps["inheritedRoute"],
): ModelChoiceActionDeps {
  return {
    accessor,
    ...(listRoutes === undefined ? {} : { listRoutes }),
    ...(inheritedRoute === undefined ? {} : { inheritedRoute }),
    // Only used by the live projection sync in unlocked modes.
    writeSettings: async () => undefined,
  };
}

test("1. locked status names a missing inherited route and the next step", async () => {
  const accessor = fakeAccessor("locked");
  const result = await runModelChoiceAction(
    "status",
    "human",
    depsFor(
      accessor,
      async () => ({ kind: "listed", routes: LIVE_ROUTES }),
      () => GONE,
    ),
  );

  assert.equal(result.ok, true);
  const expected = missingInheritedLine(GONE);
  assert.equal(
    result.text.split("\n").filter((line) => line === expected).length,
    1,
    "the missing inherited route is named exactly once",
  );
  assert.ok(
    result.text.includes("Model choice is LOCKED (profile-wide, durable)."),
    "the normal locked status line is unchanged",
  );
  assert.ok(
    result.text.includes("Next step: run list to see the live routes"),
    "the normal locked next-step line is unchanged",
  );
  assert.ok(
    result.text.includes("Unlock a listed route and start a new chat to use it."),
    "the added line is actionable, not the generic status pointer",
  );
});

test("2. an inherited route still in the catalog adds no missing line", async () => {
  const accessor = fakeAccessor("locked");
  const result = await runModelChoiceAction(
    "status",
    "human",
    depsFor(
      accessor,
      async () => ({ kind: "listed", routes: LIVE_ROUTES }),
      () => LIVE_A,
    ),
  );

  assert.equal(result.ok, true);
  assert.ok(result.text.includes("Model choice is LOCKED"));
  assert.ok(!result.text.includes("is no longer available"));
  assert.ok(!result.text.includes("Inherited route"));
});

test("3. an unavailable catalog never claims the inherited route is missing", async () => {
  const accessor = fakeAccessor("locked");
  const result = await runModelChoiceAction(
    "status",
    "human",
    depsFor(
      accessor,
      async () => ({ kind: "unavailable" }),
      () => GONE,
    ),
  );

  assert.equal(result.ok, true);
  assert.ok(result.text.includes("Model choice is LOCKED"));
  assert.ok(
    !result.text.includes("is no longer available"),
    "no catalog means no missing-route claim",
  );
  assert.ok(
    !result.text.includes(`${GONE.provider}/${GONE.model}`),
    "the route is omitted rather than named as dead",
  );
  assert.ok(
    !result.text.includes("Warning:"),
    "the locked copy gains no catalog warning",
  );
});

test("4. all and subset status keep their normal lines", async () => {
  const all = fakeAccessor("all");
  const allResult = await runModelChoiceAction(
    "status",
    "human",
    depsFor(
      all,
      async () => ({ kind: "listed", routes: LIVE_ROUTES }),
      () => GONE,
    ),
  );
  assert.equal(allResult.ok, true);
  assert.ok(allResult.text.includes("Model choice is UNLOCKED in ALL mode"));
  assert.ok(
    allResult.text.includes("2 route(s) unlocked (all live routes allowed)"),
  );
  assert.ok(allResult.text.includes("run lock to relock"));
  assert.ok(allResult.text.includes(missingInheritedLine(GONE)));

  const subset = fakeAccessor("subset", [LIVE_A, GONE]);
  const subsetResult = await runModelChoiceAction(
    "status",
    "human",
    depsFor(
      subset,
      async () => ({ kind: "listed", routes: LIVE_ROUTES }),
      () => GONE,
    ),
  );
  assert.equal(subsetResult.ok, true);
  assert.ok(
    subsetResult.text.includes("Model choice is UNLOCKED in SUBSET mode"),
  );
  assert.ok(subsetResult.text.includes("1 of 2 chosen route(s) unlocked"));
  assert.ok(
    subsetResult.text.includes(
      "Chosen: synthetic-alpha/model-live-a, synthetic-gone/model-retired",
    ),
  );
  assert.ok(
    subsetResult.text.includes(
      "Missing from the live catalog: synthetic-gone/model-retired",
    ),
  );
  assert.ok(subsetResult.text.includes("run lock to relock"));
});
