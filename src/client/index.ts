




























import type { ClientContext } from "./context.js";
import {
  LOCALE_NAMESPACE,
  localeDictionary,
  SHELL_OVERLAY_SLOT,
  rosterOverlayRegistration,
} from "./overlay.js";
import { createDispatcherCapsule } from "./capsule.js";
import { createCapsuleStore, type CapsuleStore } from "./capsule-store.js";
import { createRosterStore, type RosterStore } from "./roster-store.js";
import { createToolviewComponent } from "./toolview-panel.js";
import {
  TOOLVIEW_TOOL_NAMES,
  TOOL_CALL_TOOLVIEW_SLOT,
  toolviewRegistration,
} from "./toolviews.js";


export const inject: readonly string[] = ["slots", "locale"];






export function apply(ctx: ClientContext): void {
  applyClientModule(ctx, createRosterStore(), createCapsuleStore());
}









export function applyClientModule(
  ctx: ClientContext,
  store: RosterStore,
  capsule: CapsuleStore = createCapsuleStore(),
): void {
  
  
  ctx.effect(
    () => ctx.locale.register(LOCALE_NAMESPACE, localeDictionary),
    "multitask-dispatcher: locale dictionaries",
  );

  
  
  
  
  ctx.effect(() => {
    let disposeWatch: (() => void) | undefined;
    if (typeof ctx.inject !== "function") {
      store.set({ kind: "channel-missing" });
      return () => {};
    }
    ctx.inject(["settings"], (child) => {
      const settings = child.settings;
      if (settings === undefined) {
        store.set({ kind: "channel-missing" });
        return;
      }
      disposeWatch = settings.watch(LOCALE_NAMESPACE, (value) => {
        store.applyChannelValue(value);
      });
    });
    return () => {
      if (disposeWatch !== undefined) disposeWatch();
    };
  }, "multitask-dispatcher: roster settings watch");

  
  
  
  
  
  ctx.slots.inject(SHELL_OVERLAY_SLOT, () => {
    ctx.slots.register(
      rosterOverlayRegistration(),
      createDispatcherCapsule(ctx.locale.bind(LOCALE_NAMESPACE), store, capsule),
    );
  });

  
  
  
  
  
  
  ctx.slots.inject(TOOL_CALL_TOOLVIEW_SLOT, () => {
    const t = ctx.locale.bind(LOCALE_NAMESPACE);
    for (const toolName of TOOLVIEW_TOOL_NAMES) {
      ctx.slots.register(
        toolviewRegistration(toolName),
        createToolviewComponent(toolName, t),
      );
    }
  });
}
