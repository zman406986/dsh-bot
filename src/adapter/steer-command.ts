

















import type { SteerResult } from "../core/types.js";
import type {
  AdapterContext,
  AgentLike,
  CommandDefinitionLike,
  CommandResultLike,
} from "./cordis-dsh-host.js";


export const DISPATCHER_STEER_COMMAND = "dispatcher-steer";


export const DISPATCHER_STEER_DESCRIPTION =
  "Send a mid-run instruction to a running worker. The most recent " +
  "instruction wins.";


export const DISPATCHER_STEER_INPUT_HINT = "worker id, then your instruction";


export function dispatcherSteerSuccess(workerId: string): string {
  return `Steer queued for ${workerId}.`;
}


export const DISPATCHER_STEER_NOT_ACTIVE =
  "No dispatcher is active yet. Run /dispatcher-start in a top-level chat " +
  "first.";






export const DISPATCHER_STEER_NOT_DISPATCHER =
  "Steering runs in the dispatcher chat. Send /dispatcher-steer from the " +
  "chat where you ran /dispatcher-start.";


export const DISPATCHER_STEER_USAGE =
  "Provide a worker id and an instruction. Example: /dispatcher-steer " +
  "worker-1 focus on the failing test first.";


export function dispatcherSteerUnknownWorker(workerId: string): string {
  return `Unknown worker: ${workerId}. Check the worker roster for live ids.`;
}


export function dispatcherSteerNotRunning(workerId: string): string {
  return `Worker ${workerId} is not running; it may already be done.`;
}





export function steerRefusalCopy(
  result: SteerResult,
  workerId: string,
): CommandResultLike {
  if (result.ok) {
    
    return { kind: "error", text: DISPATCHER_STEER_USAGE };
  }
  switch (result.reason) {
    case "unknown-worker":
      return { kind: "error", text: dispatcherSteerUnknownWorker(workerId) };
    case "not-running":
      return { kind: "error", text: dispatcherSteerNotRunning(workerId) };
  }
}


export interface ParsedSteerInput {
  readonly workerId: string;
  readonly instruction: string;
}





export function parseSteerInput(
  rawInput: string | undefined,
): ParsedSteerInput | null {
  const text = (rawInput ?? "").trim();
  const match = /^(\S+)\s+([\s\S]+)$/.exec(text);
  if (match === null) return null;
  const workerId = match[1];
  if (workerId === undefined) return null;
  const instruction = (match[2] ?? "").trim();
  if (instruction.length === 0) return null;
  return { workerId, instruction };
}

export interface RegisterDispatcherSteerCommandOptions {
  readonly ctx: AdapterContext;
  




  readonly activeSessionIds: () => readonly string[];
  



  readonly steer: (workerId: string, message: string) => Promise<SteerResult>;
}







export function createDispatcherSteerCommand(
  options: RegisterDispatcherSteerCommandOptions,
): CommandDefinitionLike {
  return {
    name: DISPATCHER_STEER_COMMAND,
    description: DISPATCHER_STEER_DESCRIPTION,
    input: { hint: DISPATCHER_STEER_INPUT_HINT },
    handler(invocation) {
      const agent: AgentLike | undefined = invocation?.agent;
      const active = options.activeSessionIds();
      const sessionId =
        agent?.session == null ? undefined : String(agent.session.id);
      if (active.length === 0 || sessionId === undefined) {
        return { kind: "error", text: DISPATCHER_STEER_NOT_ACTIVE };
      }
      if (!active.includes(sessionId)) {
        return { kind: "error", text: DISPATCHER_STEER_NOT_DISPATCHER };
      }
      const parsed = parseSteerInput(invocation.rawInput);
      if (parsed === null) {
        return { kind: "error", text: DISPATCHER_STEER_USAGE };
      }
      return options.steer(parsed.workerId, parsed.instruction).then(
        (result): CommandResultLike =>
          result.ok
            ? { kind: "success", text: dispatcherSteerSuccess(parsed.workerId) }
            : steerRefusalCopy(result, parsed.workerId),
      );
    },
  };
}





export function registerDispatcherSteerCommand(
  options: RegisterDispatcherSteerCommandOptions,
): () => void {
  const commands = options.ctx.commands;
  if (commands === undefined || typeof commands.register !== "function") {
    return () => {};
  }
  return commands.register(createDispatcherSteerCommand(options));
}
