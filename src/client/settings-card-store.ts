









































import { CLIENT_MODULE_ID } from "./wrapper.js";
import type {
  ConfigFormSnapshotLike,
  ConfigPageFormLike,
  SettingsPathOpLike,
} from "./context.js";
import { LOCALE_NAMESPACE } from "./overlay.js";
import { formatRoute, parseRouteToken } from "../core/model-choice-routes.js";
import { normalizeAllowedRoutes, usableModelRoute } from "../core/model-route-gate.js";






export const PLUGINS_ROW_CONFIG_SLOT = "plugins.row.config";





export interface SettingsCardRegistrationOptions {
  
  readonly name: string;
  
  readonly key: string;
  
  readonly locale: string;
}







export function settingsCardRegistration(): SettingsCardRegistrationOptions {
  return {
    name: PLUGINS_ROW_CONFIG_SLOT,
    key: `${CLIENT_MODULE_ID}#${LOCALE_NAMESPACE}`,
    locale: LOCALE_NAMESPACE,
  };
}


export const SETTINGS_CARD_TITLE_KEY = "settings.card.title";
export const SETTINGS_CARD_DESCRIPTION_KEY = "settings.card.description";
export const SETTINGS_CARD_EXPAND_KEY = "settings.card.expand";
export const SETTINGS_CARD_COLLAPSE_KEY = "settings.card.collapse";
export const SETTINGS_CARD_UNSAVED_KEY = "settings.card.unsaved";
export const SETTINGS_CARD_READONLY_KEY = "settings.card.readonly";
export const SETTINGS_CARD_SAVE_KEY = "settings.card.save";
export const SETTINGS_CARD_DISCARD_KEY = "settings.card.discard";
export const SETTINGS_CARD_FAILED_KEY = "settings.card.failed";


export const SETTINGS_CARD_OVERRIDDEN_KEY = "settings.card.overridden";
export const SETTINGS_CARD_RESET_KEY = "settings.card.reset";
export const SETTINGS_CARD_INVALID_KEY = "settings.card.invalid";

export const SETTINGS_CARD_ROUTE_NONE_KEY = "settings.card.route.none";
export const SETTINGS_CARD_ROUTE_PROVIDER_KEY = "settings.card.route.provider";
export const SETTINGS_CARD_ROUTE_MODEL_KEY = "settings.card.route.model";
export const SETTINGS_CARD_ROUTE_ADD_KEY = "settings.card.route.add";
export const SETTINGS_CARD_ROUTE_REMOVE_KEY = "settings.card.route.remove";
export const SETTINGS_CARD_ROUTE_EMPTY_KEY = "settings.card.route.empty";


export type SettingsCardWrite =
  | { readonly kind: "set"; readonly field: string; readonly value: unknown }
  | { readonly kind: "clear"; readonly field: string };







export interface SettingsCardFieldSpec {
  
  readonly field: string;
  






  readonly kind:
    | "boolean"
    | "number"
    | "string"
    | "route-provider"
    | "route-model"
    | "routes-level"
    | "route-list";
  
  readonly labelKey: string;
  
  readonly hintKey: string;
  



  readonly pairField?: string;
  readonly providerField?: string;
  
  format(value: unknown): string;
  
  parse(text: string): SettingsCardWrite | undefined;
}


function formatBoolean(value: unknown): string {
  return typeof value === "boolean" ? (value ? "true" : "false") : "";
}






function parseBoolean(field: string, text: string): SettingsCardWrite | undefined {
  const trimmed = text.trim();
  if (trimmed === "") return { kind: "clear", field };
  if (trimmed === "true") return { kind: "set", field, value: true };
  if (trimmed === "false") return { kind: "set", field, value: false };
  return undefined;
}


function formatNumber(value: unknown): string {
  return typeof value === "number" && Number.isFinite(value) ? String(value) : "";
}





