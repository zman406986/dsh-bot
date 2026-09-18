



















import type { LocaleDictionary, SlotRegistrationOptions } from "./overlay.js";
import type { ToolviewRegistrationOptions } from "./toolviews.js";



export type SlotEntryOptions = SlotRegistrationOptions | ToolviewRegistrationOptions;


export interface SlotsServiceLike {
  




  inject(parent: string, callback: () => unknown): unknown;
  
  register(options: SlotEntryOptions, component: unknown): unknown;
}


export interface LocaleServiceLike {
  
  register(namespace: string, dictionary: LocaleDictionary): unknown;
  
  bind(namespace: string): (key: string) => string;
}






















export interface ClientSettingsScopeSnapshotLike {
  





  readonly status: "loading" | "ready" | "unavailable";
  
  readonly value?: unknown;
}


export interface ClientSettingsScopeLike {
  
  getSnapshot(): ClientSettingsScopeSnapshotLike;
  
  subscribe(listener: () => void): () => void;
}


export interface ClientSettingsScopeBinderLike {
  
  bind(spec: { readonly namespace: string }): ClientSettingsScopeLike;
}


export interface ClientInjectedServices {
  settingsScope?: ClientSettingsScopeBinderLike;
}






export type ClientInjectFn = (
  services: readonly string[],
  callback: (child: ClientInjectedServices) => void,
) => unknown;


export interface ClientEffectContext {
  effect(execute: () => unknown, label?: string): unknown;
}









export interface ScopedAgentContextLike {
  conversation?: {
    
    send(text: string): Promise<void>;
  };
}







export interface ClientSessionsLike {
  list: { getSnapshot(): { current?: string } };
  scope(id: string): ScopedAgentContextLike | undefined;
}







export interface ClientConversationLike {
  input: {
    for(actx: unknown): { setDraft(text: string): void };
  };
}






export interface ClientRemoteLike {
  commands: {
    execute(
      sessionId: string,
      line: string,
      attachments: readonly unknown[],
    ): Promise<unknown>;
  };
}










export interface ClientContext extends ClientEffectContext {
  slots: SlotsServiceLike;
  locale: LocaleServiceLike;
  inject?: ClientInjectFn;
  remote?: ClientRemoteLike;
  sessions?: ClientSessionsLike;
  conversation?: ClientConversationLike;
}
