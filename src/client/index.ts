



















import type { ClientContext } from "./context.js";
import {
  helloOverlayRegistration,
  LOCALE_NAMESPACE,
  localeDictionary,
  SHELL_OVERLAY_SLOT,
} from "./overlay.js";
import { createHelloPanel } from "./panel.js";


export const inject: readonly string[] = ["slots", "locale"];





export function apply(ctx: ClientContext): void {
  
  
  ctx.effect(
    () => ctx.locale.register(LOCALE_NAMESPACE, localeDictionary),
    "multitask-dispatcher: locale dictionaries",
  );

  
  
  
  ctx.slots.inject(SHELL_OVERLAY_SLOT, () => {
    ctx.slots.register(
      helloOverlayRegistration(),
      createHelloPanel(ctx.locale.bind(LOCALE_NAMESPACE)),
    );
  });
}
