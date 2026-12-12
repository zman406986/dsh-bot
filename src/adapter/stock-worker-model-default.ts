/**
 * Per-dispatcher shadow for stock `subagent`. It supplies a stored worker route
 * as an ordinary stock selection request, so stock's Session allowlist,
 * preflight, Runtime authority and manager still decide whether a child starts.
 */

import { MODEL_CHOICE_UNLOCK_COMMANDS } from "../core/model-choice-action.js";

/**
 * Rejection for an explicit route while the profile-wide switch is locked.
 * Exported so the fail-closed guard (when this bridge cannot install) throws
 * the exact same copy instead of duplicating prompt text.
 */
export const STOCK_WORKER_MODEL_CHOICE_LOCKED_ERROR =
  `model choice is locked: omit provider, model, and reasoning_effort so workers use the inherited provider, model, and reasoning. To unlock first, ${MODEL_CHOICE_UNLOCK_COMMANDS}.`;

/**
 * Distinct failure when the startup model-choice read does not settle. Fail
 * closed, but never claim a lock that was not actually observed.
 */
export const MODEL_CHOICE_LOCK_STATE_UNREADABLE_ERROR =
  "cannot read model-choice lock state; retry, or open the 'Choose models' menu in the chat";

/**
 * Rejection for an EXPLICIT route while the chat's allowed worker set exists
 * but cannot be read. Deliberately not "no restriction": the stock settings
 * reader throws exactly when the setting is enabled and its route list is
 * malformed, so an unreadable set is the case that carries a real restriction.
 * Fails closed like the lock gate, and names the cause.
 */
export function allowedWorkerRoutesUnreadableError(cause?: string): string {
  return (
    "cannot read this chat's allowed worker routes" +
    (cause === undefined || cause === "" ? "" : ` (${cause})`) +
    "; nothing was started. Omit provider and model so the worker inherits, or open the 'Choose models' menu in the chat and fix the worker route list."
  );
}

export interface StockWorkerModelRoute {
  readonly provider: string;
  readonly model: string;
  /**
   * Stored reasoning effort for this route. Forwarded with the injected
   * provider/model unless the call names its own reasoning_effort.
   */
  readonly reasoning_effort?: string | number;
}

export interface StockWorkerToolDefinition {
  readonly name?: string;
  readonly execute: (args: unknown, exec: unknown) => Promise<unknown>;
  readonly [key: string]: unknown;
}

export interface StockWorkerModelDefaultBridgeOptions {
  readonly agent: object;
  readonly tools: {
    get(name: string, scope: object): StockWorkerToolDefinition | undefined;
    /**
     * Pre-0.2.3 reader: called without step admission, so a conditional
     * registration is absent. 0.2.3 removed step-time tool conditions and
     * `executable()` with them — per-Agent visibility is resolved by `get()`
     * itself — so this reader is absent and the gate compares on `get()`.
     */
    executable?(name: string, scope: object): StockWorkerToolDefinition | undefined;
    register(definition: StockWorkerToolDefinition): () => void;
  };
  /** Public parent-scope lookup without removing the own-layer shadow. */
  readonly inherited: () => {
    definition: StockWorkerToolDefinition | undefined;
    executable?: StockWorkerToolDefinition | undefined;
  };
  readonly onToolsChange: (listener: () => void) => () => void;
  /** Must resolve only after this agent's durable default has been restored. */
  readonly getDefault: (agent: object) => Promise<StockWorkerModelRoute | undefined>;
  /**
   * Profile-wide model-choice unlock. Absent, throwing, or any non-true answer
   * all mean locked: workers inherit the dispatcher's provider, model and
   * reasoning, and an explicit choice is rejected before stock sees it.
   */
  readonly isModelChoiceUnlocked?: () => boolean;
  /**
   * Resolve after the startup model-choice read settles. Awaited before the
   * gate so a cold process never reads the fail-closed initial mirror.
   */
  readonly modelChoiceReady?: () => Promise<void>;
  /**
   * ADR-0038 multi-select: the worker routes this chat's model menu currently
   * ALLOWS. Empty (or an absent reader) means "inherited only", which refuses
   * nothing. A non-empty list is a whitelist: an explicit route outside it is
   * refused HERE, loudly, because the stock tool would otherwise happily let
   * the dispatcher bypass the human's ticks.
   *
   * A reader that THROWS is not an empty set: the setting exists but could not
   * be read (the stock service throws when it is enabled and malformed), so an
   * explicit route is refused and the stored default is omitted. See
   * {@link allowedWorkerRoutesUnreadableError}.
   */
  readonly getAllowedRoutes?: () => Promise<readonly StockWorkerModelRoute[]>;
}

