





















import type { LocaleDictionary, SlotRegistrationOptions } from "./overlay.js";
import type { ToolviewRegistrationOptions } from "./toolviews.js";
import type { SettingsCardRegistrationOptions } from "./settings-card-store.js";
import type { ConversationSourceLike } from "./conversation-store.js";








export type SlotEntryOptions =
  | SlotRegistrationOptions
  | ToolviewRegistrationOptions
  | SettingsCardRegistrationOptions
  | SingleSlotRegistrationOptions;














export interface SingleSlotRegistrationOptions {
  
  readonly name: string;
  
  readonly locale: string;
  



  readonly priority: number;
}


export interface SlotsServiceLike {
  




  inject(parent: string, callback: () => unknown): unknown;
  
  register(options: SlotEntryOptions, component: unknown): unknown;
}


export interface LocaleServiceLike {
  
  register(namespace: string, dictionary: LocaleDictionary): unknown;
  
  bind(namespace: string): (key: string) => string;
}












export interface ConfigFormSnapshotLike {
  
  readonly status: "loading" | "ready" | "unavailable";
  
  readonly value?: unknown;
  
  readonly base?: unknown;
  
  readonly user?: unknown;
  
  readonly revision?: number;
  
  readonly writable?: boolean;
}






export type SettingsPathOpLike =
  | { readonly op: "set"; readonly path: readonly string[]; readonly value: unknown }
  | { readonly op: "unset"; readonly path: readonly string[] };










export interface ConfigPageFormLike {
  




  readonly state: ConfigFormSnapshotLike;
  





  getSnapshot?(): ConfigFormSnapshotLike;
  
  mutate(
    ops: readonly SettingsPathOpLike[],
    expectedRevision?: number,
  ): Promise<boolean>;
}







export interface PluginConfigViewPropsLike {
  readonly view: "summary" | "page";
  
  readonly form?: ConfigPageFormLike | undefined;
}








export interface ConfigFormLike {
  
  getSnapshot(): ConfigFormSnapshotLike;
  
  mutate(
    ops: readonly SettingsPathOpLike[],
    expectedRevision?: number,
  ): Promise<boolean>;
}


export interface ConfigFormsLike {
  
  get(entryId: string): ConfigFormLike;
}


export interface ClientEffectContext {
  effect(execute: () => unknown, label?: string): unknown;
}







export interface ScopedConversationLike {
  
  send(text: string): Promise<void>;
  






  loadOlder?(): Promise<void>;
}






























export interface ScopedAgentContextLike {
  





  get?(name: string): unknown;
  



  conversation?: ScopedConversationLike;
}







export interface ClientSessionSummaryLike {
  readonly id: string;
  readonly displayTitle?: string;
  readonly title?: string;
  readonly origin?: string;
  





  readonly projectionValues?: Readonly<Record<string, unknown>>;
}










export interface ClientSessionsFeedSnapshotLike {
  readonly ids?: readonly string[];
  readonly byId?: Readonly<Record<string, ClientSessionSummaryLike>>;
  




  readonly projectionsBySession?: Readonly<
    Record<string, { readonly state?: string } | undefined>
  >;
}








export interface ClientSessionBindingLike {
  readonly eventSource?: ConversationSourceLike;
}







export interface ClientSessionReferenceLike {
  readonly sessionId?: string;
  
  readonly binding?: ClientSessionBindingLike;
  
  readonly ready?: Promise<unknown>;
  
  release?(): void;
}





















export interface ClientSessionsLike {
  list: {
    getSnapshot(): ClientSessionsFeedSnapshotLike;
    subscribe?(listener: () => void): () => void;
  };
  scope(id: string): ScopedAgentContextLike | undefined;
  retain?(
    target: string,
    options: { readonly source: string },
  ): ClientSessionReferenceLike;
  binding?(id: string): ClientSessionBindingLike | undefined;
  




  refreshProjections?(sessionId: string): Promise<void>;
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
  





  session?: { modelCatalog?(): Promise<unknown> };
  
  $on?(event: string, listener: () => void): () => void;
}

















export interface ClientContext extends ClientEffectContext {
  
  slots: SlotsServiceLike;
  
  locale: LocaleServiceLike;
  






  get?(name: string): unknown;
  







  inject?(
    deps: readonly string[],
    callback: (ctx: ClientContext) => unknown,
  ): unknown;
  remote?: ClientRemoteLike;
  sessions?: ClientSessionsLike;
  conversation?: ClientConversationLike;
  configForms?: ConfigFormsLike;
}
