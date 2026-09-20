





























import type {
  AdapterContext,
  AgentLike,
  CommandDefinitionLike,
  CommandResultLike,
} from "./cordis-dsh-host.js";


export const DISPATCHER_STOP_COMMAND = "dispatcher-stop";


export const DISPATCHER_STOP_DESCRIPTION =
  "Deactivate the dispatcher in this chat (the chat itself stays).";





export const DISPATCHER_STOP_SUCCESS =
  "Dispatcher deactivated in this chat: its dispatcher tools are unbound " +
  "and it no longer dispatches work. The chat itself is untouched — run " +
  "/dispatcher-start here to activate it again.";






export const DISPATCHER_STOP_NOT_DISPATCHER =
  "This chat is not an activated dispatcher session — nothing to " +
  "deactivate. Run /dispatcher-start in a chat first to activate one.";


export const DISPATCHER_STOP_UNRESOLVED =
  "Could not resolve the current chat for deactivation. Re-run this " +
  "command from the chat whose dispatcher you want to remove.";

export interface RegisterDispatcherStopCommandOptions {
  readonly ctx: AdapterContext;
  




  readonly activeSessionIds: () => readonly string[];
  




  readonly deactivate: (sessionId: string) => void;
}








export function createDispatcherStopCommand(
  options: RegisterDispatcherStopCommandOptions,
): CommandDefinitionLike {
  return {
    name: DISPATCHER_STOP_COMMAND,
    description: DISPATCHER_STOP_DESCRIPTION,
    handler(invocation) {
      const agent: AgentLike | undefined = invocation?.agent;
      if (agent == null || agent.session == null) {
        
        return { kind: "error", text: DISPATCHER_STOP_UNRESOLVED };
      }
      const sessionId = String(agent.session.id);
      if (!options.activeSessionIds().includes(sessionId)) {
        return { kind: "error", text: DISPATCHER_STOP_NOT_DISPATCHER };
      }
      options.deactivate(sessionId);
      return { kind: "success", text: DISPATCHER_STOP_SUCCESS };
    },
  };
}





export function registerDispatcherStopCommand(
  options: RegisterDispatcherStopCommandOptions,
): () => void {
  const commands = options.ctx.commands;
  if (commands === undefined || typeof commands.register !== "function") {
    return () => {};
  }
  return commands.register(createDispatcherStopCommand(options));
}
