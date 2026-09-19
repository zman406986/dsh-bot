





























import type { ClientSessionsLike } from "./context.js";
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


export interface ClientSessionBindingLike {
  
  readonly eventSource?: ConversationSourceLike;
}


export interface ConversationFeedBinding {
  
  dispose(): void;
}







export function bindConversationFeed(
  conversation: ConversationStore,
  sessions: ClientSessionsLike,
  shell: ShellSelectionSource,
): ConversationFeedBinding {
  let current: string | null = null;
  let unsubscribeWindow: (() => void) | undefined;

  const detach = (): void => {
    if (unsubscribeWindow !== undefined) {
      unsubscribeWindow();
      unsubscribeWindow = undefined;
    }
  };

  const follow = (): void => {
    const selection = shell.getBox().state.selection;
    const selected =
      selection.kind === "session" ? selection.sessionId : null;
    if (selected === current) return;
    detach();
    current = selected;
    if (selected === null) return;
    const source = sessions.binding?.(selected)?.eventSource;
    if (source === undefined || typeof source.getSnapshot !== "function") {
      conversation.markUnavailable(selected);
      return;
    }
    const sync = () => conversation.applyWindow(selected, source.getSnapshot());
    sync();
    unsubscribeWindow =
      typeof source.subscribe === "function"
        ? source.subscribe(sync)
        : undefined; 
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
