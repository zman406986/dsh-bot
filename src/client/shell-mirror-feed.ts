




































import { sessionOfRosterKey } from "../adapter/roster-channel.js";
import type { DispatcherShellStore } from "./shell-store.js";












export function sessionMirrorsFromChannelValue(
  value: unknown,
): readonly { readonly sessionId: string; readonly value: unknown }[] | null {
  if (typeof value !== "object" || value === null) return null;
  const mirrors: { sessionId: string; value: unknown }[] = [];
  for (const [key, entry] of Object.entries(value)) {
    const sessionId = sessionOfRosterKey(key);
    if (sessionId === null || sessionId.length === 0) continue;
    mirrors.push({ sessionId, value: entry });
  }
  return mirrors;
}








export interface ShellMirrorFeed {
  





  attach(store: DispatcherShellStore): () => void;
  
  applyChannelValue(value: unknown): void;
}

export function createShellMirrorFeed(): ShellMirrorFeed {
  const stores = new Set<DispatcherShellStore>();
  







  let lastMirrors: readonly {
    readonly sessionId: string;
    readonly value: unknown;
  }[] = [];
  let hasTruth = false;
  





  let publication = 0;

  return {
    attach(store) {
      stores.add(store);
      if (hasTruth) {
        for (const mirror of lastMirrors) {
          store.applySessionMirror(mirror.sessionId, mirror.value);
        }
      }
      return () => {
        stores.delete(store);
      };
    },
    applyChannelValue(value) {
      const mirrors = sessionMirrorsFromChannelValue(value);
      if (mirrors === null) return;
      hasTruth = true;
      lastMirrors = mirrors;
      const accepted = ++publication;
      for (const store of [...stores]) {
        for (const mirror of mirrors) {
          if (accepted !== publication) return;
          store.applySessionMirror(mirror.sessionId, mirror.value);
        }
      }
    },
  };
}
