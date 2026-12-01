/**
 * Composer model menu — dock lifecycle on restore (jsdom, offline).
 *
 * A restored dispatcher session can be selected and its composer dock mounted
 * before the host has resumed the agent into the live dispatcher set. Its first
 * eligibility GET then answers 403/404, and the old component stayed hidden
 * until the user switched sessions. These tests pin the client-side repair: the
 * dock revalidates when the session opens, retries a startup miss a bounded
 * number of times, and still stays hidden for an ordinary chat.
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { describe, it } from "node:test";
import type { ComponentType } from "react";

import {
  MODEL_MENU_STARTUP_RETRY_MS,
  createComposerModelMenu,
} from "../src/client/model-menu.js";

// ── jsdom globals BEFORE react-dom initializes (the established client idiom)

const loadCjs = createRequire(import.meta.url);
const { JSDOM } = loadCjs("jsdom") as {
  JSDOM: new (
    html?: string,
    options?: { url?: string; pretendToBeVisual?: boolean },
  ) => { window: Window };
};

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

const { act, createElement, useSyncExternalStore } = await import("react");
const { createRoot } = await import("react-dom/client");

const t = (key: string): string => key;
const BUTTON = ".multitask-dispatcher-model-menu__button";

type MenuProps = {
  sessionId: string;
  useSession: (selector: (session: unknown) => boolean) => boolean;
};

function jsonResponse(status: number, body: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as unknown as Response;
}

function menuState(sessionId: string): unknown {
  const column = { default: null, selected: null, options: [] };
  return {
    ok: true,
    sessionId,
    eligible: true,
    role: "dispatcher",
    policy: { enabled: true },
    columns: { dispatcher: column, worker: column },
  };
}

/**
 * The slot's standard readiness hook, faked with a real external store so the
 * component re-renders exactly when the stock client would: on cold -> open.
 */
function readyStore(initial: "cold" | "open"): {
  readonly useSession: (selector: (session: unknown) => boolean) => boolean;
  open(): void;
} {
  let openState = initial;
  const listeners = new Set<() => void>();
  return {
    useSession: (selector) =>
      useSyncExternalStore(
        (listener) => {
          listeners.add(listener);
          return () => {
            listeners.delete(listener);
          };
        },
        () => selector({ openState }),
      ),
    open() {
      openState = "open";
      for (const listener of [...listeners]) listener();
    },
  };
}

function installFetch(responder: (call: number) => Response): {
  readonly calls: readonly string[];
  restore(): void;
} {
  const original = globalThis.fetch;
  const calls: string[] = [];
  globalThis.fetch = (async (input: unknown) => {
    calls.push(String(input));
    return responder(calls.length);
  }) as unknown as typeof fetch;
  return {
    calls,
    restore() {
      globalThis.fetch = original;
    },
  };
}

async function mountMenu(element: ReturnType<typeof createElement>): Promise<{
  readonly container: HTMLElement;
  unmount(): Promise<void>;
}> {
  const container = dom.window.document.createElement("div");
  dom.window.document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(element);
  });
  return {
    container,
    async unmount() {
      await act(async () => {
        root.unmount();
      });
      container.remove();
    },
  };
}

async function flush(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

function sessionOf(url: string): string | null {
  return new URL(url, "http://localhost/").searchParams.get("session");
}

describe("client model menu dock — restored sessions", () => {
  it("shows the dock for a restored dispatcher without a session switch", async () => {
    const store = readyStore("open");
    const fetcher = installFetch(() => jsonResponse(200, menuState("s-restored")));
    const Menu = createComposerModelMenu(t) as unknown as ComponentType<MenuProps>;
    const mounted = await mountMenu(
      createElement(Menu, { sessionId: "s-restored", useSession: store.useSession }),
    );
    try {
      await flush();
      assert.ok(
        mounted.container.querySelector(BUTTON),
        "the restored dispatcher's dock is visible",
      );
      assert.deepEqual(
        fetcher.calls.map(sessionOf),
        ["s-restored"],
        "the dock read the same session; nothing switched it",
      );
    } finally {
      await mounted.unmount();
      fetcher.restore();
    }
  });

  it("keeps an ordinary chat hidden even while it is open", async () => {
    const store = readyStore("open");
    const fetcher = installFetch(() => jsonResponse(403, { ok: false }));
    const Menu = createComposerModelMenu(t) as unknown as ComponentType<MenuProps>;
    const mounted = await mountMenu(
      createElement(Menu, { sessionId: "s-ordinary", useSession: store.useSession }),
    );
    try {
      await flush();
      assert.equal(
        mounted.container.querySelector(BUTTON),
        null,
        "an ineligible ordinary chat gets no dock",
      );
      assert.equal(sessionOf(fetcher.calls[0] ?? ""), "s-ordinary");
    } finally {
      await mounted.unmount();
      fetcher.restore();
    }
  });

  it("appears when the session opens after an ineligible startup read", async () => {
    const store = readyStore("cold");
    let call = 0;
    const fetcher = installFetch(() => {
      call += 1;
      return call === 1
        ? jsonResponse(404, { ok: false })
        : jsonResponse(200, menuState("s-restored"));
    });
    const Menu = createComposerModelMenu(t) as unknown as ComponentType<MenuProps>;
    const mounted = await mountMenu(
      createElement(Menu, { sessionId: "s-restored", useSession: store.useSession }),
    );
    try {
      await flush();
      assert.equal(
        mounted.container.querySelector(BUTTON),
        null,
        "the startup miss stays hidden while the session is cold",
      );
      assert.equal(call, 1, "one initial read before the session opened");

      await act(async () => {
        store.open();
        await Promise.resolve();
      });
      await flush();
      await flush();

      assert.ok(
        mounted.container.querySelector(BUTTON),
        "the dock appears on the session's open transition",
      );
      assert.ok(call >= 2, "the open transition revalidated the session");
      assert.deepEqual(
        fetcher.calls.map(sessionOf),
        fetcher.calls.map(() => "s-restored"),
        "no session switch happened",
      );
    } finally {
      await mounted.unmount();
      fetcher.restore();
    }
  });

  it("retries a transient ineligible startup read without a session switch", async () => {
    const store = readyStore("open");
    let call = 0;
    const fetcher = installFetch(() => {
      call += 1;
      return call === 1
        ? jsonResponse(403, { ok: false })
        : jsonResponse(200, menuState("s-restored"));
    });
    const Menu = createComposerModelMenu(t) as unknown as ComponentType<MenuProps>;
    const mounted = await mountMenu(
      createElement(Menu, { sessionId: "s-restored", useSession: store.useSession }),
    );
    try {
      await flush();
      assert.equal(mounted.container.querySelector(BUTTON), null);
      assert.equal(call, 1, "the initial read missed");

      await act(async () => {
        await new Promise((resolve) => {
          setTimeout(resolve, MODEL_MENU_STARTUP_RETRY_MS[0] + 50);
        });
      });
      await flush();
      await flush();

      assert.ok(
        mounted.container.querySelector(BUTTON),
        "the bounded retry recovered the dock",
      );
      assert.ok(call >= 2, "the startup read was retried");
      assert.deepEqual(
        fetcher.calls.map(sessionOf),
        fetcher.calls.map(() => "s-restored"),
        "no session switch happened",
      );
    } finally {
      await mounted.unmount();
      fetcher.restore();
    }
  });
});
