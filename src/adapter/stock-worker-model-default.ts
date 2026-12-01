/**
 * Per-dispatcher shadow for stock `subagent`. It supplies a stored worker route
 * as an ordinary stock selection request, so stock's Session allowlist,
 * preflight, Runtime authority and manager still decide whether a child starts.
 *
 * ADR-0039 adds two things on top. The plugin's model-route settings, when
 * their allowed list is non-empty, decide here first: an explicit route off the
 * list is refused with a plain message, one on the list goes to stock regardless
 * of the command lock, and the settings worker default applies after the
 * dispatcher's stored one. And when stock then refuses an accepted route with
 * its frozen per-chat policy (the chat began before the route existed), the
 * worker is spawned directly through `spawnDirect` and a one-line notice is
 * paired with the result — the remedy the command unlock never had.
 */

import { MODEL_CHOICE_UNLOCK_COMMANDS } from "../core/model-choice-action.js";
import { parseRouteToken } from "../core/model-choice-routes.js";
import {
  modelRouteGateActive,
  resolveModelRoute,
  usableModelRoute,
  type ModelRouteGateSettings,
} from "../core/model-route-gate.js";
import type { ModelRoute } from "../core/types.js";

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
   * ADR-0039: the plugin's model-route settings, read LIVE on every call.
   * Absent, or an empty allowed list, keeps the command-lock flow exactly as
   * it was. A NON-EMPTY allowed list makes the settings authoritative here:
   * an explicit route must be on the list (and the command lock does not
   * additionally refuse it), and the settings worker default applies after
   * the dispatcher's stored one.
   */
  readonly modelRouteGate?: () => ModelRouteGateSettings | undefined;
  /**
   * ADR-0039: spawn the worker directly when stock refuses an accepted route
   * with its frozen per-chat policy. Called with the request that was sent to
   * stock (injected route included) and the tool execution; its answer is
   * handed back as the tool result, paired out-of-band with a one-line bypass
   * notice for render. Absent, the frozen rejection is translated as before
   * and nothing is spawned.
   */
  readonly spawnDirect?: (
    request: Record<string, unknown>,
    exec: unknown,
  ) => Promise<unknown>;
  /**
   * ADR-0039: whether the model_choice command's CURRENT policy allows a
   * route — `all` allows every route, `subset` only its own routes, `locked`
   * none. The frozen-policy bypass is licensed by the SETTINGS gate when their
   * allowed list is non-empty, and otherwise by THIS alone: a stale chat must
   * get the remedy, but never widen what the user's command allowlist
   * excludes. Absent, no route is licensed and the frozen rejection is
   * translated as before.
   */
  readonly commandRouteAllowed?: (route: ModelRoute) => boolean;
}

/**
 * Notices carried out-of-band, one entry per tool result.
 *
 * The stock `subagent` tool schema is closed (`additionalProperties: false`),
 * so a result property holding dsh-bot's notice fails the caller's output
 * validation before render runs. The map leaves the result bytes untouched —
 * and therefore schema-clean — while the render hook below can still read the
 * notice for the exact object stock returned.
 */
const resultNotices = new WeakMap<object, string>();

/** The notice for a frozen stock policy the plugin bypassed per its settings. */
export function frozenPolicyBypassedNotice(route: string): string {
  return (
    `dsh-bot: this chat's frozen stock model policy refused route "${route}"; ` +
    "the worker was spawned directly on it per the dsh-bot plugin settings."
  );
}

/**
 * Attach the notices to a result out-of-band; the result object itself is
 * returned untouched. Primitive results cannot be keyed and stay as they are.
 */
function withNotice(result: unknown, notices: readonly string[]): unknown {
  if (notices.length === 0) return result;
  if (result === null || typeof result !== "object") return result;
  resultNotices.set(result, notices.join("\n"));
  return result;
}

