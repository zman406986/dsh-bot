

































import type {
  ClientSessionBindingLike,
  ClientSessionReferenceLike,
  ClientSessionsLike,
} from "./context.js";
import { scopedConversation } from "./actions.js";
import type { ShellSelection } from "./shell-store.js";
import {
  type ConversationSourceLike,
  type ConversationStore,
} from "./conversation-store.js";





export interface ShellSelectionSource {
  subscribe(listener: () => void): () => void;
  getBox(): { state: { readonly selection: ShellSelection } };
}


export interface ConversationFeedBinding {
  
  dispose(): void;
}






export const CONVERSATION_FEED_SOURCE = "multitask-dispatcher-shell";






















export function isEmptyInitialWindow(window: unknown): boolean {
  if (typeof window !== "object" || window === null) return false;
  const candidate = window as {
    readonly entries?: unknown;
    readonly revision?: unknown;
  };
  return (
    Array.isArray(candidate.entries) &&
    candidate.entries.length === 0 &&
    candidate.revision === 0
  );
}






function sourceOf(value: unknown): ConversationSourceLike | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  try {
    const source = (value as { readonly eventSource?: unknown }).eventSource;
    return typeof source === "object" && source !== null
      ? (source as ConversationSourceLike)
      : undefined;
  } catch {
    return undefined;
  }
}
















export function bindConversationFeed(
  conversation: ConversationStore,
  sessions: ClientSessionsLike,
  shell: ShellSelectionSource,
): ConversationFeedBinding {
  let current: string | null = null;
  let unsubscribeWindow: (() => void) | undefined;
  let held: ClientSessionReferenceLike | undefined;
  
  let generation = 0;
  
  let attachedSource: ConversationSourceLike | undefined;
  let syncAttached: (() => void) | undefined;

  
  const closeWindow = (): void => {
    const unsubscribe = unsubscribeWindow;
    unsubscribeWindow = undefined;
    attachedSource = undefined;
    syncAttached = undefined;
    if (typeof unsubscribe === "function") {
      try {
        unsubscribe();
      } catch {
        
      }
    }
  };

  const detach = (): void => {
    generation += 1;
    closeWindow();
    const reference = held;
    held = undefined;
    if (reference !== undefined && typeof reference.release === "function") {
      try {
        reference.release();
      } catch {
        
      }
    }
  };

  




  const attachSource = (
    sessionId: string,
    source: ConversationSourceLike,
    settled: () => boolean,
  ): void => {
    if (
      source === null ||
      typeof source !== "object" ||
      typeof source.getSnapshot !== "function"
    ) {
      conversation.markUnavailable(sessionId);
      return;
    }
    attachedSource = source;
    





    const token = generation;
    const sync = (): void => {
      let snapshot: ReturnType<ConversationSourceLike["getSnapshot"]>;
      try {
        snapshot = source.getSnapshot();
      } catch {
        
        
        conversation.markUnavailable(sessionId);
        return;
      }
      if (!settled() && isEmptyInitialWindow(snapshot)) {
        conversation.markWaiting(sessionId);
        return;
      }
      try {
        conversation.applyWindow(sessionId, snapshot);
      } catch {
        
        
        
      }
    };
    syncAttached = sync;
    sync();
    
    
    
    
    let unsubscribe: unknown;
    try {
      unsubscribe =
        typeof source.subscribe === "function" ? source.subscribe(sync) : undefined;
    } catch {
      unsubscribe = undefined;
    }
    const nextUnsubscribe =
      typeof unsubscribe === "function"
        ? (unsubscribe as () => void)
        : undefined;
    if (token !== generation || current !== sessionId) {
      
      
      
      if (nextUnsubscribe !== undefined) {
        try {
          nextUnsubscribe();
        } catch {
          
        }
      }
      return;
    }
    unsubscribeWindow = nextUnsubscribe;
  };

  const follow = (): void => {
    const selection = shell.getBox().state.selection;
    const selected =
      selection.kind === "session" ? selection.sessionId : null;
    if (selected === current) return;
    detach();
    current = selected;
    if (selected === null) return;
    const token = generation;

    
    
    let binding: ClientSessionBindingLike | undefined;
    if (typeof sessions.retain === "function") {
      try {
        const reference = sessions.retain(selected, {
          source: CONVERSATION_FEED_SOURCE,
        });
        if (reference !== null && typeof reference === "object") {
          held = reference;
          binding = reference.binding;
        }
      } catch {
        
      }
    }
    if (binding === undefined && typeof sessions.binding === "function") {
      try {
        binding = sessions.binding(selected);
      } catch {
        binding = undefined;
      }
    }

    
    
    
    
    
    let ready: unknown;
    try {
      ready = held?.ready;
    } catch {
      ready = undefined; 
    }
    const awaitable =
      ready !== undefined &&
      typeof (ready as PromiseLike<unknown>).then === "function";
    let readySettled = !awaitable;

    
    const heldSource = (): ConversationSourceLike | undefined => {
      try {
        return sourceOf(held?.binding);
      } catch {
        return undefined;
      }
    };

    if (awaitable) {
      void Promise.resolve(ready).then(
        (settledValue) => {
          if (token !== generation || current !== selected) return;
          readySettled = true;
          const late = sourceOf(settledValue) ?? heldSource();
          if (late !== undefined && late !== attachedSource) {
            
            
            closeWindow();
            attachSource(selected, late, () => readySettled);
            return;
          }
          if (syncAttached !== undefined) {
            
            
            syncAttached();
            return;
          }
          if (late !== undefined) {
            attachSource(selected, late, () => readySettled);
            return;
          }
          conversation.markUnavailable(selected);
        },
        () => {
          if (token !== generation || current !== selected) return;
          
          
          
          readySettled = false;
          closeWindow();
          conversation.markUnavailable(selected);
        },
      );
    }

    const source = sourceOf(binding);
    if (source !== undefined) {
      attachSource(selected, source, () => readySettled);
      return;
    }
    if (awaitable) return; 

    
    
    
    conversation.markUnavailable(selected);
  };

  const disposeShell = shell.subscribe(follow);
  follow();

  return {
    dispose() {
      detach();
      current = null;
      disposeShell();
    },
  };
}











export function requestOlder(
  sessions: ClientSessionsLike | undefined,
  sessionId: string,
): void {
  try {
    const face = scopedConversation(sessions?.scope(sessionId));
    if (face === undefined || typeof face.loadOlder !== "function") return;
    
    
    void face.loadOlder().catch(() => {});
  } catch {
    
  }
}
