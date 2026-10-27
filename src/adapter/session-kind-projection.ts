














































































import {
  DISPATCHER_START_COMMAND,
  LEGACY_DISPATCHER_START_COMMAND,
} from "./activation-command.js";


export const SESSION_KIND_PROJECTION_KEY = "sessionKind";











export const SESSION_KIND_PROJECTION_STATE_VERSION = 2;


export const DISPATCHER_SESSION_KIND = "dispatcher";


export type DispatcherSessionKind = typeof DISPATCHER_SESSION_KIND;






export const LEGACY_DISPATCHER_STOP_COMMAND = "dispatcher-stop";






export interface SessionKindProjectionState {
  readonly active: boolean;
  readonly pendingStarts: readonly string[];
  readonly pendingStops: readonly string[];
}


export interface SessionProjectionEventLike {
  readonly type: string;
  readonly data?: unknown;
}


export interface SessionProjectionSchemaLike<T> {
  parse(value: unknown): T;
}







export interface SessionProjectionDefinitionLike<S> {
  readonly key: string;
  readonly stateSchema: SessionProjectionSchemaLike<S>;
  init(header: unknown, inheritedEventCount: number): S;
  apply(state: S, event: SessionProjectionEventLike): S;
  readonly wire: {
    readonly viewSchema: SessionProjectionSchemaLike<unknown>;
    view(state: S): unknown;
  };
  readonly stateVersion: number;
}














export interface SessionProjectionsRegistryLike {
  register(definition: SessionProjectionDefinitionLike<SessionKindProjectionState>): () => void;
  stateOf?(
    session: unknown,
    key: string,
  ): SessionKindProjectionState | undefined;
}


export interface SessionProjectionChildLike {
  readonly sessionProjections?: SessionProjectionsRegistryLike;
}








export interface SessionProjectionHostLike extends SessionProjectionChildLike {
  inject?(
    services: readonly string[],
    callback: (child: SessionProjectionChildLike) => void,
  ): unknown;
}


export const INITIAL_SESSION_KIND_STATE: SessionKindProjectionState =
  Object.freeze({
    active: false,
    pendingStarts: Object.freeze([]) as readonly string[],
    pendingStops: Object.freeze([]) as readonly string[],
  });






export const ACTIVE_SESSION_KIND_STATE: SessionKindProjectionState =
  Object.freeze({
    active: true,
    pendingStarts: Object.freeze([]) as readonly string[],
    pendingStops: Object.freeze([]) as readonly string[],
  });







export function sessionIdOfHeader(header: unknown): string | null {
  if (typeof header !== "object" || header === null) return null;
  const id = (header as { id?: unknown }).id;
  return typeof id === "string" && id.length > 0 ? id : null;
}


















export function initSessionKindProjection(
  header: unknown,
  isMarkedDispatcher?: (sessionId: string) => boolean,
): SessionKindProjectionState {
  if (isMarkedDispatcher === undefined) return INITIAL_SESSION_KIND_STATE;
  const sessionId = sessionIdOfHeader(header);
  if (sessionId === null) return INITIAL_SESSION_KIND_STATE;
  let marked = false;
  try {
    marked = isMarkedDispatcher(sessionId) === true;
  } catch {
    marked = false;
  }
  return marked ? ACTIVE_SESSION_KIND_STATE : INITIAL_SESSION_KIND_STATE;
}


function eventDataOf(
  event: SessionProjectionEventLike,
): Record<string, unknown> | null {
  const data = event.data;
  if (typeof data !== "object" || data === null) return null;
  return data as Record<string, unknown>;
}


function removeAt(
  list: readonly string[],
  index: number,
): readonly string[] {
  return [...list.slice(0, index), ...list.slice(index + 1)];
}






export function applySessionKindProjection(
  state: SessionKindProjectionState,
  event: SessionProjectionEventLike,
): SessionKindProjectionState {
  if (event.type === "command/run") {
    const data = eventDataOf(event);
    if (data === null) return state;
    const commandId = data["commandId"];
    const commandName = data["name"];
    if (
      typeof commandId !== "string" ||
      commandId.length === 0 ||
      typeof commandName !== "string"
    ) {
      return state;
    }
    
    
    
    
    
    if (
      commandName === DISPATCHER_START_COMMAND ||
      commandName === LEGACY_DISPATCHER_START_COMMAND
    ) {
      if (state.pendingStarts.includes(commandId)) return state;
      return {
        ...state,
        pendingStarts: [...state.pendingStarts, commandId],
      };
    }
    
    
    
    
    if (commandName === LEGACY_DISPATCHER_STOP_COMMAND) {
      if (state.pendingStops.includes(commandId)) return state;
      return {
        ...state,
        pendingStops: [...state.pendingStops, commandId],
      };
    }
    return state;
  }

  if (event.type === "command/done") {
    const data = eventDataOf(event);
    if (data === null) return state;
    const commandId = data["commandId"];
    const outcome = data["kind"];
    if (typeof commandId !== "string") return state;
    const startIndex = state.pendingStarts.indexOf(commandId);
    if (startIndex >= 0) {
      return {
        active: outcome === "success" ? true : state.active,
        pendingStarts: removeAt(state.pendingStarts, startIndex),
        pendingStops: state.pendingStops,
      };
    }
    const stopIndex = state.pendingStops.indexOf(commandId);
    if (stopIndex >= 0) {
      return {
        active: outcome === "success" ? false : state.active,
        pendingStarts: state.pendingStarts,
        pendingStops: removeAt(state.pendingStops, stopIndex),
      };
    }
    return state;
  }

  return state;
}


