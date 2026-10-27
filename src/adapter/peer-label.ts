

































import type { HostSessionProjectionsLike } from "./session-kind-projection.js";


export const SUBAGENT_PROJECTION_KEY = "subagent";


function oneLine(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value.replace(/\s+/g, " ").trim();
  return text.length === 0 ? null : text;
}






export function subagentLabelOf(
  registry: HostSessionProjectionsLike | undefined,
  session: unknown,
): string | null {
  if (registry === undefined || typeof registry.stateOf !== "function") {
    return null;
  }
  let state: unknown;
  try {
    state = registry.stateOf(session, SUBAGENT_PROJECTION_KEY);
  } catch {
    return null;
  }
  if (typeof state !== "object" || state === null) return null;
  const identity = (state as { identity?: unknown }).identity;
  if (typeof identity !== "object" || identity === null) return null;
  return oneLine((identity as { label?: unknown }).label);
}
