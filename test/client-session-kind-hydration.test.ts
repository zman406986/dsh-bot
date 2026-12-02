/**
 * Restart-regression tests for the sidebar's dispatcher glyph — the row kind
 * projection is hydrated for RESTORED sessions, without
 * opening the session or waiting for a click.
 *
 * Pinned here:
 *
 * 1. A restored row whose list summary lacks `sessionKind` triggers exactly
 *    one stock non-open projection read (`sessions.refreshProjections`), and
 *    the glyph paints as soon as the delayed value lands. No row/session is
 *    opened (`open`/`scope` spies stay empty).
 * 2. Ordinary/unknown rows stay glyph-free, and a row whose durable
 *    projection is already present (including `sessionKind: null`) is never
 *    fetched at all.
 * 3. A rejected startup read retries on the bounded schedule, and a read
 *    that resolves without a kind never invents one (the row stays hidden).
 * 4. Reads are cached per session id and batched under the concurrency cap.
 * 5. `apply` wires the hydrator into the composed trailing cell.
 * 6. The active-row / `menuOpen` CSS counter-rules survive; there is no
 *    hover re-show.
 *
 * jsdom + react-dom is the established `test/client-*.test.ts` idiom. All
 * offline: fake sessions face, fake timers only through real short delays.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

// ── jsdom globals BEFORE react-dom initializes (the host renderer's stand-in)
// jsdom ships no type declarations in this repo's dependency set; the rest of
// the client test suite is typechecked through its own tsconfig exclusion. This
// file is included in `typecheck:test`, so pin the untyped module locally.
// @ts-expect-error -- jsdom has no bundled or installed @types package
import { JSDOM } from "jsdom";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "http://localhost/",
  pretendToBeVisual: true,
});

(globalThis as Record<string, unknown>)["window"] = dom.window;
(globalThis as Record<string, unknown>)["document"] = dom.window.document;
Object.defineProperty(globalThis, "navigator", {
  value: dom.window.navigator,
  configurable: true,
});
Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", {
  value: true,
  configurable: true,
});

import {
  act,
  createElement,
  useSyncExternalStore,
  type ComponentType,
} from "react";
const { createRoot } = await import("react-dom/client");

import { apply } from "../src/client/index.js";
import type { ClientContext, ClientSessionsLike } from "../src/client/context.js";
import { localeDictionary } from "../src/client/overlay.js";
import {
  DISPATCHER_PROJECTION_KEY,
  DISPATCHER_PROJECTION_VALUE,
  SESSION_KIND_GLYPH_CSS,
  SIDEBAR_TRAILING_SLOT,
  TEAM_LEADER_PROJECTION_VALUE,
  createDispatcherClassGlyph,
  type UseSessionsLike,
} from "../src/client/session-kind.js";
import { createSessionKindHydrator } from "../src/client/session-kind-hydration.js";

const t = (key: string): string => localeDictionary.en[key] ?? key;

// ── Fake sessions face (list snapshot + the one non-open read) ────────────

interface FakeRow {
  readonly id?: string;
  readonly projectionValues?: Record<string, unknown>;
  readonly origin?: string;
}

interface FakeSessions {
  readonly sessions: ClientSessionsLike;
  readonly useSessions: UseSessionsLike;
  readonly refreshes: string[];
  /** Any accidental open/scope/retain call is recorded here and fails the test. */
  readonly opened: string[];
  setKind(sessionId: string, value: unknown): void;
  setProjectionState(sessionId: string, state: string): void;
}