function parseNumber(field: string, text: string): SettingsCardWrite | undefined {
  const trimmed = text.trim();
  if (trimmed === "") return { kind: "clear", field };
  const value = Number(trimmed);
  if (!Number.isFinite(value)) return undefined;
  return { kind: "set", field, value };
}


function formatString(value: unknown): string {
  return typeof value === "string" ? value : "";
}






function parseString(field: string, text: string): SettingsCardWrite | undefined {
  const trimmed = text.trim();
  if (trimmed === "") return { kind: "clear", field };
  return { kind: "set", field, value: trimmed };
}


function booleanFieldSpec(
  field: string,
  labelKey: string,
  hintKey: string,
): SettingsCardFieldSpec {
  return {
    field,
    kind: "boolean",
    labelKey,
    hintKey,
    format: formatBoolean,
    parse: (text) => parseBoolean(field, text),
  };
}


function numberFieldSpec(
  field: string,
  labelKey: string,
  hintKey: string,
): SettingsCardFieldSpec {
  return {
    field,
    kind: "number",
    labelKey,
    hintKey,
    format: formatNumber,
    parse: (text) => parseNumber(field, text),
  };
}


function stringFieldSpec(
  field: string,
  labelKey: string,
  hintKey: string,
): SettingsCardFieldSpec {
  return {
    field,
    kind: "string",
    labelKey,
    hintKey,
    format: formatString,
    parse: (text) => parseString(field, text),
  };
}






function routeHalfSpec(
  field: string,
  half: "provider" | "model",
  labelKey: string,
  hintKey: string,
  pairField?: string,
): SettingsCardFieldSpec {
  return {
    field,
    kind: half === "provider" ? "route-provider" : "route-model",
    labelKey,
    hintKey,
    ...(pairField === undefined ? {} : { pairField }),
    format: formatString,
    parse: (text) => parseString(field, text),
  };
}






function routeLevelSpec(
  field: string,
  providerField: string,
  modelField: string,
  labelKey: string,
  hintKey: string,
): SettingsCardFieldSpec {
  return {
    field,
    kind: "routes-level",
    labelKey,
    hintKey,
    pairField: modelField,
    providerField,
    format: formatString,
    parse: (text) => parseString(field, text),
  };
}

export interface SettingsCardRoute {
  readonly provider: string;
  readonly model: string;
  readonly reasoningEffort?: string;
}

export interface SettingsCardReasoningLevel {
  readonly id: string;
  readonly name?: string;
  readonly description?: string;
}

function routeOptionKey(route: SettingsCardRoute): string {
  return route.provider + "\u0000" + route.model;
}

function formatRouteWithLevel(route: SettingsCardRoute): string {
  const base = formatRoute(route);
  return route.reasoningEffort === undefined
    ? base
    : `${base}@${route.reasoningEffort}`;
}

function parseRouteEntry(token: string): SettingsCardRoute | undefined {
  const at = token.lastIndexOf("@");
  const routeToken = at < 0 ? token : token.slice(0, at);
  const level = at < 0 ? "" : token.slice(at + 1).trim();
  const parsed = parseRouteToken(routeToken);
  if (parsed instanceof Error) return undefined;
  if (at >= 0 && level === "") return undefined;
  return {
    provider: parsed.provider,
    model: parsed.model,
    ...(level === "" ? {} : { reasoningEffort: level }),
  };
}

function parseRouteEntries(text: string): SettingsCardRoute[] | undefined {
  const trimmed = text.trim();
  if (trimmed === "") return [];
  const routes: SettingsCardRoute[] = [];
  for (const token of trimmed.split(/[\s,]+/).filter((piece) => piece !== "")) {
    const parsed = parseRouteEntry(token);
    if (parsed === undefined) return undefined;
    if (routes.some((route) => routeOptionKey(route) === routeOptionKey(parsed))) {
      continue;
    }
    routes.push(parsed);
  }
  return routes;
}

