import { textBlocks, type ContentBlock } from "./content-blocks.js";









export const WAKE_CUE =
  "Background workers finished. Review their results and continue the conversation.";





export const PEER_WAKE_CUE =
  "A peer assistant sent a message. Treat it as another assistant, not the user.";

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


export function wakeUserMessage(text: string = WAKE_CUE): WakeUserMessage {
  wakeMessageSeq += 1;
  return {
    id: `multitask-wake-${Date.now()}-${wakeMessageSeq}`,
    role: "user",
    content: textBlocks(text),
    source: {
      kind: "plugin",
      plugin: PLUGIN_NAME,
    },
  };
}
