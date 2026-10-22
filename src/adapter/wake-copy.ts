import { textBlocks, type ContentBlock } from "./content-blocks.js";
import type { AgentMessageWakeOrigin } from "../core/peer-types.js";









export const WAKE_CUE =
  "Background workers finished. Review their results and continue the conversation.";





export const PEER_WAKE_CUE =
  "A peer assistant sent a message. Treat it as another assistant, not the user.";











export const RESUME_WAKE_CUE =
  "Your session was resumed because another agent sent you a message. That message is not part of this cue; it arrives as the next turn, from your peer inbox.";

export const PLUGIN_NAME = "multitask-dispatcher";










export const WAKE_SOURCE_KIND = `plugin:${PLUGIN_NAME}`;













export type WakeMessageSource = AgentMessageWakeOrigin;






export interface WakeUserMessage {
  readonly id: string;
  readonly role: "user";
  readonly content: ContentBlock[];
  readonly source: {
    readonly kind: string;
    readonly form?: string;
    readonly senderSessionId?: string;
  };
}

let wakeMessageSeq = 0;









export function wakeUserMessage(
  text: string = WAKE_CUE,
  source?: WakeMessageSource,
): WakeUserMessage {
  wakeMessageSeq += 1;
  return {
    id: `multitask-wake-${Date.now()}-${wakeMessageSeq}`,
    role: "user",
    content: textBlocks(text),
    source:
      source !== undefined
        ? {
            kind: source.kind,
            form: source.form,
            senderSessionId: source.senderSessionId,
          }
        : { kind: WAKE_SOURCE_KIND },
  };
}
