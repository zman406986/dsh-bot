
























import type { AccessDecision, AccessTicket } from "../core/access-types.js";
import type {
  AdapterContext,
  AgentLike,
  CommandDefinitionLike,
  CommandResultLike,
} from "./cordis-dsh-host.js";


export const DISPATCHER_RESOLVE_COMMAND = "dispatcher-resolve";


export const DISPATCHER_RESOLVE_DESCRIPTION =
  "Answer a worker's pending access ask. Allow once, always allow for " +
  "this session, or deny.";


export const DISPATCHER_RESOLVE_INPUT_HINT =
  "worker id, then allow | always-allow | deny";


export function dispatcherResolveSuccess(workerId: string): string {
  return `Answer routed for ${workerId}.`;
}


export const DISPATCHER_RESOLVE_NOT_ACTIVE =
  "No dispatcher is active yet. Run /dispatcher-start in a top-level chat " +
  "first.";






export const DISPATCHER_RESOLVE_NOT_DISPATCHER =
  "Access answers run in the dispatcher chat. Send /dispatcher-resolve " +
  "from the chat where you ran /dispatcher-start.";


export const DISPATCHER_RESOLVE_USAGE =
  "Provide a worker id and a choice. Example: /dispatcher-resolve " +
  "worker-1 allow (choices: allow | always-allow | deny).";


export function dispatcherResolveNoPendingAsk(workerId: string): string {
  return `No pending access ask for ${workerId} in this chat.`;
}






export function dispatcherResolveSettled(workerId: string): string {
  return `${workerId}'s ask is no longer waiting (it may have timed out and ` +
    "been denied by default).";
}


export const DISPATCHER_RESOLVE_DENY_DETAIL =
  "denied from the dispatcher chat";


export type DispatcherResolveChoice = "allow" | "always-allow" | "deny";


export interface ParsedResolveInput {
  readonly workerId: string;
  readonly choice: DispatcherResolveChoice;
}






export function parseResolveInput(
  rawInput: string | undefined,
): ParsedResolveInput | null {
  const text = (rawInput ?? "").trim();
  const match = /^(\S+)\s+(allow|always-allow|deny)$/.exec(text);
  if (match === null) return null;
  const workerId = match[1];
  const choice = match[2] as DispatcherResolveChoice;
  if (workerId === undefined || workerId.length === 0) return null;
  return { workerId, choice };
}

export interface RegisterDispatcherResolveCommandOptions {
  readonly ctx: AdapterContext;
  




  readonly activeSessionIds: () => readonly string[];
  




  readonly findPending: (
    workerId: string,
    parentSessionId: string,
  ) => AccessTicket | undefined;
  
  readonly resolve: (workerId: string, decision: AccessDecision) => boolean;
  




  readonly alwaysAllow: (ticket: AccessTicket) => void;
  
  readonly isWildcardTarget: (target: string) => boolean;
}








export function createDispatcherResolveCommand(
  options: RegisterDispatcherResolveCommandOptions,
): CommandDefinitionLike {
  return {
    name: DISPATCHER_RESOLVE_COMMAND,
    description: DISPATCHER_RESOLVE_DESCRIPTION,
    input: { hint: DISPATCHER_RESOLVE_INPUT_HINT },
    handler(invocation) {
      const agent: AgentLike | undefined = invocation?.agent;
      const active = options.activeSessionIds();
      const sessionId =
        agent?.session == null ? undefined : String(agent.session.id);
      if (active.length === 0 || sessionId === undefined) {
        return { kind: "error", text: DISPATCHER_RESOLVE_NOT_ACTIVE };
      }
      if (!active.includes(sessionId)) {
        return { kind: "error", text: DISPATCHER_RESOLVE_NOT_DISPATCHER };
      }
      const parsed = parseResolveInput(invocation.rawInput);
      if (parsed === null) {
        return { kind: "error", text: DISPATCHER_RESOLVE_USAGE };
      }
      const ticket = options.findPending(parsed.workerId, sessionId);
      if (ticket === undefined) {
        return {
          kind: "error",
          text: dispatcherResolveNoPendingAsk(parsed.workerId),
        };
      }
      
      
      
      if (parsed.choice === "always-allow") {
        if (!options.isWildcardTarget(ticket.body.target)) {
          options.alwaysAllow(ticket);
        }
      }
      const decision: AccessDecision =
        parsed.choice === "deny"
          ? {
              kind: "deny",
              reason: "user-denied",
              detail: DISPATCHER_RESOLVE_DENY_DETAIL,
            }
          : { kind: "allow" };
      const routed = options.resolve(parsed.workerId, decision);
      return routed
        ? { kind: "success", text: dispatcherResolveSuccess(parsed.workerId) }
        : {
            kind: "error",
            text: dispatcherResolveSettled(parsed.workerId),
          };
    },
  };
}





export function registerDispatcherResolveCommand(
  options: RegisterDispatcherResolveCommandOptions,
): () => void {
  const commands = options.ctx.commands;
  if (commands === undefined || typeof commands.register !== "function") {
    return () => {};
  }
  return commands.register(createDispatcherResolveCommand(options));
}