/**
 * Stock's frozen-session rejection: a chat created before a route was unlocked
 * cannot grow that route, so stock refuses the child with copy that explains
 * its internal decision rather than the caller's remedy.
 */
const FROZEN_SESSION_ROUTE_MARKER = "is not allowed for this Session";

/**
 * Rejection for an explicit route outside the human's allowed worker set.
 * Names every allowed route so the dispatcher can pick one instead of guessing.
 */
export function summonRouteNotAllowedError(
  allowed: readonly StockWorkerModelRoute[],
): string {
  const list = allowed
    .map((route) => `${route.provider}/${route.model}`)
    .join(", ");
  return (
    `this chat's model menu allows only these worker routes: ${list}. ` +
    "Pass one of them as provider and model, or omit both so the worker inherits."
  );
}

/** The exact route a request names, when it names both provider and model. */
function requestedRoute(request: Record<string, unknown> | undefined): string | undefined {
  const provider = request?.provider;
  const model = request?.model;
  if (typeof provider !== "string" || provider === "") return undefined;
  if (typeof model !== "string" || model === "") return undefined;
  return provider + "/" + model;
}

/** Message carried by a thrown value, when it has one. */
function thrownMessage(error: unknown): string | undefined {
  if (error instanceof Error) return error.message;
  if (error !== null && typeof error === "object") {
    const message = (error as { message?: unknown }).message;
    if (typeof message === "string") return message;
  }
  return undefined;
}

/** The provider/model stock quotes as the route it refused. */
function quotedRoute(message: string): string | undefined {
  const anchored = /"([^"]+)"\s+is not allowed for this Session/.exec(message);
  if (anchored !== null) return anchored[1];
  const anyQuotedRoute = /"([^"\s]*\/[^"\s]*)"/.exec(message);
  return anyQuotedRoute?.[1];
}

/** Replacement text for a frozen chat: name the route and the actual remedy. */
function frozenSessionRouteError(route: string): Error {
  return new Error(
    `child LLM route "${route}" is not allowed for this Session: this chat started before the route was unlocked, so this session cannot use it; open a new chat to use that route.`,
  );
}

/**
 * Shadow the currently inherited stock definition on exactly one Agent scope.
 * Registry changes first remove the shadow, then re-read and wrap the current
 * inherited definition. This avoids capturing ourselves and follows provider
 * removal/replacement without patching the stock package.
 */
