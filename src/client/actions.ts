

























































import type {
  ClientConversationLike,
  ClientRemoteLike,
  ClientSessionsLike,
  ScopedAgentContextLike,
  ScopedConversationLike,
} from "./context.js";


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
