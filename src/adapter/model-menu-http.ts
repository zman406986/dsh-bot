/**
 * The same-origin HTTP JSON endpoint the browser menu reads and writes
 * (ADR-0038). Registered on the host `webServer` service at
 * `/dsh-bot/model-menu`; the plugin owns the session/policy/catalog answers
 * and this module owns the wire: method, same-origin fence, body limits, JSON
 * errors, and the promise that the handler never throws.
 *
 * Contract:
 *   GET  /dsh-bot/model-menu?session=<sessionId>
 *        200 { ok:true, sessionId, eligible, policy, columns } | 4xx { ok:false, error }
 *   GET  /dsh-bot/model-menu/catalog
 *        200 { ok:true, routes } | 4xx { ok:false, error }
 *        (the plugin settings card's route multi-selects; session-less)
 *   POST /dsh-bot/model-menu  { sessionId, dispatcher?, worker? }
 *        200 same state shape | 4xx { ok:false, error }
 *
 * The route is a `prefix` handler (not a static resource), because POST needs
 * the raw request lifecycle. Same-origin is enforced by header comparison
 * against `Host`, never by a token: a cross-site page can send a request but
 * cannot make its `Origin` match ours, and browsers mark genuine same-origin
 * reads with `Sec-Fetch-Site: same-origin`.
 */

import type { IncomingMessage, ServerResponse } from "node:http";
import type {
  ModelMenuCatalogBody,
  ModelMenuErrorBody,
  ModelMenuState,
} from "../core/model-menu.js";

export const MODEL_MENU_ROUTE_PATH = "/dsh-bot/model-menu";

/** Hard cap for a menu write body; the shape is tiny. */
export const MODEL_MENU_MAX_BODY_BYTES = 16 * 1024;

export interface ModelMenuHttpAnswer {
  readonly status: number;
  readonly body: ModelMenuState | ModelMenuCatalogBody | ModelMenuErrorBody;
}

/** What the plugin supplies: session-scoped state, a validated write, catalog. */
export interface ModelMenuHttpHandlers {
  get(sessionId: string): Promise<ModelMenuHttpAnswer>;
  post(body: unknown): Promise<ModelMenuHttpAnswer>;
  /**
   * The session-less route listing for the settings card. Read-only and
   * optional: a host that omits it keeps the pre-step-4 400 for a session-less
   * GET.
   */
  catalog?(): Promise<ModelMenuHttpAnswer>;
}

export function modelMenuError(
  status: number,
  error: string,
): { status: number; body: ModelMenuErrorBody } {
  return { status, body: { ok: false, error } };
}

function headerValue(
  headers: Readonly<Record<string, string | string[] | undefined>>,
  name: string,
): string | undefined {
  const raw = headers[name];
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed === "" ? undefined : trimmed;
}

/**
 * True for a same-origin (or non-browser) request. A present `Origin` must
 * equal the request's `Host`; `Sec-Fetch-Site` must not be cross-site. A
 * request that carries neither header (curl, tests) is accepted — it cannot
 * be a cross-site browser request, which always carries at least one.
 */
export function isSameOriginRequest(
  headers: Readonly<Record<string, string | string[] | undefined>>,
): boolean {
  const site = headerValue(headers, "sec-fetch-site");
  if (site !== undefined && site !== "same-origin" && site !== "none") {
    return false;
  }
  const origin = headerValue(headers, "origin");
  if (origin === undefined) return true;
  const host = headerValue(headers, "host");
  if (host === undefined) return false;
  try {
    const parsed = new URL(origin);
    return parsed.host === host;
  } catch {
    return false;
  }
}

async function readBody(
  req: IncomingMessage,
  limit: number,
): Promise<{ ok: true; text: string } | { ok: false; error: string }> {
  const chunks: Buffer[] = [];
  let total = 0;
  try {
    for await (const chunk of req as AsyncIterable<Buffer | string>) {
      const buffer = typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk;
      total += buffer.length;
      if (total > limit) {
        return { ok: false, error: `request body exceeds ${limit} bytes` };
      }
      chunks.push(Buffer.from(buffer));
    }
  } catch {
    return { ok: false, error: "could not read the request body" };
  }
  return { ok: true, text: Buffer.concat(chunks).toString("utf8") };
}

function send(
  res: ServerResponse,
  answer: ModelMenuHttpAnswer,
  extraHeaders: Readonly<Record<string, string>> = {},
): void {
  const body = JSON.stringify(answer.body);
  res.statusCode = answer.status;
  res.setHeader("content-type", "application/json; charset=utf-8");
  res.setHeader("cache-control", "no-store");
  for (const [name, value] of Object.entries(extraHeaders)) {
    res.setHeader(name, value);
  }
  res.end(body);
}

function parseUrl(rawUrl: string | undefined): URL | undefined {
  try {
    return new URL(rawUrl ?? "/", "http://localhost");
  } catch {
    return undefined;
  }
}

