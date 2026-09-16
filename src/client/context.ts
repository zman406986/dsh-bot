
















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







export interface ClientSettingsScopeLike {
  
  watch(namespace: string, onChange: (value: unknown) => void): () => void;
}


export interface ClientInjectedServices {
  settings?: ClientSettingsScopeLike;
}






export type ClientInjectFn = (
  services: readonly string[],
  callback: (child: ClientInjectedServices) => void,
) => unknown;


export interface ClientEffectContext {
  effect(execute: () => unknown, label?: string): unknown;
}


export interface ClientContext extends ClientEffectContext {
  slots: SlotsServiceLike;
  locale: LocaleServiceLike;
  inject?: ClientInjectFn;
}
