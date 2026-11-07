






























































import type {
  ClientConversationLike,
  ClientRemoteLike,
  ClientSessionsLike,
  ScopedAgentContextLike,
  ScopedConversationLike,
} from "./context.js";


export const DISPATCHER_STEER_LINE = "/dispatcher-steer";








export function steerCommandPrefill(workerId: string): string {
  return `${DISPATCHER_STEER_LINE} ${workerId} `;
}


export type CommandSendResult =
  
  | { readonly kind: "executed" }
  
  | { readonly kind: "unresolved" }
  
  | { readonly kind: "failed" }
  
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






function scopedConversationFor(
  sessions: ClientSessionsLike,
  sessionId: string,
): ScopedConversationLike | undefined {
  try {
    return scopedConversation(sessions.scope(sessionId));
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
      
      
      
      
      if (typeof result === "object" && result !== null) {
        const reply = result as { readonly ok?: unknown; readonly value?: unknown };
        if (reply.ok === false) return { kind: "failed" };
        if (reply.value === undefined) return { kind: "unresolved" };
        return { kind: "executed" };
      }
      return result === undefined
        ? { kind: "unresolved" }
        : { kind: "executed" };
    },
    async sendPrompt(sessionId, text) {
      const sessions = sources.sessions();
      if (sessions === undefined) return { kind: "no-channel" };
      const sink = scopedConversationFor(sessions, sessionId);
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
  
  currentSessionId?(): string | undefined;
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
  const sessionId = sources.currentSessionId?.();
  if (typeof sessionId !== "string" || sessionId.length === 0) {
    return { kind: "unavailable" };
  }
  try {
    
    
    
    const actx = sessions.scope(sessionId);
    if (actx == null) return { kind: "unavailable" };
    conversation.input.for(actx).setDraft(steerCommandPrefill(workerId));
    return { kind: "prefilled" };
  } catch {
    return { kind: "unavailable" };
  }
}
