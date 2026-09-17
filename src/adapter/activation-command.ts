








import type {
  AdapterContext,
  AgentLike,
  CommandDefinitionLike,
  CommandResultLike,
} from "./cordis-dsh-host.js";
import type { ActivationOutcome } from "./parent-agent.js";


export const DISPATCHER_START_COMMAND = "dispatcher-start";


export const DISPATCHER_START_DESCRIPTION =
  "Turn this chat into the multitask dispatcher for this session.";











export const ACTIVATION_PRESENCE_HINT =
  "The Workers panel shows live progress; results arrive in this chat as " +
  "they finish.";


export const DISPATCHER_START_SUCCESS =
  "Dispatcher active in this chat. Workers spawned here report back here; " +
  "use /dispatcher-steer to nudge a running worker. " +
  ACTIVATION_PRESENCE_HINT;


export const DISPATCHER_START_ALREADY_HERE =
  "The dispatcher is already active in this chat.";


export const DISPATCHER_START_ALREADY_ELSEWHERE =
  "The dispatcher is already active in another chat. Finish or clear that " +
  "session first.";


export const DISPATCHER_START_NOT_TOP_LEVEL =
  "The dispatcher can only be activated in a top-level chat.";


export const DISPATCHER_START_UNRESOLVED =
  "Could not resolve the current chat for activation. Re-run this command " +
  "from the chat you want to use as the dispatcher.";


export const DISPATCHER_TOOL_GATE_REFUSAL =
  "Dispatcher tools are only available in the activated dispatcher chat. " +
  "Run /dispatcher-start there first.";

export interface RegisterDispatcherStartCommandOptions {
  readonly ctx: AdapterContext;
  
  readonly activeSessionId: () => string | null;
  
  readonly activate: (agent: AgentLike) => ActivationOutcome;
}


export function activationResultCopy(
  outcome: ActivationOutcome,
): CommandResultLike {
  if (outcome.ok) {
    return { kind: "success", text: DISPATCHER_START_SUCCESS };
  }
  switch (outcome.reason) {
    case "not-top-level":
      return { kind: "error", text: DISPATCHER_START_NOT_TOP_LEVEL };
    case "already-active-elsewhere":
      return { kind: "error", text: DISPATCHER_START_ALREADY_ELSEWHERE };
    case "already-active-here":
      return { kind: "success", text: DISPATCHER_START_ALREADY_HERE };
    case "unbound":
      
      
      return { kind: "error", text: DISPATCHER_START_UNRESOLVED };
  }
}


export function createDispatcherStartCommand(options: RegisterDispatcherStartCommandOptions): CommandDefinitionLike {
  return {
    name: DISPATCHER_START_COMMAND,
    description: DISPATCHER_START_DESCRIPTION,
    handler(invocation) {
      const agent: AgentLike | undefined = invocation?.agent;
      if (agent == null || agent.session == null) {
        
        return { kind: "error", text: DISPATCHER_START_UNRESOLVED };
      }
      const sessionId = String(agent.session.id);
      const current = options.activeSessionId();
      if (current !== null && current === sessionId) {
        return { kind: "success", text: DISPATCHER_START_ALREADY_HERE };
      }
      return activationResultCopy(options.activate(agent));
    },
  };
}





export function registerDispatcherStartCommand(
  options: RegisterDispatcherStartCommandOptions,
): () => void {
  const commands = options.ctx.commands;
  if (commands === undefined || typeof commands.register !== "function") {
    return () => {};
  }
  return commands.register(createDispatcherStartCommand(options));
}