export function registerStockWorkerModelDefaultBridge(
  options: StockWorkerModelDefaultBridgeOptions,
): () => void {
  const { agent, tools, getDefault } = options;
  let active = true;
  let refreshing = false;
  let current: StockWorkerToolDefinition | undefined;
  let disposeCurrent: (() => void) | undefined;
  let capturedSource: StockWorkerToolDefinition | undefined;
  /** One warning per bridge for an unreadable allowed set (the cause repeats). */
  let warnedUnreadableAllowedRoutes = false;
  const warnUnreadableAllowedRoutes = (cause?: string): void => {
    if (warnedUnreadableAllowedRoutes) return;
    warnedUnreadableAllowedRoutes = true;
    try {
      console.warn(
        `[multitask-dispatcher] could not read this chat's allowed worker routes${
          cause === undefined ? "" : `: ${cause}`
        }; explicit routes are refused and the stored default is omitted until the menu can be read.`,
      );
    } catch {
      // A broken console must not break the delegation.
    }
  };

  /**
   * One scope's view of stock `subagent`.
   *
   * 0.2.3 `ctx.tools.get()` THROWS when no root registry is selected yet
   * (`TOOL_REGISTRY_UNAVAILABLE`) where earlier hosts answered undefined. A
   * read that cannot answer is "not visible", which keeps the bridge
   * fail-closed and lets `tools/change` re-install once the root arrives.
   */
  const readStockTool = (scope: object): StockWorkerToolDefinition | undefined => {
    try {
      return tools.get("subagent", scope);
    } catch {
      return undefined;
    }
  };
  const executableStockTool = options.tools.executable;
  const executableOf = (scope: object): StockWorkerToolDefinition | undefined => {
    if (typeof executableStockTool !== "function") return undefined;
    try {
      return executableStockTool.call(options.tools, "subagent", scope);
    } catch {
      return undefined;
    }
  };
  /** Comparison against the pre-0.2.3 admission reader; vacuous when absent. */
  const executableAgrees = (
    own: StockWorkerToolDefinition | undefined,
    inherited: StockWorkerToolDefinition | undefined,
  ): boolean =>
    typeof executableStockTool !== "function" ||
    (own === inherited && own !== undefined);

  /**
   * Read the lock live on every call: an absent predicate is locked, and a
   * predicate that throws (or does not answer `true`) stays locked so an
   * unreadable switch never widens what a dispatcher may choose.
   */
  const unlockedNow = (): boolean => {
    const predicate = options.isModelChoiceUnlocked;
    if (predicate === undefined) return false;
    try {
      return predicate() === true;
    } catch {
      return false;
    }
  };

  const refresh = (): void => {
    if (!active || refreshing) return;
    refreshing = true;
    try {
      const inherited = (() => {
        try {
          return options.inherited();
        } catch {
          return { definition: undefined };
        }
      })();
      if (current !== undefined && inherited.definition === capturedSource &&
        executableAgrees(inherited.executable, capturedSource) &&
        readStockTool(agent) === current) return;
      if (disposeCurrent !== undefined) {
        const dispose = disposeCurrent;
        disposeCurrent = undefined;
        current = undefined;
        dispose();
      }
      const source = readStockTool(agent);
      const sourceExecutable = executableOf(agent);
      if (source === undefined || source.name !== "subagent" || typeof source.execute !== "function" ||
        !executableAgrees(sourceExecutable, source) ||
        inherited.definition !== source ||
        (typeof executableStockTool === "function" && inherited.executable !== source)) {
        return;
      }

      let wrapper: StockWorkerToolDefinition;
      wrapper = {
        ...source,
        async execute(args: unknown, exec: unknown): Promise<unknown> {
          if (
            !active ||
            current !== wrapper ||
            exec === null ||
            typeof exec !== "object" ||
            (exec as { agent?: unknown }).agent !== agent ||
            readStockTool(agent) !== wrapper
          ) {
            throw new Error("stock subagent definition is no longer active for this dispatcher");
          }

          const request = args !== null && typeof args === "object" && !Array.isArray(args)
            ? args as Record<string, unknown>
            : undefined;

          /**
           * Single catch point for every call into the original stock tool.
           * Stock reports a frozen-session route rejection in internal terms;
           * translate that one failure and rethrow everything else untouched.
           */
          const callStock = async (callArgs: unknown): Promise<unknown> => {
            try {
              return await source.execute.call(source, callArgs, exec);
            } catch (error) {
              const message = thrownMessage(error);
              if (message === undefined || !message.includes(FROZEN_SESSION_ROUTE_MARKER)) throw error;
              const route = requestedRoute(request) ?? quotedRoute(message);
              if (route === undefined) throw error;
              throw frozenSessionRouteError(route);
            }
          };

          if (request === undefined) return callStock(args);
          if (options.modelChoiceReady !== undefined) {
            try {
              await options.modelChoiceReady();
            } catch {
              // Fail closed on an unreadable switch, with an accurate message:
              // the lock state was never read, so it is not "locked".
              throw new Error(MODEL_CHOICE_LOCK_STATE_UNREADABLE_ERROR);
            }
            // The await may have yielded: re-admit this exact live wrapper.
            if (!active || current !== wrapper || readStockTool(agent) !== wrapper) {
              throw new Error("stock subagent definition is no longer active for this dispatcher");
            }
          }
          if (!unlockedNow()) {
            // Locked means inherited only: never let stock create a child on an
            // explicitly chosen route, and never supply the stored default.
            if (
              request.provider !== undefined ||
              request.model !== undefined ||
              request.reasoning_effort !== undefined
            ) {
              throw new Error(STOCK_WORKER_MODEL_CHOICE_LOCKED_ERROR);
            }
            return callStock(args);
          }
          // ADR-0038 multi-select: the human's ticks are a whitelist for BOTH
          // an explicit route and the stored default. Read once per call.
          let allowedRoutes: readonly StockWorkerModelRoute[] = [];
          let allowedRoutesUnreadable = false;
          let unreadableCause: string | undefined;
          if (options.getAllowedRoutes !== undefined) {
            try {
              allowedRoutes = await options.getAllowedRoutes();
            } catch (error) {
              // FAIL CLOSED, unlike the pre-fix behavior. The settings reader
              // throws exactly when the setting is ENABLED and its route list
              // is malformed — the one case with a real restriction — so a
              // throw is not an empty set and must never refuse nothing. The
              // lock gate beside this one fails closed for the same reason.
              allowedRoutesUnreadable = true;
              unreadableCause = thrownMessage(error);
              warnUnreadableAllowedRoutes(unreadableCause);
              allowedRoutes = [];
            }
            // The await may have yielded: re-admit this exact live wrapper.
            if (!active || current !== wrapper) {
              throw new Error("stock subagent definition is no longer active for this dispatcher");
            }
          }
          const listed = (route: StockWorkerModelRoute | undefined): string | undefined =>
            route === undefined ? undefined : `${route.provider}/${route.model}`;
          if (request.provider !== undefined || request.model !== undefined) {
            // An explicit route cannot be checked against a set that was not
            // read: refuse and name the cause rather than forward it as if the
            // chat had no restriction.
            if (allowedRoutesUnreadable) {
              throw new Error(allowedWorkerRoutesUnreadableError(unreadableCause));
            }
            // Refuse an explicit route outside the set and name every route
            // that IS allowed, rather than letting stock start a child the
            // menu does not list.
            if (allowedRoutes.length > 0) {
              const named = requestedRoute(request);
              const isListed =
                named !== undefined &&
                allowedRoutes.some((route) => listed(route) === named);
              if (!isListed) throw new Error(summonRouteNotAllowedError(allowedRoutes));
            }
            return callStock(args);
          }
          // A stored default is a convenience, never a precondition: a marker
          // read that rejects (store outage/disposed) or a binding that went
          // stale mid-read means "no default", i.e. inherit. The seam's
          // contract is `Promise<route | undefined>`, so it must not be able
          // to turn a delegation into an internal storage error.
          let route: StockWorkerModelRoute | undefined;
          try {
            route = await getDefault(agent);
          } catch {
            route = undefined;
          }
          if (!active || current !== wrapper) {
            throw new Error("stock subagent definition is no longer active for this dispatcher");
          }
          if (route === undefined) return callStock(args);
          // An unreadable set cannot prove the stored default is allowed:
          // omit it and let the worker inherit, exactly like a route outside
          // the set.
          if (allowedRoutesUnreadable) return callStock(args);
          // A stored default the human did not tick is not a route this chat
          // allows: omit it and let the worker inherit, exactly like a locked
          // profile.
          if (
            allowedRoutes.length > 0 &&
            !allowedRoutes.some((allowed) => listed(allowed) === listed(route))
          ) {
            return callStock(args);
          }
          // Carry the whole stored route, reasoning_effort included. An
          // explicit caller reasoning_effort stays authoritative; the stored
          // value only fills an omitted one.
          const forwarded: Record<string, unknown> = {
            ...request,
            provider: route.provider,
            model: route.model,
          };
          if (
            forwarded.reasoning_effort === undefined &&
            route.reasoning_effort !== undefined
          ) {
            forwarded.reasoning_effort = route.reasoning_effort;
          }
          return callStock(forwarded);
        },
      };
      current = wrapper;
      capturedSource = source;
      disposeCurrent = tools.register(wrapper);
    } finally {
      refreshing = false;
    }
  };

  const offChange = options.onToolsChange(refresh);
  try {
    refresh();
  } catch (error) {
    active = false;
    offChange();
    throw error;
  }

  return () => {
    if (!active) return;
    active = false;
    offChange();
    if (disposeCurrent !== undefined) {
      const dispose = disposeCurrent;
      disposeCurrent = undefined;
      current = undefined;
      dispose();
    }
  };
}
