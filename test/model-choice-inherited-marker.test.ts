/**
 * Regression pin for the inherited-route marker on `model_choice list` rows.
 *
 * `currentRouteFor(sessionId)` marks the INVOKING session's own live model
 * selection: `parents` maps a session id to that same session's live
 * dispatcher agent, so the function never consults the summoner. A child's
 * route is fixed by the creation request/options, so a later summoner/model
 * switch cannot move the child's marker.
 *
 * No production row carries a `creationRoute` field today: the durable
 * dispatcher mark stores only `workerModel` (that dispatcher's default for
 * workers). The fallback a row without a creation route takes is exactly
 * today's path — read the live route, or show no marker when the session is
 * not live — and test 3 pins that.
 */
import { strict as assert } from "node:assert";
import { test } from "node:test";

import {
  createCordisDshHost,
  type AdapterContext,
  type AgentLike,
  type AgentOptionsLike,
  type CordisDshHost,
} from "../src/adapter/cordis-dsh-host.js";
import {
  formatModelChoiceList,
  type ModelChoiceCatalogView,
} from "../src/core/model-choice-action.js";
import type { ModelRoute } from "../src/core/types.js";

const ROUTE_A: ModelRoute = { provider: "provider-a", model: "model-a" };
const ROUTE_B: ModelRoute = { provider: "provider-b", model: "model-b" };
const ROUTE_C: ModelRoute = { provider: "provider-c", model: "model-c" };

/**
 * Minimal host context: `currentRouteFor` reads its own `parents` map and
 * never touches these services. `on` exists because construction registers
 * listeners; nothing here is exercised by the marker path.
 */
function createHost(agents?: ReadonlyMap<string, AgentLike>): CordisDshHost {
  const ctx = {
    agents: { get: (sessionId: unknown) => agents?.get(String(sessionId)) },
    jobs: { list: () => [] },
    storageDomain: {
      open: async (): Promise<never> => {
        throw new Error("storage is not used by the inherited-route marker");
      },
    },
    on: () => () => {},
  };
  return createCordisDshHost(ctx as unknown as AdapterContext);
}

interface FakeAgent extends AgentLike {
  /** A UI model switch: the selection the next request will use. */
  switchRoute(route: ModelRoute): void;
  /** The route frozen into the agent's creation request/options. */
  readonly options: AgentOptionsLike;
}

/**
 * Fake structural agent. `requestHeader` keeps answering the creation route
 * even after a switch, which is the real shape: the header is the last
 * request's resolved config until the next turn, while `model.current()` is
 * the selection the next turn will use.
 */
function createFakeAgent(input: {
  readonly sessionId: string;
  readonly liveRoute: ModelRoute;
  readonly creationRoute?: ModelRoute;
  /** The summoning dispatcher, when this fake models a spawned child. */
  readonly parentSessionId?: string;
  /** Whether the request header follows a later switch (a next-turn header). */
  readonly headerFollowsLive?: boolean;
}): FakeAgent {
  let live = input.liveRoute;
  const creationRoute = input.creationRoute ?? input.liveRoute;
  return {
    session: {
      id: input.sessionId,
      header:
        input.parentSessionId === undefined
          ? {}
          : { parentSession: input.parentSessionId },
      requestHeader: () => ({
        config: input.headerFollowsLive === true ? live : creationRoute,
      }),
    },
    options: { provider: creationRoute.provider, model: creationRoute.model },
    model: { current: () => live },
    followup: () => undefined,
    switchRoute(next: ModelRoute): void {
      live = next;
    },
  };
}

/**
 * Stand-in for a session listing row. The reviewed design names an optional
 * `creationRoute` column; this checkout has no such field on any production
 * row type, so it exists only here to state the contract under test: absent
 * means "use today's live route".
 */
interface SessionRow {
  readonly sessionId: string;
  readonly creationRoute?: ModelRoute;
}

function renderList(host: CordisDshHost, sessionId: string): string {
  const catalog: ModelChoiceCatalogView = {
    kind: "listed",
    routes: [ROUTE_A, ROUTE_B, ROUTE_C],
  };
  const result = formatModelChoiceList(
    catalog,
    host.currentRouteFor(sessionId),
    "all",
  );
  assert.equal(result.ok, true);
  return result.text;
}

function lineFor(text: string, route: ModelRoute): string {
  const prefix = `- ${route.provider}/${route.model}  `;
  const line = text.split("\n").find((candidate) => candidate.startsWith(prefix));
  assert.ok(line !== undefined, `no catalog row for ${route.provider}/${route.model}`);
  return line;
}

