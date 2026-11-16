import { textBlocks, type ContentBlock } from "./content-blocks.js";
import type { AgentMessageWakeOrigin } from "../core/peer-types.js";
import type { PolicyLanguage } from "../core/policy/prompts.js";









export const WAKE_CUE =
  "Background workers finished. Review their results and continue the conversation.";





export const PEER_WAKE_CUE =
  "A peer assistant sent a message. Treat it as another assistant, not the user.";




export const WAKE_CUE_ZH = "后台工作者已经结束。查看它们的结果，然后继续对话。";


export const PEER_WAKE_CUE_ZH =
  "一个同伴助手发来了消息。把它当作另一个助手，而不是用户。";





export function wakeCueFor(language: PolicyLanguage): string {
  return language === "zh" ? WAKE_CUE_ZH : WAKE_CUE;
}


export function peerWakeCueFor(language: PolicyLanguage): string {
  return language === "zh" ? PEER_WAKE_CUE_ZH : PEER_WAKE_CUE;
}














export const RESUME_WAKE_CUE =
  "Your session was resumed because another agent sent you a message. That message is not part of this cue; it arrives as the next turn.";


export const RESUME_WAKE_CUE_ZH =
  "你的会话被恢复，是因为另一个代理给你发了消息。那条消息不在这个提示里；它会在下一个回合到达。";


export function resumeWakeCueFor(language: PolicyLanguage): string {
  return language === "zh" ? RESUME_WAKE_CUE_ZH : RESUME_WAKE_CUE;
}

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
    




    readonly summary?: string;
  };
}






















let wakeMessageSeq = 0;






export function noticeMessage(
  idPrefix: string,
  text: string,
  summary: string,
): WakeUserMessage {
  wakeMessageSeq += 1;
  return {
    id: `${idPrefix}-${Date.now()}-${wakeMessageSeq}`,
    role: "user",
    content: textBlocks(text),
    source: { kind: WAKE_SOURCE_KIND, form: "notice", summary },
  };
}


export function activationNoticeMessage(
  text: string,
  summary: string,
): WakeUserMessage {
  return noticeMessage("multitask-activation-notice", text, summary);
}






export function restartNoticeMessage(
  text: string,
  summary: string,
): WakeUserMessage {
  return noticeMessage("multitask-restart-notice", text, summary);
}












export function userTurnMessage(text: string): WakeUserMessage {
  wakeMessageSeq += 1;
  return {
    id: `multitask-user-turn-${Date.now()}-${wakeMessageSeq}`,
    role: "user",
    content: textBlocks(text),
    source: { kind: "user" },
  };
}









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
