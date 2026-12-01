import assert from "node:assert/strict";
import { Readable } from "node:stream";
import { describe, it } from "node:test";
import type { IncomingMessage, ServerResponse } from "node:http";

import {
  buildModelMenuState,
  modelMenuColumnClasses,
  modelMenuWriteRefusal,
  parseModelMenuPatch,
  planModelMenuWrite,
  routeSelectableError,
  TEAM_LEADER_WRITE_REFUSAL,
  type BuildModelMenuInput,
  type ModelMenuCatalog,
  type ModelMenuState,
} from "../src/core/model-menu.js";
import {
  inheritSummonModelDefaults,
  isEmptySummonModelDefaults,
  mergeSummonModelDefaults,
  normalizeSummonModelDefaults,
  parseSummonModelDefaultsRow,
  sameModelRoute,
} from "../src/core/session-model-defaults.js";
import {
  createModelMenuHandler,
  installModelMenuRoute,
  isSameOriginRequest,
  MODEL_MENU_ROUTE_PATH,
  modelMenuError,
  type ModelMenuHttpAnswer,
  type ModelMenuHttpHandlers,
} from "../src/adapter/model-menu-http.js";
import { createInMemoryDurability } from "../src/core/durability.js";
import type { ModelRoute } from "../src/core/types.js";

const ROUTE_A: ModelRoute = { provider: "prov-a", model: "alpha" };
const ROUTE_B: ModelRoute = { provider: "prov-b", model: "beta" };
const ROUTE_C: ModelRoute = { provider: "prov-c", model: "gamma" };

const CATALOG: ModelMenuCatalog = {
  entries: [
    { provider: "prov-a", model: "alpha", label: "Alpha" },
    { provider: "prov-b", model: "beta" },
  ],
  unavailable: false,
};

function input(overrides: Partial<BuildModelMenuInput> = {}): BuildModelMenuInput {
  return {
    sessionId: "session-1",
    eligible: true,
    role: "dispatcher",
    mode: "all",
    subsetRoutes: [],
    catalog: CATALOG,
    defaults: {},
    overrides: {},
    live: true,
    ...overrides,
  };
}

