














































































import type { DispatcherOrigin } from "../core/policy/prompts.js";
import {
  DISPATCHER_START_COMMAND,
  LEGACY_DISPATCHER_START_COMMAND,
} from "./activation-command.js";


export const SESSION_KIND_PROJECTION_KEY = "sessionKind";












































export const SESSION_KIND_PROJECTION_STATE_VERSION = 1;


export const DISPATCHER_SESSION_KIND = "dispatcher";












export const TEAM_LEADER_SESSION_KIND = "dispatcher-team-leader";


export type DispatcherSessionKind =
  | typeof DISPATCHER_SESSION_KIND
  | typeof TEAM_LEADER_SESSION_KIND;






export const LEGACY_DISPATCHER_STOP_COMMAND = "dispatcher-stop";






















export interface SessionKindProjectionState {
  readonly active: boolean;
  readonly pendingStarts: readonly string[];
  readonly pendingStops: readonly string[];
  


  readonly resolved?: boolean;
  
  readonly sessionId?: string;
  











  readonly dispatcherClass?: DispatcherOrigin;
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










export interface ProjectionHandleLike<S> {
  stateOf(session: unknown): S;
  dispose?(): Promise<void> | void;
}








export type SessionProjectionRegistrationLike =
  | (() => void)
  | ProjectionHandleLike<SessionKindProjectionState>
  | PromiseLike<ProjectionHandleLike<SessionKindProjectionState>>;














export interface SessionProjectionsRegistryLike {
  register(
    definition: SessionProjectionDefinitionLike<SessionKindProjectionState>,
  ): SessionProjectionRegistrationLike;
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





export const UNRESOLVED_SESSION_KIND_STATE: SessionKindProjectionState =
  Object.freeze({
    active: false,
    pendingStarts: Object.freeze([]) as readonly string[],
    pendingStops: Object.freeze([]) as readonly string[],
    resolved: false,
  });







export type DispatcherMarkAnswer = "dispatcher" | "not-dispatcher" | "unknown";


export type DispatcherMarkProbe = (sessionId: string) => DispatcherMarkAnswer;







export function sessionIdOfHeader(header: unknown): string | null {
  if (typeof header !== "object" || header === null) return null;
  const id = (header as { id?: unknown }).id;
  return typeof id === "string" && id.length > 0 ? id : null;
}














function settleFromAnswer(
  state: SessionKindProjectionState,
  sessionId: string,
  answer: DispatcherMarkAnswer,
): SessionKindProjectionState {
  if (answer === "unknown") {
    return state.resolved === false && state.sessionId === sessionId
      ? state
      : {
          ...state,
          resolved: false,
          sessionId,
        };
  }
  const marked = answer === "dispatcher";
  return {
    active: marked ? true : state.active,
    pendingStarts: state.pendingStarts,
    pendingStops: state.pendingStops,
    ...(marked ? { dispatcherClass: "spawned" as const } : classOf(state)),
  };
}






function classOf(
  state: SessionKindProjectionState,
): { dispatcherClass?: DispatcherOrigin } {
  return state.dispatcherClass === undefined
    ? {}
    : { dispatcherClass: state.dispatcherClass };
}


























export function initSessionKindProjection(
  header: unknown,
  probe?: DispatcherMarkProbe,
): SessionKindProjectionState {
  const sessionId = sessionIdOfHeader(header);
  if (sessionId === null) return INITIAL_SESSION_KIND_STATE;
  if (probe === undefined) {
    
    
    return INITIAL_SESSION_KIND_STATE;
  }
  let answer: DispatcherMarkAnswer = "unknown";
  try {
    answer = probe(sessionId);
  } catch {
    answer = "unknown";
  }
  return settleFromAnswer(INITIAL_SESSION_KIND_STATE, sessionId, answer);
}



































export function resolveSessionKindState(
  state: SessionKindProjectionState,
  probe?: DispatcherMarkProbe,
): SessionKindProjectionState {
  if (state.resolved !== false) return state;
  const sessionId = state.sessionId;
  if (sessionId === undefined || probe === undefined) return state;
  let answer: DispatcherMarkAnswer = "unknown";
  try {
    answer = probe(sessionId);
  } catch {
    answer = "unknown";
  }
  return settleFromAnswer(state, sessionId, answer);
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
  probe?: DispatcherMarkProbe,
): SessionKindProjectionState {
  state = resolveSessionKindState(state, probe);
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
      
      
      
      
      
      
      
      
      
      const startedHere = outcome === "success";
      return {
        ...state,
        active: startedHere ? true : state.active,
        pendingStarts: removeAt(state.pendingStarts, startIndex),
        ...(startedHere && state.dispatcherClass !== "spawned"
          ? { dispatcherClass: "user" as const }
          : classOf(state)),
      };
    }
    const stopIndex = state.pendingStops.indexOf(commandId);
    if (stopIndex >= 0) {
      return {
        ...state,
        active: outcome === "success" ? false : state.active,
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
  if (!state.active) return null;
  return state.dispatcherClass === "spawned"
    ? TEAM_LEADER_SESSION_KIND
    : DISPATCHER_SESSION_KIND;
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
  const resolved = record["resolved"];
  const sessionId = record["sessionId"];
  if (resolved !== undefined && typeof resolved !== "boolean") {
    throw new Error(
      "sessionKind projection state.resolved must be a boolean when present",
    );
  }
  if (sessionId !== undefined && typeof sessionId !== "string") {
    throw new Error(
      "sessionKind projection state.sessionId must be a string when present",
    );
  }
  const dispatcherClass = record["dispatcherClass"];
  if (
    dispatcherClass !== undefined &&
    dispatcherClass !== "user" &&
    dispatcherClass !== "spawned"
  ) {
    throw new Error(
      'sessionKind projection state.dispatcherClass must be "user" or "spawned" when present',
    );
  }
  return {
    active: record["active"],
    pendingStarts: [...(starts as string[])],
    pendingStops: [...(stops as string[])],
    ...(resolved !== undefined ? { resolved } : {}),
    ...(sessionId !== undefined ? { sessionId } : {}),
    ...(dispatcherClass !== undefined ? { dispatcherClass } : {}),
  };
}


export function parseDispatcherSessionKind(
  value: unknown,
): DispatcherSessionKind | null {
  if (
    value === null ||
    value === DISPATCHER_SESSION_KIND ||
    value === TEAM_LEADER_SESSION_KIND
  ) {
    return value;
  }
  throw new Error(
    `sessionKind wire value must be "${DISPATCHER_SESSION_KIND}", ` +
      `"${TEAM_LEADER_SESSION_KIND}", or null`,
  );
}













export interface HostSessionProjectionsLike {
  stateOf?(session: unknown, key: string): unknown;
  snapshot?(session: unknown, keys?: readonly string[]): unknown;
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








const CORDIS_ORIGINAL_SYMBOL = Symbol.for("cordis.original");

function projectionHandleOwner(registry: unknown): object | undefined {
  if (
    (typeof registry !== "object" && typeof registry !== "function") ||
    registry === null
  ) {
    return undefined;
  }
  try {
    const original = (registry as Record<symbol, unknown>)[
      CORDIS_ORIGINAL_SYMBOL
    ];
    if (typeof original === "object" && original !== null) return original;
    if (typeof original === "function") return original;
  } catch {
    
  }
  return registry;
}






const projectionHandles = new WeakMap<
  object,
  Map<string, ProjectionHandleLike<SessionKindProjectionState>>
>();

function rememberProjectionHandle(
  registry: unknown,
  key: string,
  handle: ProjectionHandleLike<SessionKindProjectionState>,
): void {
  const owner = projectionHandleOwner(registry);
  if (owner === undefined) return;
  let handles = projectionHandles.get(owner);
  if (handles === undefined) {
    handles = new Map();
    projectionHandles.set(owner, handles);
  }
  handles.set(key, handle);
}

function forgetProjectionHandle(registry: unknown, key: string): void {
  const owner = projectionHandleOwner(registry);
  if (owner === undefined) return;
  projectionHandles.get(owner)?.delete(key);
}

function rememberedProjectionHandle(
  registry: unknown,
  key: string,
): ProjectionHandleLike<SessionKindProjectionState> | undefined {
  const owner = projectionHandleOwner(registry);
  if (owner === undefined) return undefined;
  return projectionHandles.get(owner)?.get(key);
}


function isAwaitableRegistration(
  value: unknown,
): value is PromiseLike<ProjectionHandleLike<SessionKindProjectionState>> {
  if (
    (typeof value !== "object" && typeof value !== "function") ||
    value === null
  ) {
    return false;
  }
  try {
    return typeof (value as { then?: unknown }).then === "function";
  } catch {
    return false;
  }
}


function isProjectionHandle(
  value: unknown,
): value is ProjectionHandleLike<SessionKindProjectionState> {
  if (
    (typeof value !== "object" && typeof value !== "function") ||
    value === null
  ) {
    return false;
  }
  try {
    return typeof (value as { stateOf?: unknown }).stateOf === "function";
  } catch {
    return false;
  }
}


function disposeProjectionHandle(handle: {
  dispose?(): Promise<void> | void;
}): void {
  try {
    const released = handle.dispose?.();
    if (released !== undefined) {
      void Promise.resolve(released).catch(() => {
        
      });
    }
  } catch {
    
  }
}

























export function sessionKindOf(
  registry: HostSessionProjectionsLike | undefined,
  session: unknown,
): typeof DISPATCHER_SESSION_KIND | null {
  const state = sessionKindStateOf(registry, session);
  return state !== undefined && state.active === true
    ? DISPATCHER_SESSION_KIND
    : null;
}













function sessionKindStateOf(
  registry: HostSessionProjectionsLike | undefined,
  session: unknown,
): SessionKindProjectionState | undefined {
  if (registry === undefined) return undefined;
  const handle = rememberedProjectionHandle(
    registry,
    SESSION_KIND_PROJECTION_KEY,
  );
  if (handle !== undefined) {
    let state: unknown;
    try {
      state = handle.stateOf(session);
    } catch {
      
      return undefined;
    }
    return sessionKindStateFrom(state);
  }
  return sessionKindStateFromRegistry(registry, session);
}


function sessionKindStateFrom(
  value: unknown,
): SessionKindProjectionState | undefined {
  try {
    return parseSessionKindProjectionState(value);
  } catch {
    return undefined;
  }
}







function sessionKindStateFromRegistry(
  registry: HostSessionProjectionsLike,
  session: unknown,
): SessionKindProjectionState | undefined {
  let read: unknown;
  try {
    read = registry.stateOf;
  } catch {
    return undefined;
  }
  if (typeof read !== "function") return undefined;
  let state: unknown;
  try {
    state = (read as (session: unknown, key: string) => unknown).call(
      registry,
      session,
      SESSION_KIND_PROJECTION_KEY,
    );
  } catch {
    
    
    return undefined;
  }
  return sessionKindStateFrom(state);
}






























export function dispatcherClassOf(
  registry: HostSessionProjectionsLike | undefined,
  session: unknown,
): DispatcherOrigin | null {
  const state = sessionKindStateOf(registry, session);
  if (state === undefined || state.active !== true) return null;
  return state.dispatcherClass === undefined ? null : state.dispatcherClass;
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
  probeOf?: () => DispatcherMarkProbe | undefined,
): SessionProjectionDefinitionLike<SessionKindProjectionState> {
  if (probeOf === undefined) {
    return SESSION_KIND_PROJECTION_DEFINITION;
  }
  return {
    ...SESSION_KIND_PROJECTION_DEFINITION,
    init: (header) => initSessionKindProjection(header, probeOf()),
    apply: (state, event) =>
      applySessionKindProjection(state, event, probeOf()),
    wire: {
      ...SESSION_KIND_PROJECTION_DEFINITION.wire,
      
      
      
      
      view: (state) => viewSessionKind(resolveSessionKindState(state, probeOf())),
    },
  };
}




























export function registerSessionKindProjection(
  ctx: SessionProjectionHostLike,
  probeOf?: () => DispatcherMarkProbe | undefined,
): (() => void) | null {
  const definition = sessionKindProjectionDefinition(probeOf);
  
  let dispose: (() => void) | null = null;
  
  let registeredOn: unknown;
  
  let legacyDispose: (() => void) | null = null;
  
  let projectionHandle:
    | ProjectionHandleLike<SessionKindProjectionState>
    | undefined;
  
  let releaseRequested = false;

  const warn = (error: unknown): void => {
    
    
    
    try {
      console.warn(
        "[multitask-dispatcher] sessionKind projection not registered:",
        error,
      );
    } catch {
      
    }
  };

  const release = (): void => {
    releaseRequested = true;
    if (registeredOn !== undefined) {
      forgetProjectionHandle(registeredOn, definition.key);
    }
    const legacy = legacyDispose;
    legacyDispose = null;
    if (legacy !== null) {
      try {
        legacy();
      } catch {
        
      }
    }
    const handle = projectionHandle;
    projectionHandle = undefined;
    if (handle !== undefined) disposeProjectionHandle(handle);
  };

  const adopt = (answer: unknown): void => {
    if (isAwaitableRegistration(answer)) {
      
      
      
      void Promise.resolve(answer).then(
        (ready) => {
          if (!isProjectionHandle(ready)) return;
          if (releaseRequested) {
            
            disposeProjectionHandle(ready);
            return;
          }
          projectionHandle = ready;
          if (registeredOn !== undefined) {
            rememberProjectionHandle(registeredOn, definition.key, ready);
          }
        },
        (error: unknown) => warn(error),
      );
      return;
    }
    if (typeof answer === "function") {
      
      if (releaseRequested) {
        try {
          answer();
        } catch {
          
        }
        return;
      }
      legacyDispose = answer as () => void;
      return;
    }
    if (isProjectionHandle(answer)) {
      if (releaseRequested) {
        disposeProjectionHandle(answer);
        return;
      }
      projectionHandle = answer;
      if (registeredOn !== undefined) {
        rememberProjectionHandle(registeredOn, definition.key, answer);
      }
    }
  };

  const registerOn = (host: SessionProjectionChildLike): void => {
    let registry: SessionProjectionsRegistryLike | undefined;
    try {
      registry = host.sessionProjections;
    } catch {
      return;
    }
    if (registry === undefined) return;
    let register: unknown;
    try {
      register = registry.register;
    } catch {
      
      return;
    }
    if (typeof register !== "function") return;
    registeredOn = registry;
    dispose = release;
    let answer: unknown;
    try {
      answer = (register as (
        definition: SessionProjectionDefinitionLike<SessionKindProjectionState>,
      ) => SessionProjectionRegistrationLike).call(registry, definition);
    } catch (error) {
      dispose = null;
      registeredOn = undefined;
      warn(error);
      return;
    }
    adopt(answer);
  };
  if (typeof ctx.inject === "function") {
    ctx.inject(["sessionProjections"], registerOn);
    return dispose;
  }
  registerOn(ctx);
  return dispose;
}