function createFakeSessions(
  initial: Record<string, FakeRow>,
  onRefresh?: (sessionId: string, fake: FakeSessions) => Promise<void> | void,
): FakeSessions {
  const listeners = new Set<() => void>();
  let state: { ids: string[]; byId: Record<string, FakeRow> } = {
    ids: Object.keys(initial),
    byId: { ...initial },
  };
  const refreshes: string[] = [];
  const opened: string[] = [];
  const projectionStates: Record<string, { state: string }> = {};
  let fake!: FakeSessions;
  const sessions = {
    list: {
      getSnapshot: () => ({ ...state, projectionsBySession: projectionStates }),
      subscribe(listener: () => void): () => void {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    },
    refreshProjections: async (sessionId: string): Promise<void> => {
      refreshes.push(sessionId);
      await onRefresh?.(sessionId, fake);
    },
    open: (sessionId: string): void => {
      opened.push(sessionId);
    },
    scope: (sessionId: string): undefined => {
      opened.push(`scope:${sessionId}`);
      return undefined;
    },
  } as unknown as ClientSessionsLike;
  const notify = (): void => {
    for (const listener of [...listeners]) listener();
  };
  fake = {
    sessions,
    refreshes,
    opened,
    useSessions: ((selector) =>
      useSyncExternalStore(
        (listener) => {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
        () => selector(state),
      )) as UseSessionsLike,
    setKind(sessionId: string, value: unknown): void {
      const row = state.byId[sessionId] ?? {};
      state = {
        ids: state.ids.includes(sessionId)
          ? state.ids
          : [...state.ids, sessionId],
        byId: {
          ...state.byId,
          [sessionId]: {
            ...row,
            projectionValues: {
              ...(row.projectionValues ?? {}),
              [DISPATCHER_PROJECTION_KEY]: value,
            },
          },
        },
      };
      notify();
    },
    setProjectionState(sessionId: string, stateValue: string): void {
      projectionStates[sessionId] = { state: stateValue };
    },
  };
  return fake;
}

// ── DOM mount helper (same pattern as client-session-kind.test.ts) ────────

async function mount(element: ReturnType<typeof createElement>): Promise<{
  container: HTMLElement;
  unmount(): Promise<void>;
}> {
  const container = dom.window.document.createElement("div");
  dom.window.document.body.replaceChildren(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(element);
  });
  return {
    container,
    async unmount() {
      await act(async () => root.unmount());
    },
  };
}

const tick = (ms = 0): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

describe("session-kind — restored-row projection hydration", () => {
  it("paints a restored dispatcher row once the delayed projection lands, without opening it", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const fake = createFakeSessions(
      {
        "s-restored": {
          projectionValues: { title: "Restored dispatcher" },
        },
      },
      async (sessionId, f) => {
        await gate;
        f.setKind(sessionId, DISPATCHER_PROJECTION_VALUE);
      },
    );
    const hydrator = createSessionKindHydrator({
      resolveSessions: () => fake.sessions,
      retryDelaysMs: [],
    });
    const Glyph = createDispatcherClassGlyph(t, {
      hydrateSessionKind: hydrator.ensure,
    });
    const mounted = await mount(
      createElement(Glyph, {
        sessionId: "s-restored",
        useSessions: fake.useSessions,
      }),
    );

    // The summary has no kind yet, but the non-open read is already queued and
    // nothing was opened to get it.
    assert.equal(mounted.container.querySelector("[data-session-kind]"), null);
    assert.deepEqual(fake.refreshes, ["s-restored"], "one projection read");
    assert.deepEqual(fake.opened, [], "no session open/scope/retain");

    await act(async () => {
      release();
      await gate;
      await tick();
    });
    const mark = mounted.container.querySelector(
      `[data-session-kind="${DISPATCHER_PROJECTION_VALUE}"]`,
    );
    assert.ok(mark, "the dispatcher glyph appears without a click");
    assert.equal(
      mark.getAttribute("aria-label"),
      localeDictionary.en["indicator.dispatcher"],
    );
    assert.deepEqual(fake.opened, [], "still no session was opened");
    await mounted.unmount();
    hydrator.dispose();
  });

  it("keeps ordinary and unknown rows hidden and does not fetch a present projection", async () => {
    const fake = createFakeSessions({
      "s-plain": { projectionValues: { sessionKind: null } },
      "s-unknown": { projectionValues: { sessionKind: "not-a-known-kind" } },
    });
    const hydrator = createSessionKindHydrator({
      resolveSessions: () => fake.sessions,
      retryDelaysMs: [],
    });
    const Glyph = createDispatcherClassGlyph(t, {
      hydrateSessionKind: hydrator.ensure,
    });
    for (const sessionId of ["s-plain", "s-unknown"]) {
      const mounted = await mount(
        createElement(Glyph, { sessionId, useSessions: fake.useSessions }),
      );
      await act(async () => {
        await tick();
      });
      assert.equal(
        mounted.container.querySelector("[data-session-kind]"),
        null,
        `${sessionId} stays glyph-free`,
      );
      await mounted.unmount();
    }
    assert.deepEqual(
      fake.refreshes,
      [],
      "a durable kind already present (even null) is trusted, not refetched",
    );
    assert.deepEqual(fake.opened, []);
    hydrator.dispose();
  });

  it("never invents a kind when the non-open read resolves without one, and caches that answer", async () => {
    const fake = createFakeSessions(
      { "s-restored": { projectionValues: { title: "Ordinary" } } },
      (sessionId, f) => {
        f.setKind(sessionId, null);
      },
    );
    const hydrator = createSessionKindHydrator({
      resolveSessions: () => fake.sessions,
      retryDelaysMs: [],
    });
    const Glyph = createDispatcherClassGlyph(t, {
      hydrateSessionKind: hydrator.ensure,
    });
    for (let pass = 0; pass < 2; pass += 1) {
      const mounted = await mount(
        createElement(Glyph, {
          sessionId: "s-restored",
          useSessions: fake.useSessions,
        }),
      );
      await act(async () => {
        await tick();
      });
      assert.equal(
        mounted.container.querySelector("[data-session-kind]"),
        null,
        "a resolved read with no kind stays normal",
      );
      await mounted.unmount();
    }
    assert.deepEqual(
      fake.refreshes,
      ["s-restored"],
      "the first read's answer is cached; a remount does not refetch",
    );
    hydrator.dispose();
  });

  it("retries a rejected startup read within its bounded schedule", async () => {
    let attempts = 0;
    const fake = createFakeSessions(
      { "s-restored": { projectionValues: {} } },
      (sessionId, f) => {
        attempts += 1;
        if (attempts === 1) throw new Error("host is not ready yet");
        f.setKind(sessionId, TEAM_LEADER_PROJECTION_VALUE);
      },
    );
    const hydrator = createSessionKindHydrator({
      resolveSessions: () => fake.sessions,
      retryDelaysMs: [1, 5, 20],
    });
    const Glyph = createDispatcherClassGlyph(t, {
      hydrateSessionKind: hydrator.ensure,
    });
    const mounted = await mount(
      createElement(Glyph, {
        sessionId: "s-restored",
        useSessions: fake.useSessions,
      }),
    );
    await act(async () => {
      await tick(30);
      await tick();
    });
    assert.equal(fake.refreshes.length, 2, "one failure + one retry");
    const mark = mounted.container.querySelector(
      '[data-session-kind="team-leader"]',
    );
    assert.ok(mark, "the retried read paints the summoned-dispatcher glyph");
    await mounted.unmount();
    hydrator.dispose();
  });

  it("retries a read the client folded to an error state, then settles on ready", async () => {
    let attempts = 0;
    const fake = createFakeSessions(
      { "s-restored": { projectionValues: {} } },
      (sessionId, f) => {
        attempts += 1;
        if (attempts === 1) {
          // `refreshProjections` swallows host business failures into the
          // store's read state and still resolves; the hydrator must see that
          // state and retry instead of caching a blank result.
          f.setProjectionState(sessionId, "error");
          return;
        }
        f.setProjectionState(sessionId, "ready");
        f.setKind(sessionId, DISPATCHER_PROJECTION_VALUE);
      },
    );
    const hydrator = createSessionKindHydrator({
      resolveSessions: () => fake.sessions,
      retryDelaysMs: [1, 5],
    });
    const Glyph = createDispatcherClassGlyph(t, {
      hydrateSessionKind: hydrator.ensure,
    });
    const mounted = await mount(
      createElement(Glyph, {
        sessionId: "s-restored",
        useSessions: fake.useSessions,
      }),
    );
    await act(async () => {
      await tick(20);
      await tick();
    });
    assert.equal(fake.refreshes.length, 2, "error state + one bounded retry");
    assert.ok(
      mounted.container.querySelector('[data-session-kind="dispatcher"]'),
      "the retried ready read paints the glyph",
    );
    await mounted.unmount();
    hydrator.dispose();
  });

  it("batches restored rows under the concurrency cap", async () => {
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const fake = createFakeSessions(
      { "s-a": { projectionValues: {} }, "s-b": { projectionValues: {} } },
      async (sessionId, f) => {
        if (sessionId === "s-a") await firstGate;
        f.setKind(sessionId, DISPATCHER_PROJECTION_VALUE);
      },
    );
    const hydrator = createSessionKindHydrator({
      resolveSessions: () => fake.sessions,
      retryDelaysMs: [],
      concurrency: 1,
    });
    const Glyph = createDispatcherClassGlyph(t, {
      hydrateSessionKind: hydrator.ensure,
    });
    const a = await mount(
      createElement(Glyph, { sessionId: "s-a", useSessions: fake.useSessions }),
    );
    const b = await mount(
      createElement(Glyph, { sessionId: "s-b", useSessions: fake.useSessions }),
    );
    assert.deepEqual(
      fake.refreshes,
      ["s-a"],
      "the second row waits for the one-slot budget",
    );
    await act(async () => {
      releaseFirst();
      await firstGate;
      await tick();
      await tick();
    });
    assert.deepEqual(fake.refreshes.sort(), ["s-a", "s-b"]);
    assert.ok(a.container.querySelector('[data-session-kind="dispatcher"]'));
    assert.ok(b.container.querySelector('[data-session-kind="dispatcher"]'));
    await a.unmount();
    await b.unmount();
    hydrator.dispose();
  });
});

