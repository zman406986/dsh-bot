
































import type {
  DispatcherShellStore,
  ShellSessionInput,
} from "./shell-store.js";


export interface ShellFeedRowLike {
  readonly id: string;
  readonly displayTitle?: string;
  readonly title?: string;
  
  readonly origin?: string;
}


export interface ShellFeedSnapshotLike {
  readonly ids?: readonly string[];
  readonly byId?: Readonly<Record<string, ShellFeedRowLike>>;
}


export interface ShellSessionsFeedLike {
  readonly list: {
    getSnapshot(): ShellFeedSnapshotLike;
    
    subscribe?(listener: () => void): () => void;
  };
}


export function sessionsFeedInputs(
  feed: ShellFeedSnapshotLike,
): ShellSessionInput[] {
  const ids = feed.ids;
  if (!Array.isArray(ids)) return [];
  const inputs: ShellSessionInput[] = [];
  for (const id of ids) {
    if (typeof id !== "string" || id.length === 0) continue;
    const row = feed.byId?.[id];
    if (row === undefined || row === null) continue;
    if (row.origin === "subagent") continue;
    const title =
      row.displayTitle ??
      row.title ??
      id;
    inputs.push({ sessionId: id, title });
  }
  return inputs;
}


export interface ShellFeedBindingHooks {
  







  readonly onOpen?: (sessionId: string) => void;
}


export interface ShellFeedBinding {
  




  open(sessionId: string): void;
  
  dispose(): void;
}






export function bindShellSessionsFeed(
  store: DispatcherShellStore,
  sessions: ShellSessionsFeedLike,
  hooks: ShellFeedBindingHooks = {},
): ShellFeedBinding {
  const sync = (): void => {
    let snapshot: ShellFeedSnapshotLike;
    try {
      snapshot = sessions.list.getSnapshot();
    } catch {
      return; 
    }
    const ids = snapshot.ids;
    if (!Array.isArray(ids)) return; 
    store.upsertSessions(sessionsFeedInputs(snapshot));
    const live = new Set(ids);
    const gone = store.getBox().state.order.filter((id) => !live.has(id));
    if (gone.length > 0) store.removeSessions(gone);
  };

  sync();
  
  
  let disposeFeed: () => void = () => {};
  if (typeof sessions.list.subscribe === "function") {
    const unsubscribe = sessions.list.subscribe(() => sync());
    if (typeof unsubscribe === "function") disposeFeed = unsubscribe;
  }

  return {
    open(sessionId) {
      if (!store.getBox().state.rows.has(sessionId)) return;
      store.select(sessionId);
      hooks.onOpen?.(sessionId);
    },
    dispose() {
      disposeFeed();
    },
  };
}
