
































import { Buffer } from "node:buffer";

import type { ModelRoute } from "./types.js";










export const MODEL_CHOICE_COMMAND = "model-choice";

export type ModelChoiceUpdatedBy = "dispatcher" | "human" | "system";


export type ModelChoiceMode = "locked" | "all" | "subset";


export type ModelChoiceRoute = ModelRoute;


export type ModelChoiceState = {
  mode: ModelChoiceMode;
  
  routes: readonly ModelChoiceRoute[];
  updatedAt?: string;
  updatedBy?: ModelChoiceUpdatedBy;
  
  settingsHash?: string;
};





export const LOCKED_MODEL_CHOICE: ModelChoiceState = Object.freeze({
  mode: "locked",
  routes: Object.freeze([]) as readonly ModelChoiceRoute[],
});

const NO_ROUTES: readonly ModelChoiceRoute[] = LOCKED_MODEL_CHOICE.routes;





export const MODEL_CHOICE_ROW_KEY_PREFIX = "profile_";








export function modelChoiceRowKey(profileName: string): string {
  const profile = typeof profileName === "string" ? profileName.trim() : "";
  if (profile.length === 0) {
    throw new Error("model choice profile name must be a non-empty string");
  }
  return `${MODEL_CHOICE_ROW_KEY_PREFIX}${Buffer.from(profile, "utf8").toString("base64url")}`;
}





export const MODEL_CHOICE_ROW_KEY = "profile";






export interface ModelChoiceRowStore {
  
  readonly key: string;
  read():
    | ModelChoiceState
    | undefined
    | Promise<ModelChoiceState | undefined>;
  write(state: ModelChoiceState): void | Promise<void>;
}


export interface ModelChoiceChange {
  mode: ModelChoiceMode;
  routes: readonly ModelChoiceRoute[];
  updatedBy: ModelChoiceUpdatedBy;
  
  updatedAt?: string;
  settingsHash?: string;
}

function isRow(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeTimestamp(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string") {
    throw new Error("model choice.updatedAt must be a string");
  }
  const normalized = value.trim();
  if (normalized.length === 0) {
    throw new Error("model choice.updatedAt must be a non-empty string");
  }
  return normalized;
}

function normalizeActor(value: unknown): ModelChoiceUpdatedBy | undefined {
  if (value === undefined) return undefined;
  if (value !== "dispatcher" && value !== "human" && value !== "system") {
    throw new Error(
      "model choice.updatedBy must be 'dispatcher', 'human', or 'system'",
    );
  }
  return value;
}

function normalizeSettingsHash(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string") {
    throw new Error("model choice.settingsHash must be a string");
  }
  const normalized = value.trim();
  if (normalized.length === 0) {
    throw new Error("model choice.settingsHash must be a non-empty string");
  }
  return normalized;
}

function normalizeRoute(value: unknown): ModelChoiceRoute {
  if (!isRow(value)) {
    throw new Error("model choice.routes[] must be an object");
  }
  const provider =
    typeof value.provider === "string" ? value.provider.trim() : "";
  const model = typeof value.model === "string" ? value.model.trim() : "";
  if (provider.length === 0 || model.length === 0) {
    throw new Error("model choice.routes[] needs non-empty provider and model");
  }
  return Object.freeze({ provider, model });
}






function normalizeRoutes(
  mode: ModelChoiceMode,
  value: unknown,
): readonly ModelChoiceRoute[] {
  if (mode !== "subset") {
    if (value === undefined) return NO_ROUTES;
    if (!Array.isArray(value) || value.length !== 0) {
      throw new Error(`model choice mode '${mode}' must not carry routes`);
    }
    return NO_ROUTES;
  }
  if (!Array.isArray(value) || value.length === 0) {
    throw new Error("model choice mode 'subset' needs a non-empty route list");
  }
  const routes: ModelChoiceRoute[] = [];
  const seen = new Set<string>();
  for (const entry of value) {
    const route = normalizeRoute(entry);
    const key = `${route.provider}\u0000${route.model}`;
    if (seen.has(key)) continue;
    seen.add(key);
    routes.push(route);
  }
  return Object.freeze(routes);
}