// ── apply() wiring over a fake client context ─────────────────────────────

interface FakeEntry {
  options: Record<string, unknown>;
  component: unknown;
}

function createCompositionCtx(sessions: ClientSessionsLike) {
  const locales = new Map<string, unknown>();
  const injects: Array<{ parent: string; entries: FakeEntry[] }> = [];
  const ctx = {
    effect(execute: () => unknown) {
      const returned = execute();
      void returned;
      return () => {};
    },
    get(name: string): unknown {
      return name === "sessions" ? sessions : undefined;
    },
    slots: {
      inject(parent: string, callback: () => unknown) {
        const record = { parent, entries: [] as FakeEntry[] };
        injects.push(record);
        callback();
        return () => {};
      },
      register(rawOptions: unknown, component: unknown) {
        const owner = injects.at(-1);
        assert.ok(owner, "slots.register outside of slots.inject (fake)");
        owner.entries.push({
          options: { ...(rawOptions as Record<string, unknown>) },
          component,
        });
        return () => {};
      },
    },
    locale: {
      register(namespace: string, dictionary: unknown) {
        locales.set(namespace, dictionary);
        return () => {};
      },
      bind(namespace: string) {
        return (key: string) =>
          (locales.get(namespace) as { en: Record<string, string> } | undefined)
            ?.en[key] ?? key;
      },
    },
    injects,
  };
  return ctx as typeof ctx & ClientContext;
}

