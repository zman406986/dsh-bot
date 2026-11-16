








import type {
  AdapterContext,
  AgentLike,
  CommandDefinitionLike,
  CommandResultLike,
} from "./cordis-dsh-host.js";
import type { ActivationOutcome } from "./parent-agent.js";
import { userTurnMessage } from "./wake-copy.js";








export const DISPATCHER_START_COMMAND = "dsh-bot";


export const LEGACY_DISPATCHER_START_COMMAND = "dispatcher-start";


export const DISPATCHER_START_DESCRIPTION =
  "Turn this chat into the multitask dispatcher for this session.";












export const DISPATCHER_START_INPUT_HINT =
  "Optional first message; leave blank to only activate.";













export const ACTIVATION_PRESENCE_HINT =
  "The dispatcher reports progress as it works; results arrive in this chat " +
  "as they finish.";


export const DISPATCHER_START_SUCCESS =
  "Dispatcher active in this chat. Workers spawned here report back here; " +
  "use /dispatcher-steer to nudge a running worker. " +
  ACTIVATION_PRESENCE_HINT;








export const ACTIVATION_NOTICE_SUMMARY = "Dispatcher active in this chat.";

















export const ACTIVATION_COMMAND_CARD_TEXT =
  "Dispatcher active. Results arrive here; /dispatcher-steer to nudge.";


export const DISPATCHER_START_ALREADY_HERE =
  "The dispatcher is already active in this chat.";








export const DISPATCHER_START_NOT_TOP_LEVEL =
  "The dispatcher can only be activated in a top-level chat.";


export const DISPATCHER_START_UNRESOLVED =
  "Could not resolve the current chat for activation. Re-run this command " +
  "from the chat you want to use as the dispatcher.";








export interface RegisterDispatcherStartCommandOptions {
  readonly ctx: AdapterContext;
  
  readonly activeSessionId: () => string | null;
  
  readonly activate: (agent: AgentLike) => ActivationOutcome;
}







function dispatcherStartMessage(rawInput: string | undefined): string {
  return rawInput === undefined ? "" : rawInput.trim();
}


export function activationResultCopy(
  outcome: ActivationOutcome,
): CommandResultLike {
  if (outcome.ok) {
    
    
    return { kind: "success", text: ACTIVATION_COMMAND_CARD_TEXT };
  }
  switch (outcome.reason) {
    case "not-top-level":
      return { kind: "error", text: DISPATCHER_START_NOT_TOP_LEVEL };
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
    
    
    
    input: { hint: DISPATCHER_START_INPUT_HINT },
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
      const outcome = options.activate(agent);
      
      
      
      const message = dispatcherStartMessage(invocation.rawInput);
      if (outcome.ok && message.length > 0) {
        try {
          
          
          
          
          
          
          void Promise.resolve(agent.followup(userTurnMessage(message))).catch(
            () => {
              
            },
          );
        } catch {
          
          
        }
      }
      return activationResultCopy(outcome);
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
