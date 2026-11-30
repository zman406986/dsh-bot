














import {
  modelChoiceCommandUsageText,
  parseModelChoiceAction,
  runModelChoiceAction,
  type ModelChoiceActionDeps,
  type ModelChoiceActionName,
  type ModelChoiceActionRequest,
  type ModelChoiceActionResult,
} from "../core/model-choice-action.js";
import { parseRouteList } from "../core/model-choice-routes.js";
import type { ModelChoiceUpdatedBy } from "../core/model-choice.js";
import type { ModelRoute } from "../core/types.js";
import type {
  AdapterContext,
  CommandDefinitionLike,
  CommandResultLike,
} from "./cordis-dsh-host.js";


export const MODEL_CHOICE_COMMAND = "model-choice";


export const MODEL_CHOICE_DESCRIPTION =
  "Show or change the profile-wide model-choice lock for delegated work.";


export const MODEL_CHOICE_INPUT_HINT =
  "optional action: status | list | unlock | lock (default: status)";






export type ModelChoiceCommandRunner = (
  action: ModelChoiceActionName,
  actor: ModelChoiceUpdatedBy,
  deps: ModelChoiceActionDeps,
  request?: ModelChoiceActionRequest,
) => Promise<ModelChoiceActionResult>;

export interface RegisterModelChoiceCommandOptions {
  readonly ctx: AdapterContext;
  
  readonly deps: ModelChoiceActionDeps;
  



  readonly inheritedRoute?: (sessionId: string) => ModelRoute | undefined;
  
  readonly runAction?: ModelChoiceCommandRunner;
}


type ParsedModelChoiceInvocation =
  | {
      readonly kind: "run";
      readonly action: ModelChoiceActionName;
      readonly request?: ModelChoiceActionRequest;
    }
  | { readonly kind: "error"; readonly text: string };











function parseModelChoiceInvocation(
  rawInput: string | undefined,
): ParsedModelChoiceInvocation {
  const input = rawInput?.trim() ?? "";
  if (input === "") return { kind: "run", action: "status" };
  const match = /^(\S+)(?:\s+([\s\S]*))?$/.exec(input);
  const action = parseModelChoiceAction(match?.[1]);
  if (action === null) {
    return { kind: "error", text: modelChoiceCommandUsageText() };
  }
  const rest = (match?.[2] ?? "").trim();
  if (action !== "unlock") {
    if (rest !== "") {
      return { kind: "error", text: modelChoiceCommandUsageText() };
    }
    return { kind: "run", action };
  }
  const listed = parseRouteList(rest);
  if (listed.kind === "error") return { kind: "error", text: listed.message };
  if (listed.kind === "omitted") return { kind: "run", action };
  return { kind: "run", action, request: { routes: listed.routes } };
}







export function createModelChoiceCommand(
  options: RegisterModelChoiceCommandOptions,
): CommandDefinitionLike {
  return {
    name: MODEL_CHOICE_COMMAND,
    description: MODEL_CHOICE_DESCRIPTION,
    input: { hint: MODEL_CHOICE_INPUT_HINT },
    handler(invocation) {
      const parsed = parseModelChoiceInvocation(invocation?.rawInput);
      if (parsed.kind === "error") {
        return { kind: "error", text: parsed.text };
      }
      const action = parsed.action;
      
      const sessionId =
        invocation?.agent?.session == null
          ? undefined
          : String(invocation.agent.session.id);
      const inheritedRoute = options.inheritedRoute;
      const deps: ModelChoiceActionDeps =
        sessionId === undefined || inheritedRoute === undefined
          ? options.deps
          : { ...options.deps, inheritedRoute: () => inheritedRoute(sessionId) };
      const run = options.runAction ?? runModelChoiceAction;
      return run(action, "human", deps, parsed.request).then(
        (result): CommandResultLike => ({
          kind: result.ok ? "success" : "error",
          text: result.text,
        }),
      );
    },
  };
}





export function registerModelChoiceCommand(
  options: RegisterModelChoiceCommandOptions,
): () => void {
  const commands = options.ctx.commands;
  if (commands === undefined || typeof commands.register !== "function") {
    return () => {};
  }
  return commands.register(createModelChoiceCommand(options));
}