function formatRouteListDraft(value: unknown): string {
  const routes = normalizeAllowedRoutes(value);
  return routes.length === 0 ? "" : routes.map(formatRouteWithLevel).join(", ");
}

export function draftRouteValues(text: string): readonly SettingsCardRoute[] {
  return parseRouteEntries(text) ?? [];
}

export function formatRouteDraftList(
  routes: readonly SettingsCardRoute[],
): string {
  return routes.map(formatRouteWithLevel).join(", ");
}

export function setRouteReasoningDraft(
  text: string,
  key: string,
  level: string,
): string {
  const trimmed = level.trim();
  const current = parseRouteEntries(text) ?? [];
  let matched = false;
  const routes = current.map((route) => {
    if (routeOptionKey(route) !== key) return route;
    matched = true;
    return trimmed === ""
      ? { provider: route.provider, model: route.model }
      : {
          provider: route.provider,
          model: route.model,
          reasoningEffort: trimmed,
        };
  });
  if (!matched) {
    if (trimmed === "") return text;
    const [provider = "", model = ""] = key.split("\u0000");
    routes.push({ provider, model, reasoningEffort: trimmed });
  }
  return routes.length === 0 ? "" : routes.map(formatRouteWithLevel).join(", ");
}







function parseRouteListDraft(field: string, text: string): SettingsCardWrite | undefined {
  const routes = parseRouteEntries(text);
  if (routes === undefined) return undefined;
  if (text.trim() === "") return { kind: "clear", field };
  if (routes.length === 0) return undefined;
  return { kind: "set", field, value: routes };
}


function routeListFieldSpec(field: string, labelKey: string, hintKey: string): SettingsCardFieldSpec {
  return {
    field,
    kind: "route-list",
    labelKey,
    hintKey,
    format: formatRouteListDraft,
    parse: (text) => parseRouteListDraft(field, text),
  };
}


















export const SETTINGS_CARD_FIELDS: readonly SettingsCardFieldSpec[] = [
  booleanFieldSpec(
    "enabled",
    "settings.card.field.enabled.label",
    "settings.card.field.enabled.hint",
  ),
  numberFieldSpec(
    "wakeCoalesceWindowMs",
    "settings.card.field.wakeCoalesceWindowMs.label",
    "settings.card.field.wakeCoalesceWindowMs.hint",
  ),
  booleanFieldSpec(
    "inboxEnabled",
    "settings.card.field.inboxEnabled.label",
    "settings.card.field.inboxEnabled.hint",
  ),
  stringFieldSpec(
    "inboxDir",
    "settings.card.field.inboxDir.label",
    "settings.card.field.inboxDir.hint",
  ),
  numberFieldSpec(
    "inboxRescanIntervalMs",
    "settings.card.field.inboxRescanIntervalMs.label",
    "settings.card.field.inboxRescanIntervalMs.hint",
  ),
  booleanFieldSpec(
    "microcompactEnabled",
    "settings.card.field.microcompactEnabled.label",
    "settings.card.field.microcompactEnabled.hint",
  ),
  
  
  
  routeHalfSpec(
    "workerDefaultProvider",
    "provider",
    "settings.card.field.workerDefaultProvider.label",
    "settings.card.field.workerDefaultProvider.hint",
  ),
  routeHalfSpec(
    "workerDefaultModel",
    "model",
    "settings.card.field.workerDefaultModel.label",
    "settings.card.field.workerDefaultModel.hint",
    "workerDefaultProvider",
  ),
  routeLevelSpec(
    "workerDefaultReasoningEffort",
    "workerDefaultProvider",
    "workerDefaultModel",
    "settings.card.field.workerDefaultReasoningEffort.label",
    "settings.card.field.workerDefaultReasoningEffort.hint",
  ),
  routeHalfSpec(
    "leaderDefaultProvider",
    "provider",
    "settings.card.field.leaderDefaultProvider.label",
    "settings.card.field.leaderDefaultProvider.hint",
  ),
  routeHalfSpec(
    "leaderDefaultModel",
    "model",
    "settings.card.field.leaderDefaultModel.label",
    "settings.card.field.leaderDefaultModel.hint",
    "leaderDefaultProvider",
  ),
  routeLevelSpec(
    "leaderDefaultReasoningEffort",
    "leaderDefaultProvider",
    "leaderDefaultModel",
    "settings.card.field.leaderDefaultReasoningEffort.label",
    "settings.card.field.leaderDefaultReasoningEffort.hint",
  ),
  routeListFieldSpec(
    "allowedRoutes",
    "settings.card.field.allowedRoutes.label",
    "settings.card.field.allowedRoutes.hint",
  ),
];







