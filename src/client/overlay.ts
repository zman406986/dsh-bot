




















export const SHELL_OVERLAY_SLOT = "shell.overlay";


export const HELLO_ENTRY_ID = "multitask-dispatcher-hello";





export const HELLO_OVERLAY_ORDER = 100;


export const LOCALE_NAMESPACE = "multitask-dispatcher";


export interface SlotRegistrationOptions {
  
  readonly name: string;
  
  readonly id: string;
  
  readonly order: number;
  
  readonly locale: string;
}


export function helloOverlayRegistration(): SlotRegistrationOptions {
  return {
    name: SHELL_OVERLAY_SLOT,
    id: HELLO_ENTRY_ID,
    order: HELLO_OVERLAY_ORDER,
    locale: LOCALE_NAMESPACE,
  };
}


export type LocaleFace = Readonly<Record<string, string>>;


export interface LocaleDictionary {
  readonly en: LocaleFace;
  readonly zh: LocaleFace;
}


export const localeDictionary: LocaleDictionary = {
  en: {
    "panel.title": "Dispatcher",
    "panel.placeholder": "Panel scaffold — no live worker status yet.",
  },
  zh: {
    "panel.title": "调度器",
    "panel.placeholder": "面板脚手架 — 暂无实时 worker 状态。",
  },
};






export function validateLocaleDictionary(dict: unknown): string[] {
  const problems: string[] = [];
  if (typeof dict !== "object" || dict === null) {
    return ["dictionary is not an object"];
  }
  const record = dict as Record<string, unknown>;
  for (const face of ["en", "zh"] as const) {
    const value = record[face];
    if (typeof value !== "object" || value === null) {
      problems.push(`face "${face}" is missing or not an object`);
    }
  }
  if (problems.length > 0) return problems;

  const en = record.en as Record<string, unknown>;
  const zh = record.zh as Record<string, unknown>;
  for (const [face, values] of [
    ["en", en],
    ["zh", zh],
  ] as const) {
    for (const [key, value] of Object.entries(values)) {
      if (typeof value !== "string") {
        problems.push(`face "${face}" key "${key}" is not a string`);
      }
    }
  }
  for (const key of Object.keys(en)) {
    if (!(key in zh)) problems.push(`key "${key}" is missing from the zh face`);
  }
  for (const key of Object.keys(zh)) {
    if (!(key in en)) problems.push(`key "${key}" is missing from the en face`);
  }
  return problems;
}
