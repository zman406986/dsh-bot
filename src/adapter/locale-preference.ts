
















import { resolvePolicyLanguage, type PolicyLanguage } from "../core/policy/prompts.js";


export const LOCALE_SETTINGS_NAMESPACE = "locale";


export const LOCALE_PREFERENCE_FIELD = "preference";


interface SettingsDescribeLike {
  describe?: () => readonly {
    ns?: unknown;
    value?: unknown;
  }[];
}






export function readLocalePreference(
  get: ((name: string) => unknown) | undefined,
): unknown {
  if (typeof get !== "function") return undefined;
  let service: unknown;
  try {
    service = get("settings");
  } catch {
    return undefined;
  }
  if (service === null || typeof service !== "object") return undefined;
  const describe = (service as SettingsDescribeLike).describe;
  if (typeof describe !== "function") return undefined;
  let rows: readonly { ns?: unknown; value?: unknown }[];
  try {
    const result = describe.call(service);
    if (!Array.isArray(result)) return undefined;
    rows = result;
  } catch {
    return undefined;
  }
  for (const row of rows) {
    if (row === null || typeof row !== "object") continue;
    if (row.ns !== LOCALE_SETTINGS_NAMESPACE) continue;
    const value = row.value;
    if (value === null || typeof value !== "object") return undefined;
    return (value as Record<string, unknown>)[LOCALE_PREFERENCE_FIELD];
  }
  return undefined;
}






export function resolveHostPolicyLanguage(
  get: ((name: string) => unknown) | undefined,
): PolicyLanguage {
  return resolvePolicyLanguage(readLocalePreference(get));
}