export interface SettingsCardSnapshotInput {
  
  readonly status: "loading" | "ready" | "unavailable";
  
  readonly value?: unknown;
  
  readonly base?: unknown;
  
  readonly user?: unknown;
  
  readonly writable?: boolean;
}


export interface SettingsCardFieldBox {
  readonly field: string;
  readonly kind: SettingsCardFieldSpec["kind"];
  readonly labelKey: string;
  readonly hintKey: string;
  
  readonly pairField?: string;
  readonly providerField?: string;
  
  readonly text: string;
  




  readonly checked: boolean | null;
  
  readonly overridden: boolean;
  
  readonly invalid: boolean;
}


export interface SettingsCardView {
  
  readonly available: boolean;
  
  readonly writable: boolean;
  
  readonly valid: boolean;
  readonly fields: readonly SettingsCardFieldBox[];
}


const UNAVAILABLE_VIEW: SettingsCardView = {
  available: false,
  writable: false,
  valid: true,
  fields: [],
};


function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return null;
  }
  return value as Record<string, unknown>;
}


function carries(resource: unknown, field: string): boolean {
  const record = asRecord(resource);
  return record !== null && Object.prototype.hasOwnProperty.call(record, field);
}










export function describeSettingsCard(
  snapshot: SettingsCardSnapshotInput,
  staged: ReadonlyMap<string, string>,
): SettingsCardView {
  if (snapshot.status === "unavailable") return UNAVAILABLE_VIEW;
  const section = asRecord(snapshot.value);
  if (section === null) return UNAVAILABLE_VIEW;

  const fields: SettingsCardFieldBox[] = [];
  let valid = true;
  for (const spec of SETTINGS_CARD_FIELDS) {
    const draft = staged.get(spec.field);
    const effective = section[spec.field];
    const text = draft !== undefined ? draft : spec.format(effective);
    const write = spec.parse(text);
    if (write === undefined) valid = false;

    
    
    
    let preview: unknown;
    if (draft === undefined) {
      preview = effective;
    } else if (write === undefined) {
      preview = undefined;
    } else {
      preview =
        write.kind === "set" ? write.value : asRecord(snapshot.base)?.[spec.field];
    }

    fields.push({
      field: spec.field,
      kind: spec.kind,
      labelKey: spec.labelKey,
      hintKey: spec.hintKey,
      ...(spec.pairField === undefined ? {} : { pairField: spec.pairField }),
      ...(spec.providerField === undefined
        ? {}
        : { providerField: spec.providerField }),
      text,
      checked: typeof preview === "boolean" ? preview : null,
      overridden: carries(snapshot.user, spec.field),
      invalid: write === undefined,
    });
  }

  return {
    available: true,
    writable: snapshot.writable === true,
    valid,
    fields,
  };
}


export type SettingsCardPlan =
  | { readonly kind: "invalid"; readonly field: string }
  | { readonly kind: "writes"; readonly writes: readonly SettingsCardWrite[] };