function buildModelChoiceState(input: {
  mode: unknown;
  routes: unknown;
  updatedAt?: unknown;
  updatedBy?: unknown;
  settingsHash?: unknown;
}): ModelChoiceState {
  const mode = input.mode;
  if (mode !== "locked" && mode !== "all" && mode !== "subset") {
    throw new Error(
      "model choice.mode must be 'locked', 'all', or 'subset'",
    );
  }
  const routes = normalizeRoutes(mode, input.routes);
  const updatedAt = normalizeTimestamp(input.updatedAt);
  const updatedBy = normalizeActor(input.updatedBy);
  const settingsHash = normalizeSettingsHash(input.settingsHash);
  return Object.freeze({
    mode,
    routes,
    ...(updatedAt !== undefined ? { updatedAt } : {}),
    ...(updatedBy !== undefined ? { updatedBy } : {}),
    ...(settingsHash !== undefined ? { settingsHash } : {}),
  });
}









export function parseModelChoiceState(raw: unknown): ModelChoiceState {
  if (!isRow(raw)) {
    throw new Error("model choice row must be an object");
  }
  if (raw.mode === undefined) return LOCKED_MODEL_CHOICE;
  return buildModelChoiceState({
    mode: raw.mode,
    routes: raw.routes,
    updatedAt: raw.updatedAt,
    updatedBy: raw.updatedBy,
    settingsHash: raw.settingsHash,
  });
}






export function normalizeModelChoiceState(raw: unknown): ModelChoiceState {
  try {
    return parseModelChoiceState(raw);
  } catch {
    return LOCKED_MODEL_CHOICE;
  }
}





export async function readModelChoiceState(
  store: ModelChoiceRowStore,
): Promise<ModelChoiceState> {
  try {
    return normalizeModelChoiceState(await store.read());
  } catch {
    return LOCKED_MODEL_CHOICE;
  }
}






export async function writeModelChoiceState(
  store: ModelChoiceRowStore,
  change: ModelChoiceChange,
  now: () => Date = () => new Date(),
): Promise<ModelChoiceState> {
  const state = buildModelChoiceState({
    mode: change.mode,
    routes: change.routes,
    updatedAt: change.updatedAt ?? now().toISOString(),
    updatedBy: change.updatedBy,
    settingsHash: change.settingsHash,
  });
  await store.write(state);
  return state;
}








export interface ModelChoiceAccessor {
  
  mode(): ModelChoiceMode;
  
  routes(): readonly ModelChoiceRoute[];
  
  isUnlocked(): boolean;
  
  state(): ModelChoiceState;
  
  refresh(): Promise<ModelChoiceState>;
  





  whenReady(): Promise<void>;
  



  setMode(
    mode: ModelChoiceMode,
    routes: readonly ModelChoiceRoute[],
    updatedBy: ModelChoiceUpdatedBy,
    settingsHash?: string,
  ): Promise<ModelChoiceState>;
}


export function createModelChoiceAccessor(
  store: ModelChoiceRowStore,
): ModelChoiceAccessor {
  let current: ModelChoiceState = LOCKED_MODEL_CHOICE;
  let ready: Promise<void> | undefined;

  const refresh = async (): Promise<ModelChoiceState> => {
    
    
    current = await readModelChoiceState(store);
    return current;
  };

  return {
    mode(): ModelChoiceMode {
      return current.mode;
    },

    routes(): readonly ModelChoiceRoute[] {
      return current.routes;
    },

    isUnlocked(): boolean {
      return current.mode !== "locked";
    },

    state(): ModelChoiceState {
      return current;
    },

    refresh,

    whenReady(): Promise<void> {
      ready ??= refresh().then(() => undefined);
      return ready;
    },

    async setMode(
      mode: ModelChoiceMode,
      routes: readonly ModelChoiceRoute[],
      updatedBy: ModelChoiceUpdatedBy,
      settingsHash?: string,
    ): Promise<ModelChoiceState> {
      
      const next = await writeModelChoiceState(store, {
        mode,
        routes,
        updatedBy,
        ...(settingsHash !== undefined ? { settingsHash } : {}),
      });
      current = next;
      return next;
    },
  };
}
