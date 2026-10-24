


































import { CLIENT_MODULE_ID } from "./wrapper.js";
import type {
  ConfigFormSnapshotLike,
  ConfigPageFormLike,
  SettingsPathOpLike,
} from "./context.js";
import { LOCALE_NAMESPACE } from "./overlay.js";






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


export type SettingsCardWrite =
  | { readonly kind: "set"; readonly field: string; readonly value: unknown }
  | { readonly kind: "clear"; readonly field: string };







export interface SettingsCardFieldSpec {
  
  readonly field: string;
  
  readonly kind: "boolean" | "number" | "string";
  
  readonly labelKey: string;
  
  readonly hintKey: string;
  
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














export const SETTINGS_CARD_FIELDS: readonly SettingsCardFieldSpec[] = [
  booleanFieldSpec(
    "enabled",
    "settings.card.field.enabled.label",
    "settings.card.field.enabled.hint",
  ),
  numberFieldSpec(
    "accessRequestTimeoutMs",
    "settings.card.field.accessRequestTimeoutMs.label",
    "settings.card.field.accessRequestTimeoutMs.hint",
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
  booleanFieldSpec(
    "racoonsRecordOnly",
    "settings.card.field.racoonsRecordOnly.label",
    "settings.card.field.racoonsRecordOnly.hint",
  ),
  stringFieldSpec(
    "racoonsStorageRoot",
    "settings.card.field.racoonsStorageRoot.label",
    "settings.card.field.racoonsStorageRoot.hint",
  ),
  numberFieldSpec(
    "racoonsContextWindowTokens",
    "settings.card.field.racoonsContextWindowTokens.label",
    "settings.card.field.racoonsContextWindowTokens.hint",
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
  readonly kind: "boolean" | "number" | "string";
  readonly labelKey: string;
  readonly hintKey: string;
  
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


export function createSettingsCardStore(): SettingsCardStore {
  let form: ConfigPageFormLike | null = null;
  const staged = new Map<string, string>();
  let view: SettingsCardView = IDLE_VIEW;
  let saving = false;
  let failed = false;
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
      listener();
    }
  }

  function read(): void {
    if (form === null) return;
    const next = describeSettingsCard(form.state, staged);
    
    
    view =
      next.available && typeof form.mutate !== "function"
        ? { ...next, writable: false }
        : next;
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
      form = next ?? null;
      if (form === null) {
        view = UNAVAILABLE_VIEW;
        publish();
        return;
      }
      read();
    },
    attachUnavailable() {
      form = null;
      view = UNAVAILABLE_VIEW;
      publish();
    },
    detach() {
      form = null;
      staged.clear();
      saving = false;
      failed = false;
      view = UNAVAILABLE_VIEW;
      publish();
    },
    edit(field: string, text: string) {
      staged.set(field, text);
      failed = false;
      read();
    },
    reset(field: string) {
      staged.set(field, "");
      failed = false;
      read();
    },
    discard() {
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
      const revision = bound.state.revision;
      const ops: SettingsPathOpLike[] = writes.map((write) =>
        write.kind === "set"
          ? { op: "set", path: [write.field], value: write.value }
          : { op: "unset", path: [write.field] },
      );

      saving = true;
      failed = false;
      publish();
      return (async () => {
        try {
          
          
          const accepted = await bound.mutate(ops, revision);
          if (!accepted) {
            failed = true;
            return;
          }
          
          
          
          
          const landed = form === null ? null : form.state;
          const section = asRecord(landed?.value);
          const mismatch = writes.some((write) => {
            if (write.kind === "set") {
              return section === null
                ? false
                : section[write.field] !== write.value;
            }
            return carries(landed?.user, write.field);
          });
          if (mismatch) {
            failed = true;
          } else {
            staged.clear();
          }
        } catch {
          failed = true;
        } finally {
          saving = false;
          read();
        }
      })();
    },
  };
}
