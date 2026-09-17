


























































import type { CapsuleActivationIntent } from "./capsule-store.js";
import type {
  ClientConversationLike,
  ClientRemoteLike,
  ClientSessionsLike,
} from "./context.js";


export const DISPATCHER_START_LINE = "/dispatcher-start";


export const DISPATCHER_STEER_LINE = "/dispatcher-steer";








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







export function bindCommandTransport(sources: TransportSources): CommandTransport {
  return {
    async sendCommand(sessionId, line) {
      const remote = sources.remote();
      if (
        remote === undefined ||
        typeof remote.commands?.execute !== "function"
      ) {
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
      const actx = sessions.scope(sessionId);
      const sink = actx?.conversation;
      if (actx == null || typeof sink?.send !== "function") {
        return { kind: "no-channel" };
      }
      await sink.send(text);
      return { kind: "sent" };
    },
  };
}



export type ActivationSendOutcome =
  
  | { readonly kind: "sent" }
  
  | { readonly kind: "failed" }
  
  | { readonly kind: "unresolved" }
  
  | { readonly kind: "unavailable" };


export const CAPSULE_ACTION_SEND_FAILED_KEY = "capsule.action.send-failed";


export const CAPSULE_ACTION_NOT_AVAILABLE_KEY = "capsule.action.not-available";


export const CAPSULE_ACTION_NO_CHANNEL_KEY = "capsule.action.no-channel";


export const CAPSULE_STOP_MESSAGE_KEY = "capsule.stop.message";







export function activationOutcomeCopyKey(
  outcome: ActivationSendOutcome,
): string | null {
  switch (outcome.kind) {
    case "sent":
      return null;
    case "failed":
      return CAPSULE_ACTION_SEND_FAILED_KEY;
    case "unresolved":
      return CAPSULE_ACTION_NOT_AVAILABLE_KEY;
    case "unavailable":
      return CAPSULE_ACTION_NO_CHANNEL_KEY;
  }
}











export async function sendActivationIntent(
  transport: CommandTransport,
  currentSessionId: () => string | undefined,
  intent: CapsuleActivationIntent,
  stopMessage: string,
): Promise<ActivationSendOutcome> {
  const sessionId = currentSessionId();
  if (sessionId === undefined) return { kind: "unavailable" };
  try {
    if (intent === "start") {
      const result = await transport.sendCommand(sessionId, DISPATCHER_START_LINE);
      if (result.kind === "no-channel") return { kind: "unavailable" };
      return result.kind === "unresolved"
        ? { kind: "unresolved" }
        : { kind: "sent" };
    }
    const result = await transport.sendPrompt(sessionId, stopMessage);
    return result.kind === "no-channel" ? { kind: "unavailable" } : { kind: "sent" };
  } catch {
    
    return { kind: "failed" };
  }
}







export interface CapsuleActionStatusBox {
  readonly copyKey: string | null;
  readonly version: number;
}

export interface CapsuleActionStatus {
  
  getBox(): CapsuleActionStatusBox;
  
  set(copyKey: string | null): void;
  
  subscribe(listener: () => void): () => void;
}

export function createCapsuleActionStatus(): CapsuleActionStatus {
  let copyKey: string | null = null;
  let version = 0;
  let box: CapsuleActionStatusBox = { copyKey, version };
  const listeners = new Set<() => void>();

  return {
    getBox() {
      return box;
    },
    set(next: string | null) {
      if (next === copyKey) return;
      copyKey = next;
      version += 1;
      box = { copyKey, version };
      for (const listener of [...listeners]) {
        listener();
      }
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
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