test("1. a child created on route A reports A as its inherited route", () => {
  const host = createHost();
  const child = createFakeAgent({
    sessionId: "child-a",
    liveRoute: ROUTE_A,
    creationRoute: ROUTE_A,
  });
  host.bindParent(child, "child-a");

  assert.deepEqual(host.currentRouteFor("child-a"), ROUTE_A);

  const text = renderList(host, "child-a");
  assert.match(lineFor(text, ROUTE_A), /\[inherited route\]/);
  assert.doesNotMatch(lineFor(text, ROUTE_B), /\[inherited route\]/);
  assert.doesNotMatch(lineFor(text, ROUTE_C), /\[inherited route\]/);
});

test("2. a later summoner move to B leaves the child's marker on A", () => {
  const summoner = createFakeAgent({
    sessionId: "summoner",
    liveRoute: ROUTE_A,
    creationRoute: ROUTE_A,
    // Every observable selection of the summoner moves to B: the claim under
    // test would have the child follow via its parent-session link.
    headerFollowsLive: true,
  });
  const child = createFakeAgent({
    sessionId: "child-a",
    liveRoute: ROUTE_A,
    creationRoute: ROUTE_A,
    // The spawn graph the reviewed claim assumes: the child names its summoner
    // and that summoner is reachable through the host's own agent service.
    parentSessionId: "summoner",
  });
  const host = createHost(
    new Map<string, AgentLike>([
      ["summoner", summoner],
      ["child-a", child],
    ]),
  );
  host.bindParent(summoner, "summoner");
  host.bindParent(child, "child-a");

  // The summoner moves to B after the child already exists on A.
  summoner.switchRoute(ROUTE_B);

  assert.deepEqual(host.currentRouteFor("summoner"), ROUTE_B);
  assert.deepEqual(child.options, ROUTE_A, "the child's creation route stays A");
  assert.deepEqual(
    host.currentRouteFor("child-a"),
    ROUTE_A,
    "the child marker ignores the summoner's new route",
  );

  const childText = renderList(host, "child-a");
  assert.match(lineFor(childText, ROUTE_A), /\[inherited route\]/);
  assert.doesNotMatch(lineFor(childText, ROUTE_B), /\[inherited route\]/);
});

test("3. a row with no creation route falls back to today's live route", () => {
  const host = createHost();
  // A row that records no creation route. Today nothing records one, so the
  // marker must come from the live selection, exactly as before this design.
  const row: SessionRow = { sessionId: "child-inherited" };
  const child = createFakeAgent({
    sessionId: row.sessionId,
    liveRoute: ROUTE_A,
  });
  host.bindParent(child, row.sessionId);

  assert.equal(row.creationRoute, undefined);
  assert.deepEqual(host.currentRouteFor(row.sessionId), ROUTE_A);

  const text = renderList(host, row.sessionId);
  assert.match(lineFor(text, ROUTE_A), /\[inherited route\]/);

  // With no recorded creation route to freeze, a later switch follows the
  // live selection: that is today's behavior, and the fallback under test.
  child.switchRoute(ROUTE_B);
  assert.deepEqual(host.currentRouteFor(row.sessionId), ROUTE_B);
  const moved = renderList(host, row.sessionId);
  assert.match(lineFor(moved, ROUTE_B), /\[inherited route\]/);
  assert.doesNotMatch(lineFor(moved, ROUTE_A), /\[inherited route\]/);

  // Today's behavior when no live session backs the row: no marker is
  // invented, and no other row's route leaks in.
  assert.equal(host.currentRouteFor("cold-row-without-live"), undefined);
});

test("4. an in-session switch on the same session updates its own marker", () => {
  const host = createHost();
  const child = createFakeAgent({
    sessionId: "child-a",
    liveRoute: ROUTE_A,
    creationRoute: ROUTE_A,
  });
  host.bindParent(child, "child-a");

  child.switchRoute(ROUTE_C);

  assert.deepEqual(
    host.currentRouteFor("child-a"),
    ROUTE_C,
    "the live selection wins over the stale request-header route",
  );

  const text = renderList(host, "child-a");
  assert.match(lineFor(text, ROUTE_C), /\[inherited route\]/);
  assert.doesNotMatch(lineFor(text, ROUTE_A), /\[inherited route\]/);
});
