






























































import type {
  ClientConversationLike,
  ClientRemoteLike,
  ClientSessionsLike,
  ScopedAgentContextLike,
  ScopedConversationLike,
} from "./context.js";
import type { AccessAskCard, AccessAskOptionChoice } from "./approval-cards.js";
import type { ApprovalResolveOutcome } from "./approval-pane.js";


export const DISPATCHER_STEER_LINE = "/dispatcher-steer";









export const DISPATCHER_RESOLVE_LINE = "/dispatcher-resolve";








export const DISPATCHER_START_LINE = "/dispatcher-start";










export const DISPATCHER_STOP_LINE = "/dispatcher-stop";








export function steerCommandPrefill(workerId: string): string {
  return `${DISPATCHER_STEER_LINE} ${workerId} `;
}


export type CommandSendResult =
  
  | { readonly kind: "executed" }
  
  | { readonly kind: "unresolved" }
  
  | { readonly kind: "no-channel" };


export type PromptSendResult =
  
  | { readonly kind: "sent" }
  
  | { readonly kind: "no-channel" };







export interface CommandTransport {
  
  sendCommand(sessionId: string, line: string): Promise<CommandSendResult>;
  
  sendPrompt(sessionId: string, text: string): Promise<PromptSendResult>;
}







export interface TransportSources {
  remote(): ClientRemoteLike | undefined;
  sessions(): ClientSessionsLike | undefined;
}












































export function scopedConversation(
  actx: ScopedAgentContextLike | undefined,
): ScopedConversationLike | undefined {
  if (actx == null) return undefined;
  const faceOf = (value: unknown): ScopedConversationLike | undefined =>
    typeof value === "object" && value !== null
      ? (value as ScopedConversationLike)
      : undefined;
  if (typeof actx.get === "function") {
    
    
    try {
      return faceOf(actx.get("conversation"));
    } catch {
      return undefined;
    }
  }
  try {
    return faceOf(actx.conversation);
  } catch {
    
    return undefined;
  }
}







export function bindCommandTransport(sources: TransportSources): CommandTransport {
  return {
    async sendCommand(sessionId, line) {
      const remote = sources.remote();
      if (remote === undefined) return { kind: "no-channel" };
      
      
      
      
      
      
      
      
      try {
        if (typeof remote.commands?.execute !== "function") {
          return { kind: "no-channel" };
        }
      } catch {
        return { kind: "no-channel" };
      }
      
      const result = await remote.commands.execute(sessionId, line, []);
      
      
      return result === undefined
        ? { kind: "unresolved" }
        : { kind: "executed" };
    },
    async sendPrompt(sessionId, text) {
      const sessions = sources.sessions();
      if (sessions === undefined) return { kind: "no-channel" };
      const sink = scopedConversation(sessions.scope(sessionId));
      if (sink === undefined || typeof sink.send !== "function") {
        return { kind: "no-channel" };
      }
      
      
      await sink.send(text);
      return { kind: "sent" };
    },
  };
}


export type SteerPrefillOutcome =
  | { readonly kind: "prefilled" }
  | { readonly kind: "unavailable" };


export const ROSTER_STEER_BUTTON_KEY = "roster.steer.button";


export const ROSTER_STEER_HINT_KEY = "roster.steer.hint";


export const ROSTER_STEER_COPY_FALLBACK_KEY = "roster.steer.copy-fallback";






export interface SteerPrefillSources {
  sessions(): ClientSessionsLike | undefined;
  conversation(): ClientConversationLike | undefined;
}










export function tryPrefillSteer(
  sources: SteerPrefillSources,
  workerId: string,
): SteerPrefillOutcome {
  const sessions = sources.sessions();
  const conversation = sources.conversation();
  if (sessions === undefined || conversation === undefined) {
    return { kind: "unavailable" };
  }
  const sessionId = sessions.list.getSnapshot().current;
  if (sessionId === undefined) return { kind: "unavailable" };
  const actx = sessions.scope(sessionId);
  if (actx == null) return { kind: "unavailable" };
  try {
    conversation.input.for(actx).setDraft(steerCommandPrefill(workerId));
    return { kind: "prefilled" };
  } catch {
    return { kind: "unavailable" };
  }
}







export function dispatcherResolveLine(
  workerId: string,
  choice: AccessAskOptionChoice,
): string {
  return `${DISPATCHER_RESOLVE_LINE} ${workerId} ${choice}`;
}













export async function submitAccessResolve(
  transport: CommandTransport,
  card: AccessAskCard,
  choice: AccessAskOptionChoice,
): Promise<ApprovalResolveOutcome> {
  if (card.parentSessionId.length === 0 || card.workerId.length === 0) {
    return { kind: "no-channel" };
  }
  try {
    const result = await transport.sendCommand(
      card.parentSessionId,
      dispatcherResolveLine(card.workerId, choice),
    );
    if (result.kind === "no-channel" || result.kind === "unresolved") {
      return { kind: "no-channel" };
    }
    return { kind: "routed" };
  } catch {
    return { kind: "failed" };
  }
}
