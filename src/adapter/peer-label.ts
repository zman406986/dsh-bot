








































import type { HostSessionProjectionsLike } from "./session-kind-projection.js";


export const SUBAGENT_PROJECTION_KEY = "subagent";


function oneLine(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value.replace(/\s+/g, " ").trim();
  return text.length === 0 ? null : text;
}







function labelOfIdentity(value: unknown): string | null {
  if (typeof value !== "object" || value === null) return null;
  const identity = value as Record<string, unknown>;
  const mode = identity["mode"];
  if (mode !== "one-shot" && mode !== "continuable") return null;
  return oneLine(identity["label"]);
}






function labelOfProjectionValue(value: unknown): string | null {
  if (typeof value !== "object" || value === null) return null;
  const record = value as Record<string, unknown>;
  const nested = record["identity"];
  if (typeof nested === "object" && nested !== null) {
    return labelOfIdentity(nested);
  }
  return labelOfIdentity(record);
}






function snapshotValueOf(
  registry: HostSessionProjectionsLike,
  session: unknown,
): { readonly mounted: boolean; readonly value: unknown } | undefined {
  let read: unknown;
  try {
    read = registry.snapshot;
  } catch {
    return undefined;
  }
  if (typeof read !== "function") return undefined;
  let snapshot: unknown;
  try {
    snapshot = (read as (session: unknown, keys?: readonly string[]) => unknown)
      .call(registry, session, [SUBAGENT_PROJECTION_KEY]);
  } catch {
    
    
    return { mounted: false, value: undefined };
  }
  if (typeof snapshot !== "object" || snapshot === null) {
    return { mounted: false, value: undefined };
  }
  const values = (snapshot as { values?: unknown }).values;
  if (typeof values !== "object" || values === null) {
    return { mounted: false, value: undefined };
  }
  const record = values as Record<string, unknown>;
  if (!Object.prototype.hasOwnProperty.call(record, SUBAGENT_PROJECTION_KEY)) {
    return { mounted: false, value: undefined };
  }
  return { mounted: true, value: record[SUBAGENT_PROJECTION_KEY] };
}






function registryStateOf(
  registry: HostSessionProjectionsLike,
  session: unknown,
  key: string,
): unknown {
  let read: unknown;
  try {
    read = registry.stateOf;
  } catch {
    return undefined;
  }
  if (typeof read !== "function") return undefined;
  try {
    return (read as (session: unknown, key: string) => unknown).call(
      registry,
      session,
      key,
    );
  } catch {
    return undefined;
  }
}







export function subagentLabelOf(
  registry: HostSessionProjectionsLike | undefined,
  session: unknown,
): string | null {
  if (
    registry === undefined ||
    (typeof registry !== "object" && typeof registry !== "function")
  ) {
    return null;
  }
  const snapshot = snapshotValueOf(registry, session);
  if (snapshot !== undefined) {
    return snapshot.mounted ? labelOfProjectionValue(snapshot.value) : null;
  }
  return labelOfProjectionValue(
    registryStateOf(registry, session, SUBAGENT_PROJECTION_KEY),
  );
}