describe("model menu state (ADR-0038)", () => {
  it("all-mode lists the live catalog and carries default vs selected", () => {
    const state = buildModelMenuState(
      input({
        defaults: { dispatcher: ROUTE_A },
        overrides: { worker: ROUTE_B },
      }),
    );
    assert.equal(state.ok, true);
    assert.equal(state.sessionId, "session-1");
    assert.equal(state.eligible, true);
    assert.equal(state.policy.enabled, true);
    assert.equal(state.policy.live, true);
    assert.deepEqual(state.policy.allowed, [ROUTE_A, ROUTE_B]);
    assert.equal(state.policy.note, undefined);
    assert.deepEqual(state.columns.dispatcher!.default, ROUTE_A);
    assert.deepEqual(state.columns.dispatcher!.selected, null);
    assert.deepEqual(state.columns.worker!.default, null);
    assert.deepEqual(state.columns.worker!.selected, ROUTE_B);
    assert.deepEqual(state.columns.dispatcher!.options, [
      { provider: "prov-a", model: "alpha", label: "Alpha", unlocked: true },
      { provider: "prov-b", model: "beta", unlocked: true },
    ]);
  });

  it("locked mode offers the full live catalog and enables the menu as the unlock path", () => {
    const locked = buildModelMenuState(input({ mode: "locked" }));
    assert.equal(locked.policy.enabled, true);
    assert.deepEqual(locked.policy.allowed, []);
    assert.deepEqual(locked.columns.dispatcher!.options, [
      { provider: "prov-a", model: "alpha", label: "Alpha", unlocked: false },
      { provider: "prov-b", model: "beta", unlocked: false },
    ]);
    assert.deepEqual(locked.columns.worker!.options, [
      { provider: "prov-a", model: "alpha", label: "Alpha", unlocked: false },
      { provider: "prov-b", model: "beta", unlocked: false },
    ]);
    assert.match(
      locked.policy.note ?? "",
      /choosing a route here unlocks it/,
      "the lock note says a pick is itself the unlock",
    );
  });

  it("subset mode offers every live route and marks only the current rows unlocked", () => {
    const subset = buildModelMenuState(
      input({ mode: "subset", subsetRoutes: [ROUTE_A, ROUTE_C] }),
    );
    assert.equal(subset.policy.enabled, true);
    // prov-c/gamma is not in the catalog: offering it would hand the spawn
    // path a route the model cannot actually run.
    assert.deepEqual(subset.policy.allowed, [ROUTE_A]);
    assert.deepEqual(subset.columns.worker!.options, [
      { provider: "prov-a", model: "alpha", label: "Alpha", unlocked: true },
      { provider: "prov-b", model: "beta", unlocked: false },
    ]);
    assert.match(
      subset.policy.note ?? "",
      /Choosing a route outside the current unlocked set unlocks it/,
    );
  });

  it("scopes columns by role: root dispatcher both, team leader only workers", () => {
    const root = buildModelMenuState(input({ role: "dispatcher" }));
    assert.equal(root.role, "dispatcher");
    assert.deepEqual(modelMenuColumnClasses(root.role), ["dispatcher", "worker"]);
    assert.deepEqual(Object.keys(root.columns).sort(), ["dispatcher", "worker"]);

    const leader = buildModelMenuState(input({ role: "team-leader" }));
    assert.equal(leader.role, "team-leader");
    assert.deepEqual(modelMenuColumnClasses(leader.role), ["worker"]);
    assert.deepEqual(Object.keys(leader.columns), ["worker"]);
    assert.equal(leader.columns.dispatcher, undefined);
  });

  it("refuses a team leader's own-key dispatcher write, including a clear", () => {
    assert.equal(modelMenuWriteRefusal("dispatcher", { dispatcher: ROUTE_A }), undefined);
    assert.equal(modelMenuWriteRefusal("team-leader", { worker: ROUTE_A }), undefined);
    const refusal = modelMenuWriteRefusal("team-leader", { dispatcher: null });
    assert.deepEqual(refusal, { status: 403, message: TEAM_LEADER_WRITE_REFUSAL });
  });

  it("reports a snapshot runtime and an unreadable catalog honestly", () => {
    const state = buildModelMenuState(
      input({ live: false, catalog: { entries: [], unavailable: true } }),
    );
    assert.equal(state.policy.live, false);
    assert.deepEqual(state.policy.allowed, []);
    assert.equal(state.policy.note?.includes("snapshots its subagent model allowance"), true);
    assert.equal(state.policy.note?.includes("catalog could not be read"), true);
  });

  it("an unreadable catalog falls back to the allowed routes and keeps locked mode disabled", () => {
    const unreadable: ModelMenuCatalog = { entries: [], unavailable: true };
    const subset = buildModelMenuState(
      input({ mode: "subset", subsetRoutes: [ROUTE_A, ROUTE_C], catalog: unreadable }),
    );
    assert.equal(subset.policy.enabled, true);
    assert.deepEqual(subset.policy.allowed, [ROUTE_A, ROUTE_C]);
    assert.deepEqual(subset.columns.worker!.options, [
      { provider: "prov-a", model: "alpha", unlocked: true },
      { provider: "prov-c", model: "gamma", unlocked: true },
    ]);
    assert.match(subset.policy.note ?? "", /catalog could not be read/);

    const locked = buildModelMenuState(
      input({ mode: "locked", catalog: unreadable }),
    );
    assert.equal(locked.policy.enabled, false);
    assert.deepEqual(locked.policy.allowed, []);
    assert.deepEqual(locked.columns.dispatcher!.options, []);
    assert.match(locked.policy.note ?? "", /model-choice lock is on/);
  });
});