/**
 * The route handler. Never rejects: every failure becomes a JSON answer, and
 * an unexpected one is a generic 500 with a warning on the process log.
 */
export function createModelMenuHandler(
  handlers: ModelMenuHttpHandlers,
): (req: IncomingMessage, res: ServerResponse) => Promise<void> {
  return async (req, res) => {
    try {
      if (!isSameOriginRequest(req.headers)) {
        send(res, modelMenuError(403, "cross-origin request refused"));
        return;
      }
      const method = (req.method ?? "GET").toUpperCase();
      if (method === "GET") {
        const url = parseUrl(req.url);
        const isCatalog =
          url !== undefined &&
          url.pathname.replace(/\/+$/, "").endsWith("/catalog");
        if (isCatalog && handlers.catalog !== undefined) {
          send(res, await handlers.catalog());
          return;
        }
        const sessionId = url?.searchParams.get("session")?.trim() ?? "";
        if (sessionId === "") {
          send(res, modelMenuError(400, "the 'session' query parameter is required"));
          return;
        }
        send(res, await handlers.get(sessionId));
        return;
      }
      if (method === "POST") {
        const contentType = headerValue(req.headers, "content-type") ?? "";
        if (!contentType.toLowerCase().startsWith("application/json")) {
          send(res, modelMenuError(415, "content-type must be application/json"));
          return;
        }
        const read = await readBody(req, MODEL_MENU_MAX_BODY_BYTES);
        if (!read.ok) {
          send(res, modelMenuError(400, read.error));
          return;
        }
        let parsed: unknown;
        try {
          parsed = JSON.parse(read.text);
        } catch {
          send(res, modelMenuError(400, "body must be valid JSON"));
          return;
        }
        send(res, await handlers.post(parsed));
        return;
      }
      send(res, modelMenuError(405, `method ${method} is not allowed`), {
        allow: "GET, POST",
      });
    } catch (error) {
      console.warn(
        `[multitask-dispatcher] model menu request failed: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      try {
        send(res, modelMenuError(500, "internal error"));
      } catch {
        // The response was already gone; nothing to report to.
      }
    }
  };
}

/** The slice of the host webServer service this module needs. */
export interface ModelMenuWebServerLike {
  register(route: {
    kind: "prefix";
    path: string;
    handler: (req: IncomingMessage, res: ServerResponse) => Promise<void>;
  }): unknown;
}

/**
 * Register the route, returning a disposer (a no-op when the service answers
 * nothing disposable). A missing/odd webServer is a no-op, never an error:
 * the desktop host may not mount one.
 */
export function registerModelMenuRoute(
  webServer: ModelMenuWebServerLike | undefined,
  handlers: ModelMenuHttpHandlers,
): (() => void) | undefined {
  if (webServer === undefined || typeof webServer.register !== "function") {
    return undefined;
  }
  try {
    const dispose = webServer.register({
      kind: "prefix",
      path: MODEL_MENU_ROUTE_PATH,
      handler: createModelMenuHandler(handlers),
    });
    return typeof dispose === "function" ? (dispose as () => void) : () => {};
  } catch (error) {
    console.warn(
      `[multitask-dispatcher] could not register the model menu route: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
    return undefined;
  }
}
/** The host context slice the optional-service injection needs. */
export interface ModelMenuHostContextLike {
  get?: (name: string) => unknown;
  inject?: (
    services: readonly string[],
    callback: (child: { get?: (name: string) => unknown }) => void,
  ) => unknown;
}

/**
 * Register the menu on the host's `webServer` service, optionally injected.
 *
 * Returns a disposer; a host without a webServer (desktop, tests, or a
 * deployment that never mounted it) simply gets no route. Never throws.
 */
export function installModelMenuRoute(
  ctx: ModelMenuHostContextLike,
  handlers: ModelMenuHttpHandlers,
): () => void {
  let dispose: (() => void) | undefined;
  let disposed = false;
  const registerOn = (child: { get?: (name: string) => unknown }): void => {
    let service: unknown;
    try {
      service = typeof child.get === "function" ? child.get("webServer") : undefined;
    } catch {
      // A live context proxy throws on a service it never injected.
      return;
    }
    if (service === undefined || service === null) return;
    const registered = registerModelMenuRoute(
      service as ModelMenuWebServerLike,
      handlers,
    );
    if (registered === undefined) return;
    // A late service arrival after teardown must not leave a live route.
    if (disposed) {
      registered();
      return;
    }
    dispose = registered;
  };
  if (typeof ctx.inject === "function") {
    try {
      ctx.inject(["webServer"], registerOn);
    } catch (error) {
      console.warn(
        `[multitask-dispatcher] could not inject the webServer service: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return () => {};
    }
    return () => {
      disposed = true;
      dispose?.();
      dispose = undefined;
    };
  }
  registerOn(ctx);
  return () => {
    disposed = true;
    dispose?.();
    dispose = undefined;
  };
}
