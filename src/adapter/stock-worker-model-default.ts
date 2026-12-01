














import { MODEL_CHOICE_UNLOCK_COMMANDS } from "../core/model-choice-action.js";
import { parseRouteToken } from "../core/model-choice-routes.js";
import {
  modelRouteGateActive,
  resolveModelRoute,
  usableModelRoute,
  type ModelRouteGateSettings,
} from "../core/model-route-gate.js";
import type { ModelRoute } from "../core/types.js";






export const STOCK_WORKER_MODEL_CHOICE_LOCKED_ERROR =
  `model choice is locked: omit provider, model, and reasoning_effort so workers use the inherited provider, model, and reasoning. To unlock first, ${MODEL_CHOICE_UNLOCK_COMMANDS}.`;





export const MODEL_CHOICE_LOCK_STATE_UNREADABLE_ERROR =
  "cannot read model-choice lock state; retry, or run /model-choice status";

export interface StockWorkerModelRoute {
  readonly provider: string;
  readonly model: string;
  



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
    





    executable?(name: string, scope: object): StockWorkerToolDefinition | undefined;
    register(definition: StockWorkerToolDefinition): () => void;
  };
  
  readonly inherited: () => {
    definition: StockWorkerToolDefinition | undefined;
    executable?: StockWorkerToolDefinition | undefined;
  };
  readonly onToolsChange: (listener: () => void) => () => void;
  
  readonly getDefault: (agent: object) => Promise<StockWorkerModelRoute | undefined>;
  




  readonly isModelChoiceUnlocked?: () => boolean;
  



  readonly modelChoiceReady?: () => Promise<void>;
  







  readonly modelRouteGate?: () => ModelRouteGateSettings | undefined;
  







  readonly spawnDirect?: (
    request: Record<string, unknown>,
    exec: unknown,
  ) => Promise<unknown>;
  








  readonly commandRouteAllowed?: (route: ModelRoute) => boolean;
}










const resultNotices = new WeakMap<object, string>();


export function frozenPolicyBypassedNotice(route: string): string {
  return (
    `dsh-bot: this chat's frozen stock model policy refused route "${route}"; ` +
    "the worker was spawned directly on it per the dsh-bot plugin settings."
  );
}





function withNotice(result: unknown, notices: readonly string[]): unknown {
  if (notices.length === 0) return result;
  if (result === null || typeof result !== "object") return result;
  resultNotices.set(result, notices.join("\n"));
  return result;
}


export function stockWorkerNotice(value: unknown): string | undefined {
  if (value === null || typeof value !== "object") return undefined;
  return resultNotices.get(value);
}






const FROZEN_SESSION_ROUTE_MARKER = "is not allowed for this Session";


function requestedRoute(request: Record<string, unknown> | undefined): string | undefined {
  const provider = request?.provider;
  const model = request?.model;
  if (typeof provider !== "string" || provider === "") return undefined;
  if (typeof model !== "string" || model === "") return undefined;
  return provider + "/" + model;
}


function thrownMessage(error: unknown): string | undefined {
  if (error instanceof Error) return error.message;
  if (error !== null && typeof error === "object") {
    const message = (error as { message?: unknown }).message;
    if (typeof message === "string") return message;
  }
  return undefined;
}


function quotedRoute(message: string): string | undefined {
  const anchored = /"([^"]+)"\s+is not allowed for this Session/.exec(message);
  if (anchored !== null) return anchored[1];
  const anyQuotedRoute = /"([^"\s]*\/[^"\s]*)"/.exec(message);
  return anyQuotedRoute?.[1];
}


function frozenSessionRouteError(route: string): Error {
  return new Error(
    `child LLM route "${route}" is not allowed for this Session: this chat started before the route was unlocked, so this session cannot use it; open a new chat to use that route.`,
  );
}







export function registerStockWorkerModelDefaultBridge(
  options: StockWorkerModelDefaultBridgeOptions,
): () => void {
  const { agent, tools, getDefault } = options;
  let active = true;
  let refreshing = false;
  let current: StockWorkerToolDefinition | undefined;
  let disposeCurrent: (() => void) | undefined;
  let capturedSource: StockWorkerToolDefinition | undefined;

  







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
  
  const executableAgrees = (
    own: StockWorkerToolDefinition | undefined,
    inherited: StockWorkerToolDefinition | undefined,
  ): boolean =>
    typeof executableStockTool !== "function" ||
    (own === inherited && own !== undefined);

  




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

          






          const settings = options.modelRouteGate?.();
          const gateActive = settings !== undefined && modelRouteGateActive(settings);
          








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
              
              
              throw new Error(MODEL_CHOICE_LOCK_STATE_UNREADABLE_ERROR);
            }
            
            if (!active || current !== wrapper || readStockTool(agent) !== wrapper) {
              throw new Error("stock subagent definition is no longer active for this dispatcher");
            }
          }

          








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
            
            
            if (decision.kind === "rejected") throw new Error(decision.message);
            if (decision.kind === "route") {
              
              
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