export function planSettingsCardWrites(
  staged: ReadonlyMap<string, string>,
): SettingsCardPlan {
  const writes: SettingsCardWrite[] = [];
  for (const spec of SETTINGS_CARD_FIELDS) {
    const draft = staged.get(spec.field);
    if (draft === undefined) continue;
    const write = spec.parse(draft);
    if (write === undefined) return { kind: "invalid", field: spec.field };
    writes.push(write);
  }
  return { kind: "writes", writes };
}


export interface SettingsCardBox {
  readonly view: SettingsCardView;
  
  readonly dirty: boolean;
  
  readonly saving: boolean;
  
  readonly failed: boolean;
  readonly version: number;
}







export interface SettingsCardStore {
  
  getBox(): SettingsCardBox;
  
  subscribe(listener: () => void): () => void;
  









  attach(form: ConfigPageFormLike | undefined): void;
  
  attachUnavailable(): void;
  
  detach(): void;
  
  edit(field: string, text: string): void;
  
  reset(field: string): void;
  
  discard(): void;
  





  save(): Promise<void>;
}

const IDLE_VIEW: SettingsCardView = UNAVAILABLE_VIEW;










interface PendingVerification {
  readonly writes: readonly SettingsCardWrite[];
  readonly stale: ConfigFormSnapshotLike;
  readonly drafts: ReadonlyMap<string, string>;
}


const UNAVAILABLE_SNAPSHOT: ConfigFormSnapshotLike = { status: "unavailable" };


function asSnapshot(value: unknown): ConfigFormSnapshotLike | undefined {
  return typeof value === "object" && value !== null
    ? (value as ConfigFormSnapshotLike)
    : undefined;
}






function readFormState(candidate: ConfigPageFormLike): {
  readonly snapshot: ConfigFormSnapshotLike;
  readonly live: boolean;
} {
  const reader = (candidate as { getSnapshot?: unknown }).getSnapshot;
  if (typeof reader === "function") {
    try {
      const snapshot = asSnapshot(
        (reader as () => unknown).call(candidate),
      );
      if (snapshot !== undefined) {
        return { snapshot, live: true };
      }
    } catch {
      
    }
  }
  let state: unknown;
  try {
    state = candidate.state;
  } catch {
    
    state = undefined;
  }
  return { snapshot: asSnapshot(state) ?? UNAVAILABLE_SNAPSHOT, live: false };
}








function isFreshReadBack(
  readBack: { readonly snapshot: ConfigFormSnapshotLike; readonly live: boolean },
  before: ConfigFormSnapshotLike,
): boolean {
  const identityFresh = readBack.live || readBack.snapshot !== before;
  const beforeRevision = before.revision;
  const nextRevision = readBack.snapshot.revision;
  const revisionFresh =
    beforeRevision !== undefined &&
    nextRevision !== undefined &&
    nextRevision !== beforeRevision;
  return identityFresh && revisionFresh;
}







function sameWrittenValue(landed: unknown, written: unknown): boolean {
  if (landed === written) return true;
  if (Array.isArray(landed) && Array.isArray(written)) {
    const allRoutes = [...landed, ...written].every((entry) => usableModelRoute(entry) !== undefined);
    if (!allRoutes) return JSON.stringify(landed) === JSON.stringify(written);
    const keys = (value: unknown): string =>
      normalizeAllowedRoutes(value)
        .map((route) => formatRoute(route) + "@" + (route.reasoningEffort ?? ""))
        .sort()
        .join("\n");
    return keys(landed) === keys(written);
  }
  return false;
}


function writeSetMissing(
  landed: ConfigFormSnapshotLike | undefined,
  writes: readonly SettingsCardWrite[],
): boolean {
  const section = asRecord(landed?.value);
  return writes.some((write) => {
    if (write.kind === "set") {
      return section === null ? false : !sameWrittenValue(section[write.field], write.value);
    }
    return carries(landed?.user, write.field);
  });
}