describe("session-kind — hydration wiring in the default composition", () => {
  it("apply composes the trailing cell with the session-kind hydrator", async () => {
    const fake = createFakeSessions(
      { "s-restored": { projectionValues: { title: "Restored" } } },
      (sessionId, f) => {
        f.setKind(sessionId, DISPATCHER_PROJECTION_VALUE);
      },
    );
    const ctx = createCompositionCtx(fake.sessions);
    apply(ctx);
    const sidebar = ctx.injects.find(
      (record) => record.parent === SIDEBAR_TRAILING_SLOT,
    );
    assert.ok(sidebar);
    const component = sidebar.entries[0]?.component as
      | ComponentType<{ sessionId: string; useSessions: UseSessionsLike }>
      | undefined;
    assert.ok(component);
    const mounted = await mount(
      createElement(component, {
        sessionId: "s-restored",
        useSessions: fake.useSessions,
      }),
    );
    await act(async () => {
      await tick();
    });
    assert.deepEqual(fake.refreshes, ["s-restored"]);
    assert.ok(
      mounted.container.querySelector('[data-session-kind="dispatcher"]'),
      "the composed cell hydrates and paints without a click",
    );
    assert.deepEqual(fake.opened, []);
    await mounted.unmount();
  });
});

// ── The active/menuOpen contract is untouched ─────────────────────────────

describe("session-kind — active-row/menuOpen contract", () => {
  it("keeps the selected-row and row-menu counter-rules and no hover re-show", () => {
    const css = SESSION_KIND_GLYPH_CSS;
    assert.ok(
      css.includes(
        '[class*="sessionRow"][aria-selected="true"]:has(.multitask-dispatcher-kind-glyph) [class*="rowResting"]',
      ),
    );
    assert.ok(
      css.includes(
        '[class*="sessionRow"]:has(.multitask-dispatcher-kind-glyph)[class*="menuOpen"] [class*="rowResting"]',
      ),
    );
    for (const selector of [
      '[class*="rowResting"]>[class*="time"]',
      '[class*="rowResting"]>[class*="pinIndicator"]',
    ]) {
      assert.ok(css.includes(selector), `missing ${selector}`);
    }
    assert.ok(
      !/:hover[^{}]*\[class\*="rowResting"\]/.test(css),
      "no hover re-show rule",
    );
    assert.ok(
      !css.includes("@media (hover:hover)"),
      "no hover-only re-show media query",
    );
  });
});
