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
  "cannot read model-choice lock state; retry, or run /model-choice status";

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
    /** Called without step admission, so a conditional registration is absent. */
    executable(name: string, scope: object): StockWorkerToolDefinition | undefined;
    register(definition: StockWorkerToolDefinition): () => void;
  };
  /** Public parent-scope lookup without removing the own-layer shadow. */
  readonly inherited: () => { definition: StockWorkerToolDefinition | undefined; executable: StockWorkerToolDefinition | undefined };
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
}

/**
 * Stock's frozen-session rejection: a chat created before a route was unlocked
 * cannot grow that route, so stock refuses the child with copy that explains
 * its internal decision rather than the caller's remedy.
 */
const FROZEN_SESSION_ROUTE_MARKER = "is not allowed for this Session";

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
      const inherited = options.inherited();
      if (current !== undefined && inherited.definition === capturedSource &&
        inherited.executable === capturedSource && tools.get("subagent", agent) === current) return;
      if (disposeCurrent !== undefined) {
        const dispose = disposeCurrent;
        disposeCurrent = undefined;
        current = undefined;
        dispose();
      }
      const source = tools.get("subagent", agent);
      if (source === undefined || source.name !== "subagent" || typeof source.execute !== "function" ||
        tools.executable("subagent", agent) !== source || inherited.definition !== source || inherited.executable !== source) {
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
            tools.get("subagent", agent) !== wrapper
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
            if (!active || current !== wrapper || tools.get("subagent", agent) !== wrapper) {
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
          if (request.provider !== undefined || request.model !== undefined) {
            return callStock(args);
          }
          const route = await getDefault(agent);
          if (!active || current !== wrapper) {
            throw new Error("stock subagent definition is no longer active for this dispatcher");
          }
          if (route === undefined) return callStock(args);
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