export function viewSessionKind(
  state: SessionKindProjectionState,
): DispatcherSessionKind | null {
  return state.active ? DISPATCHER_SESSION_KIND : null;
}


export function parseSessionKindProjectionState(
  value: unknown,
): SessionKindProjectionState {
  if (typeof value !== "object" || value === null) {
    throw new Error("sessionKind projection state must be an object");
  }
  const record = value as Record<string, unknown>;
  if (typeof record["active"] !== "boolean") {
    throw new Error("sessionKind projection state.active must be a boolean");
  }
  const starts = record["pendingStarts"];
  const stops = record["pendingStops"];
  if (
    !Array.isArray(starts) ||
    !starts.every((entry) => typeof entry === "string")
  ) {
    throw new Error(
      "sessionKind projection state.pendingStarts must be an array of strings",
    );
  }
  if (
    !Array.isArray(stops) ||
    !stops.every((entry) => typeof entry === "string")
  ) {
    throw new Error(
      "sessionKind projection state.pendingStops must be an array of strings",
    );
  }
  return {
    active: record["active"],
    pendingStarts: [...(starts as string[])],
    pendingStops: [...(stops as string[])],
  };
}


export function parseDispatcherSessionKind(
  value: unknown,
): DispatcherSessionKind | null {
  if (value === null || value === DISPATCHER_SESSION_KIND) return value;
  throw new Error(
    `sessionKind wire value must be "${DISPATCHER_SESSION_KIND}" or null`,
  );
}







export interface HostSessionProjectionsLike {
  stateOf?(session: unknown, key: string): unknown;
}








export interface SessionProjectionReadHostLike {
  get?(name: string): unknown;
  readonly sessionProjections?: HostSessionProjectionsLike;
}






export function resolveSessionProjections(
  ctx: SessionProjectionReadHostLike,
): HostSessionProjectionsLike | undefined {
  if (typeof ctx.get === "function") {
    try {
      const service = ctx.get("sessionProjections");
      if (typeof service === "object" && service !== null) {
        return service as HostSessionProjectionsLike;
      }
    } catch {
      
    }
  }
  try {
    return ctx.sessionProjections;
  } catch {
    
    return undefined;
  }
}


















export function sessionKindOf(
  registry: HostSessionProjectionsLike | undefined,
  session: unknown,
): DispatcherSessionKind | null {
  if (registry === undefined || typeof registry.stateOf !== "function") {
    return null;
  }
  let state: unknown;
  try {
    state = registry.stateOf(session, SESSION_KIND_PROJECTION_KEY);
  } catch {
    
    return null;
  }
  if (typeof state !== "object" || state === null) return null;
  const active = (state as { active?: unknown }).active;
  return active === true ? DISPATCHER_SESSION_KIND : null;
}





export const SESSION_KIND_PROJECTION_DEFINITION: SessionProjectionDefinitionLike<SessionKindProjectionState> =
  {
    key: SESSION_KIND_PROJECTION_KEY,
    stateSchema: { parse: parseSessionKindProjectionState },
    init: () => INITIAL_SESSION_KIND_STATE,
    apply: applySessionKindProjection,
    wire: {
      viewSchema: { parse: parseDispatcherSessionKind },
      view: viewSessionKind,
    },
    stateVersion: SESSION_KIND_PROJECTION_STATE_VERSION,
  };













export function sessionKindProjectionDefinition(
  isMarkedDispatcher?: () => ((sessionId: string) => boolean) | undefined,
): SessionProjectionDefinitionLike<SessionKindProjectionState> {
  if (isMarkedDispatcher === undefined) {
    return SESSION_KIND_PROJECTION_DEFINITION;
  }
  return {
    ...SESSION_KIND_PROJECTION_DEFINITION,
    init: (header) =>
      initSessionKindProjection(header, isMarkedDispatcher()),
  };
}


















export function registerSessionKindProjection(
  ctx: SessionProjectionHostLike,
  isMarkedDispatcher?: () => ((sessionId: string) => boolean) | undefined,
): (() => void) | null {
  let dispose: (() => void) | null = null;
  const definition = sessionKindProjectionDefinition(isMarkedDispatcher);
  const registerOn = (host: SessionProjectionChildLike): void => {
    const registry = host.sessionProjections;
    if (registry === undefined || typeof registry.register !== "function") {
      return;
    }
    try {
      dispose = registry.register(definition);
    } catch (error) {
      
      
      
      try {
        console.warn(
          "[multitask-dispatcher] sessionKind projection not registered:",
          error,
        );
      } catch {
        
      }
    }
  };
  if (typeof ctx.inject === "function") {
    ctx.inject(["sessionProjections"], registerOn);
    return dispose;
  }
  registerOn(ctx);
  return dispose;
}