/** The notice a tool result carries, when it carries one. */
export function stockWorkerNotice(value: unknown): string | undefined {
  if (value === null || typeof value !== "object") return undefined;
  return resultNotices.get(value);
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
           * ADR-0039: the settings gate, read live on this call. Active (a
           * non-empty allowed list) it is authoritative for the whole flow and
           * licenses the bypass below on its own; inactive, the command-lock
           * flow decides as before and only the command's CURRENT allowlist
           * licenses a bypass.
           */
          const settings = options.modelRouteGate?.();
          const gateActive = settings !== undefined && modelRouteGateActive(settings);
          /**
           * Single catch point for every call into the original stock tool.
           * Stock reports a frozen-session route rejection in internal terms.
           * A route the plugin licensed — the settings gate, else the command's
           * current allowlist — is then spawned directly (`spawnDirect`,
           * ADR-0039) and a one-line notice is paired with the result; unlicensed, or
           * without that seam, the one failure is translated and rethrown as
           * before. Everything else is rethrown untouched.
           */
          const callStock = async (callArgs: unknown): Promise<unknown> => {
            try {
              return await source.execute.call(source, callArgs, exec);
            } catch (error) {
              const message = thrownMessage(error);
              if (message === undefined || !message.includes(FROZEN_SESSION_ROUTE_MARKER)) throw error;
              const route = requestedRoute(request) ?? quotedRoute(message);
              if (route === undefined) throw error;
              const parsed = parseRouteToken(route);
              const licensed =
                gateActive ||
                (parsed instanceof Error === false &&
                  options.commandRouteAllowed !== undefined &&
                  options.commandRouteAllowed(parsed));
              if (options.spawnDirect === undefined || !licensed) throw frozenSessionRouteError(route);
              // The same request stock was sent, route included.
              const sent = callArgs !== null && typeof callArgs === "object" && !Array.isArray(callArgs)
                ? (callArgs as Record<string, unknown>)
                : (request ?? {});
              const spawned = await options.spawnDirect(sent, exec);
              return withNotice(spawned, [frozenPolicyBypassedNotice(route)]);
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

          /**
           * ADR-0039: the settings gate, read live. Active (a non-empty allowed
           * list) it is authoritative: an explicit route off the list is refused
           * with the plain settings message; one on the list goes to stock
           * whatever the command lock says; with no explicit route the
           * dispatcher's stored default, then the settings worker default,
           * apply (each ignored with a notice when off the list), else inherit.
           * Inactive, the command-lock flow below is exactly what it was.
           */
          if (settings !== undefined && gateActive) {
            const explicit = usableModelRoute({ provider: request.provider, model: request.model });
            if (explicit !== undefined) {
              const decision = resolveModelRoute(settings, "worker", explicit);
              if (decision.kind === "rejected") throw new Error(decision.message);
              return callStock(args);
            }
            const stored = await getDefault(agent);
            if (!active || current !== wrapper) {
              throw new Error("stock subagent definition is no longer active for this dispatcher");
            }
            const decision = resolveModelRoute(
              settings,
              "worker",
              undefined,
              stored === undefined ? [] : [stored],
            );
            // Unreachable by construction (no explicit route was named), kept
            // so the narrowing below reads the notices without a cast.
            if (decision.kind === "rejected") throw new Error(decision.message);
            if (decision.kind === "route") {
              // Carry the stored effort only when the stored route is the one
              // that won; an explicit caller reasoning_effort stays authoritative.
              const fromStored =
                stored !== undefined &&
                stored.provider === decision.route.provider &&
                stored.model === decision.route.model
                  ? stored.reasoning_effort
                  : undefined;
              const routed: Record<string, unknown> = {
                ...request,
                provider: decision.route.provider,
                model: decision.route.model,
              };
              if (routed.reasoning_effort === undefined && fromStored !== undefined) {
                routed.reasoning_effort = fromStored;
              }
              return withNotice(await callStock(routed), decision.notices);
            }
            return withNotice(await callStock(args), decision.notices);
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
      /**
       * ADR-0039: surface the notice paired with the result. The stock render
       * stays authoritative for the stock text; the notice is one more text
       * block after it, so the model reads "started subagent X" and then the
       * one line dsh-bot added. Only when the stock definition renders.
       */
      const sourceRender = source.render;
      if (typeof sourceRender === "function") {
        const stockRender = sourceRender as (args: unknown, value: unknown) => unknown;
        wrapper = {
          ...wrapper,
          render(args: unknown, value: unknown): unknown {
            const rendered = stockRender.call(source, args, value);
            const notice = stockWorkerNotice(value);
            if (notice === undefined) return rendered;
            const blocks = Array.isArray(rendered)
              ? rendered
              : typeof rendered === "string"
                ? [{ type: "text", text: rendered }]
                : [];
            return [...blocks, { type: "text", text: notice }];
          },
        };
      }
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
