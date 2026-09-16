import { textBlocks, type ContentBlock } from "./content-blocks.js";





export const WAKE_CUE =
  "Background workers finished. Review their results and continue the conversation.";

export const PLUGIN_NAME = "multitask-dispatcher";







export interface WakeUserMessage {
  readonly id: string;
  readonly role: "user";
  readonly content: ContentBlock[];
  readonly source: {
    readonly kind: "plugin";
    readonly plugin: string;
  };
}

let wakeMessageSeq = 0;


export function wakeUserMessage(): WakeUserMessage {
  wakeMessageSeq += 1;
  return {
    id: `multitask-wake-${Date.now()}-${wakeMessageSeq}`,
    role: "user",
    content: textBlocks(WAKE_CUE),
    source: {
      kind: "plugin",
      plugin: PLUGIN_NAME,
    },
  };
}