describe("model menu request validation", () => {
  it("accepts routes and null clears, refuses unknown fields and junk routes", () => {
    const ok = parseModelMenuPatch({
      sessionId: "session-1",
      dispatcher: { provider: "prov-a", model: "alpha" },
      worker: null,
    });
    assert.equal(ok.ok, true);
    if (!ok.ok) return;
    assert.equal(ok.sessionId, "session-1");
    assert.deepEqual(ok.patch.dispatcher, ROUTE_A);
    assert.equal(ok.patch.worker, null);

    assert.equal(parseModelMenuPatch({ sessionId: "s", nope: 1 }).ok, false);
    assert.equal(parseModelMenuPatch({ sessionId: "" }).ok, false);
    assert.equal(
      parseModelMenuPatch({ sessionId: "s", dispatcher: { provider: "", model: "x" } })
        .ok,
      false,
    );
    assert.equal(parseModelMenuPatch([]).ok, false);
  });

  it("refuses a route the live policy does not offer", () => {
    assert.equal(routeSelectableError(ROUTE_A, [ROUTE_A]), undefined);
    assert.match(routeSelectableError(ROUTE_C, [ROUTE_A]) ?? "", /not allowed/);
    assert.match(routeSelectableError(ROUTE_A, []) ?? "", /no route is selectable/);
  });
});

describe("model menu unlock plan", () => {
  it("a locked pick unlocks exactly the chosen routes", () => {
    const state = buildModelMenuState(input({ mode: "locked" }));
    assert.deepEqual(
      planModelMenuWrite({
        state,
        mode: "locked",
        patch: { dispatcher: ROUTE_A, worker: ROUTE_B },
      }),
      { ok: true, unlockRoutes: [ROUTE_A, ROUTE_B] },
    );
  });

  it("a subset pick unions the existing allowance so no allowed route is dropped", () => {
    const state = buildModelMenuState(
      input({ mode: "subset", subsetRoutes: [ROUTE_A] }),
    );
    assert.deepEqual(state.policy.allowed, [ROUTE_A]);
    assert.deepEqual(
      planModelMenuWrite({ state, mode: "subset", patch: { worker: ROUTE_B } }),
      { ok: true, unlockRoutes: [ROUTE_A, ROUTE_B] },
    );
    // Picking an already-unlocked route needs no policy write at all.
    assert.deepEqual(
      planModelMenuWrite({ state, mode: "subset", patch: { worker: ROUTE_A } }),
      { ok: true, unlockRoutes: [] },
    );
  });

  it("all mode and an explicit clear never need an unlock write", () => {
    const all = buildModelMenuState(input());
    assert.deepEqual(
      planModelMenuWrite({ state: all, mode: "all", patch: { worker: ROUTE_B } }),
      { ok: true, unlockRoutes: [] },
    );
    const locked = buildModelMenuState(input({ mode: "locked" }));
    assert.deepEqual(
      planModelMenuWrite({ state: locked, mode: "locked", patch: { dispatcher: null } }),
      { ok: true, unlockRoutes: [] },
    );
  });

  it("refuses a route the state did not offer (the POST's 400)", () => {
    const state = buildModelMenuState(
      input({
        mode: "subset",
        subsetRoutes: [ROUTE_A],
        catalog: {
          entries: [{ provider: "prov-a", model: "alpha", label: "Alpha" }],
          unavailable: false,
        },
      }),
    );
    const plan = planModelMenuWrite({
      state,
      mode: "subset",
      patch: { worker: ROUTE_B },
    });
    assert.equal(plan.ok, false);
    if (plan.ok) return;
    assert.match(plan.error, /not allowed/);
    assert.equal(modelMenuError(400, plan.error).status, 400);
  });
});

