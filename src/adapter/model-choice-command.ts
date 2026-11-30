/**
 * Human slash command `/model-choice`.
 *
 * One thin surface over the shared core action
 * (`src/core/model-choice-action.ts`): parse the optional action, run it with
 * actor `"human"`, render its text. It is NOT gated on the invoking chat
 * being an active dispatcher — the switch is profile-wide, so status/list
 * work in any chat where the plugin is active, and unlock/lock are the
 * human's own decision in any of them.
 *
 * Registration mirrors `/dsh-bot` and `/dispatcher-steer`
 * (`registerDispatcherStartCommand`, `registerDispatcherSteerCommand`):
 * `ctx.commands?.register` with a no-op disposer on a stub context.
 */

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

/** Slash-command name, without the leading slash. */
export const MODEL_CHOICE_COMMAND = "model-choice";

/** Menu description: what the command does in one line. */
export const MODEL_CHOICE_DESCRIPTION =
  "Show or change the profile-wide model-choice lock for delegated work.";

/** Menu hint: the optional action argument. */
export const MODEL_CHOICE_INPUT_HINT =
  "optional action: status | list | unlock | lock (default: status)";

/**
 * The shared action, as this surface calls it. Injectable so a test can
 * observe exactly what the command forwards; production uses
 * `runModelChoiceAction` and omits this seam.
 */
export type ModelChoiceCommandRunner = (
  action: ModelChoiceActionName,
  actor: ModelChoiceUpdatedBy,
  deps: ModelChoiceActionDeps,
  request?: ModelChoiceActionRequest,
) => Promise<ModelChoiceActionResult>;

export interface RegisterModelChoiceCommandOptions {
  readonly ctx: AdapterContext;
  /** The shared action's seams (catalog + settings write + accessor). */
  readonly deps: ModelChoiceActionDeps;
  /**
   * The invoking chat's inherited route, when the host can name it. Only
   * `list` reads it, to mark the route delegated work gets by default.
   */
  readonly inheritedRoute?: (sessionId: string) => ModelRoute | undefined;
  /** Injectable action runner (tests); defaults to `runModelChoiceAction`. */
  readonly runAction?: ModelChoiceCommandRunner;
}

/** One parsed invocation: an action to run, or the copy to show instead. */
type ParsedModelChoiceInvocation =
  | {
      readonly kind: "run";
      readonly action: ModelChoiceActionName;
      readonly request?: ModelChoiceActionRequest;
    }
  | { readonly kind: "error"; readonly text: string };

/**
 * Grammar: `[action] [route ...]`.
 *
 * - Empty / `status` / `list` / `lock`: no route list, and any extra token
 *   is a usage error.
 * - `unlock`: everything after the action is one route list. Whitespace-only
 *   is omitted (all mode); a list that has separators but no route is a parse
 *   error, never all mode; an invalid token names itself and the expected
 *   shape.
 */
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

/**
 * Build the `model-choice` command definition. A bare invocation (or
 * `status`) reports the switch; `status`/`list`/`lock` take no route list,
 * while `unlock` optionally names routes. Unknown actions and extra tokens
 * are usage errors and change nothing.
 */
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
      // Any chat may ask; the marker is only added when a session id exists.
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

/**
 * Register the command on `ctx.commands`. Returns the disposer, or a no-op
 * when the registry is unavailable (stub contexts).
 */
export function registerModelChoiceCommand(
  options: RegisterModelChoiceCommandOptions,
): () => void {
  const commands = options.ctx.commands;
  if (commands === undefined || typeof commands.register !== "function") {
    return () => {};
  }
  return commands.register(createModelChoiceCommand(options));
}