export function createSettingsCardStore(): SettingsCardStore {
  let form: ConfigPageFormLike | null = null;
  const staged = new Map<string, string>();
  let view: SettingsCardView = IDLE_VIEW;
  let saving = false;
  let failed = false;
  let pending: PendingVerification | null = null;
  









  let bindEpoch = 0;
  
  let savingOwner: number | null = null;
  let version = 0;
  let box: SettingsCardBox = {
    view,
    dirty: staged.size > 0,
    saving,
    failed,
    version,
  };
  const listeners = new Set<() => void>();

  function publish(): void {
    version += 1;
    box = { view, dirty: staged.size > 0, saving, failed, version };
    
    
    for (const listener of [...listeners]) {
      try {
        listener();
      } catch {
        
      }
    }
  }

  





  function reconcilePending(): void {
    if (pending === null || form === null) return;
    const readBack = readFormState(form);
    if (!isFreshReadBack(readBack, pending.stale)) return;
    const held = pending;
    pending = null;
    if (writeSetMissing(readBack.snapshot, held.writes)) {
      failed = true;
      for (const [field, draft] of held.drafts) staged.set(field, draft);
    }
  }

  function read(): void {
    if (form === null) return;
    reconcilePending();
    const next = describeSettingsCard(readFormState(form).snapshot, staged);
    
    
    view =
      next.available && typeof form.mutate !== "function"
        ? { ...next, writable: false }
        : next;
    publish();
  }

  




  function unbind(): void {
    bindEpoch += 1;
    form = null;
    pending = null;
    staged.clear();
    saving = false;
    savingOwner = null;
    failed = false;
    view = UNAVAILABLE_VIEW;
    publish();
  }

  return {
    getBox() {
      return box;
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    attach(next: ConfigPageFormLike | undefined) {
      if (next === undefined) {
        unbind();
        return;
      }
      
      
      
      
      
      form = next;
      read();
    },
    attachUnavailable() {
      unbind();
    },
    detach() {
      unbind();
    },
    edit(field: string, text: string) {
      pending = null; 
      staged.set(field, text);
      failed = false;
      read();
    },
    reset(field: string) {
      pending = null;
      staged.set(field, "");
      failed = false;
      read();
    },
    discard() {
      pending = null;
      staged.clear();
      failed = false;
      read();
    },
    save(): Promise<void> {
      const bound = form;
      if (saving || bound === null || !view.writable) return Promise.resolve();
      const plan = planSettingsCardWrites(staged);
      
      
      if (plan.kind === "invalid") return Promise.resolve();
      if (plan.writes.length === 0) return Promise.resolve();
      const writes = plan.writes;
      const before = readFormState(bound).snapshot;
      const revision = before.revision;
      const drafts = new Map(staged);
      const ops: SettingsPathOpLike[] = writes.map((write) =>
        write.kind === "set"
          ? { op: "set", path: [write.field], value: write.value }
          : { op: "unset", path: [write.field] },
      );
      const token = bindEpoch;

      saving = true;
      savingOwner = token;
      failed = false;
      pending = null;
      publish();
      return (async () => {
        try {
          
          
          const accepted = await bound.mutate(ops, revision);
          
          
          
          
          if (token !== bindEpoch) return;
          if (!accepted) {
            failed = true;
            return;
          }
          
          
          
          
          
          
          
          failed = false;
          
          
          const readBack = readFormState(form ?? bound);
          const fresh = isFreshReadBack(readBack, before);
          if (!fresh) {
            staged.clear();
            pending = { writes, stale: before, drafts };
            return;
          }
          
          
          if (writeSetMissing(readBack.snapshot, writes)) {
            failed = true;
            return;
          }
          staged.clear();
        } catch {
          if (token === bindEpoch) failed = true;
        } finally {
          if (token === bindEpoch) {
            saving = false;
            savingOwner = null;
            read();
          } else if (savingOwner === token) {
            
            
            saving = false;
            savingOwner = null;
            publish();
          }
        }
      })();
    },
  };
}