describe("summon-model defaults", () => {
  it("merges patches, drops junk fields, and inherits both classes into a child", () => {
    const merged = mergeSummonModelDefaults(
      { dispatcher: ROUTE_A, worker: ROUTE_B },
      { dispatcher: null, worker: ROUTE_C },
    );
    assert.equal(merged.dispatcher, undefined);
    assert.deepEqual(merged.worker, ROUTE_C);

    assert.deepEqual(normalizeSummonModelDefaults({ dispatcher: { provider: "" } }), {});
    assert.throws(() => parseSummonModelDefaultsRow("nope"));

    const inherited = inheritSummonModelDefaults(
      { dispatcher: ROUTE_A, worker: ROUTE_B },
      ROUTE_C,
    );
    assert.deepEqual(inherited, { dispatcher: ROUTE_A, worker: ROUTE_B });
    // The human's inherited worker choice wins over a dispatcher `worker_model`.
    const fallback = inheritSummonModelDefaults({ dispatcher: ROUTE_A }, ROUTE_C);
    assert.deepEqual(fallback, { dispatcher: ROUTE_A, worker: ROUTE_C });
    assert.equal(isEmptySummonModelDefaults({}), true);
    assert.equal(sameModelRoute(ROUTE_A, ROUTE_A), true);
    assert.equal(sameModelRoute(ROUTE_A, ROUTE_B), false);
  });

  it("round-trips through the durable store (one row per session)", async () => {
    const durability = createInMemoryDurability();
    assert.equal(await durability.readSessionModelDefaults?.("s-1"), undefined);
    await durability.writeSessionModelDefaults?.("s-1", { worker: ROUTE_B });
    assert.deepEqual(await durability.readSessionModelDefaults?.("s-1"), {
      worker: ROUTE_B,
    });
    await durability.writeSessionModelDefaults?.("s-1", {});
    assert.deepEqual(await durability.readSessionModelDefaults?.("s-1"), {});
  });
});

interface FakeResponse {
  statusCode?: number;
  headers: Record<string, string>;
  body?: string | undefined;
  setHeader(name: string, value: string): void;
  end(body?: string): void;
}

function fakeRes(): FakeResponse {
  return {
    headers: {},
    setHeader(name, value) {
      this.headers[name.toLowerCase()] = value;
    },
    end(body) {
      this.body = body;
    },
  };
}

function fakeReq(options: {
  method?: string;
  url?: string;
  headers?: Record<string, string>;
  body?: unknown;
  rawBody?: string;
}): IncomingMessage {
  const raw =
    options.rawBody ??
    (options.body === undefined ? "" : JSON.stringify(options.body));
  const stream = Readable.from(raw === "" ? [] : [Buffer.from(raw, "utf8")]);
  return Object.assign(stream, {
    method: options.method ?? "GET",
    url: options.url ?? MODEL_MENU_ROUTE_PATH,
    headers: options.headers ?? {},
  }) as unknown as IncomingMessage;
}

async function call(
  handlers: ModelMenuHttpHandlers,
  options: Parameters<typeof fakeReq>[0],
): Promise<{ status: number | undefined; body: { ok: boolean; [key: string]: unknown } }> {
  const res = fakeRes();
  await createModelMenuHandler(handlers)(fakeReq(options), res as unknown as ServerResponse);
  return {
    status: res.statusCode,
    body: JSON.parse(res.body ?? "{}") as { ok: boolean },
  };
}

function stateHandlers(state: ModelMenuState): ModelMenuHttpHandlers {
  const answer: ModelMenuHttpAnswer = { status: 200, body: state };
  return {
    get: async () => answer,
    post: async () => answer,
  };
}

const STATE = buildModelMenuState(
  input({ defaults: { dispatcher: ROUTE_A, worker: ROUTE_B } }),
);

describe("model menu HTTP contract (same-origin)", () => {
  it("answers GET/POST with the state shape and refuses cross-origin, bad bodies, bad methods", async () => {
    const handlers = stateHandlers(STATE);
    const ok = await call(handlers, { url: `${MODEL_MENU_ROUTE_PATH}?session=session-1` });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.ok, true);
    assert.equal((ok.body as unknown as { sessionId: string }).sessionId, "session-1");

    const posted = await call(handlers, {
      method: "POST",
      headers: { "content-type": "application/json", host: "127.0.0.1:3080" },
      body: { sessionId: "session-1", worker: { provider: "prov-a", model: "alpha" } },
    });
    assert.equal(posted.status, 200);
    assert.equal(posted.body.ok, true);

    const crossOrigin = await call(handlers, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        host: "127.0.0.1:3080",
        origin: "http://evil.example",
      },
      body: { sessionId: "session-1" },
    });
    assert.equal(crossOrigin.status, 403);
    assert.equal(crossOrigin.body.ok, false);

    const noSession = await call(handlers, {});
    assert.equal(noSession.status, 400);

    const wrongType = await call(handlers, {
      method: "POST",
      headers: { "content-type": "text/plain" },
      rawBody: "{}",
    });
    assert.equal(wrongType.status, 415);

    const badJson = await call(handlers, {
      method: "POST",
      headers: { "content-type": "application/json" },
      rawBody: "{",
    });
    assert.equal(badJson.status, 400);
    assert.match(String(badJson.body.error), /valid JSON/);

    const wrongMethod = await call(handlers, { method: "DELETE" });
    assert.equal(wrongMethod.status, 405);
    assert.equal(wrongMethod.body.ok, false);
  });

  it("propagates handler statuses and never throws out of the handler", async () => {
    const forbidden = await call(
      {
        get: async () => modelMenuError(404, "unknown session"),
        post: async () => modelMenuError(403, "not eligible"),
      },
      { url: `${MODEL_MENU_ROUTE_PATH}?session=missing` },
    );
    assert.equal(forbidden.status, 404);
    assert.deepEqual(forbidden.body, { ok: false, error: "unknown session" });

    const originalWarn = console.warn;
    console.warn = () => {};
    try {
      const failed = await call(
        {
          get: async () => {
            throw new Error("boom");
          },
          post: async () => {
            throw new Error("boom");
          },
        },
        { url: `${MODEL_MENU_ROUTE_PATH}?session=s` },
      );
      assert.equal(failed.status, 500);
      assert.equal(failed.body.ok, false);
    } finally {
      console.warn = originalWarn;
    }
  });

  it("same-origin rules: Origin must match Host, cross-site fetch is refused, headerless is allowed", () => {
    assert.equal(isSameOriginRequest({}), true);
    assert.equal(
      isSameOriginRequest({ origin: "http://127.0.0.1:3080", host: "127.0.0.1:3080" }),
      true,
    );
    assert.equal(
      isSameOriginRequest({ origin: "http://127.0.0.1:3080", host: "127.0.0.1:9999" }),
      false,
    );
    assert.equal(isSameOriginRequest({ "sec-fetch-site": "cross-site" }), false);
    assert.equal(isSameOriginRequest({ "sec-fetch-site": "same-origin" }), true);
  });

  it("registers on the host webServer as a prefix route and disposes", () => {
    const registered: Array<{ kind: string; path: string; handler: unknown }> = [];
    const dispose = installModelMenuRoute(
      {
        get: () => ({
          register(route: { kind: string; path: string; handler: unknown }) {
            registered.push(route);
            return () => {
              registered.length = 0;
            };
          },
        }),
      },
      stateHandlers(STATE),
    );
    assert.equal(registered.length, 1);
    assert.equal(registered[0]?.kind, "prefix");
    assert.equal(registered[0]?.path, MODEL_MENU_ROUTE_PATH);
    dispose();
    assert.equal(registered.length, 0);

    // A host without the service is a no-op, never a throw.
    assert.doesNotThrow(() => installModelMenuRoute({}, stateHandlers(STATE))());
  });
});
