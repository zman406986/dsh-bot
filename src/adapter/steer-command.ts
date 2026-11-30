


















import type { SteerResult } from "../core/types.js";
import type { PolicyLanguage } from "../core/policy/prompts.js";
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
  "No dispatcher is active yet. Run /dsh-bot in a top-level chat first.";






export const DISPATCHER_STEER_NOT_DISPATCHER =
  "Steering runs in the dispatcher chat. Send /dispatcher-steer from the " +
  "chat where you ran /dsh-bot.";


export const DISPATCHER_STEER_USAGE =
  "Provide a worker id and an instruction. Example: /dispatcher-steer " +
  "worker-1 focus on the failing test first.";


export function dispatcherSteerUnknownWorker(workerId: string): string {
  return `Unknown worker: ${workerId}. Check the worker roster for live ids.`;
}


export function dispatcherSteerNotRunning(workerId: string): string {
  return `Worker ${workerId} is not running; it may already be done.`;
}






export interface DispatcherSteerCopy {
  readonly description: string;
  readonly inputHint: string;
  success(workerId: string): string;
  readonly notActive: string;
  readonly notDispatcher: string;
  readonly usage: string;
  unknownWorker(workerId: string): string;
  notRunning(workerId: string): string;
}


export const DISPATCHER_STEER_COPY_EN: DispatcherSteerCopy = {
  description: DISPATCHER_STEER_DESCRIPTION,
  inputHint: DISPATCHER_STEER_INPUT_HINT,
  success: dispatcherSteerSuccess,
  notActive: DISPATCHER_STEER_NOT_ACTIVE,
  notDispatcher: DISPATCHER_STEER_NOT_DISPATCHER,
  usage: DISPATCHER_STEER_USAGE,
  unknownWorker: dispatcherSteerUnknownWorker,
  notRunning: dispatcherSteerNotRunning,
};


export const DISPATCHER_STEER_COPY_ZH: DispatcherSteerCopy = {
  description: "向正在运行的工作者发送中途指示。最新的指示生效。",
  inputHint: "工作者 ID，然后是你要说的指示",
  success: (workerId) => `已为 ${workerId} 排队中途指示。`,
  notActive: "还没有激活的调度器。请先在顶层聊天中运行 /dsh-bot。",
  notDispatcher:
    "中途指示在调度器聊天中进行。请在运行过 /dsh-bot 的聊天中发送 /dispatcher-steer。",
  usage:
    "请提供工作者 ID 和指示。示例：/dispatcher-steer worker-1 先处理失败的测试。",
  unknownWorker: (workerId) =>
    `未知工作者：${workerId}。请查看工作者名单中的有效 ID。`,
  notRunning: (workerId) =>
    `工作者 ${workerId} 未在运行；它可能已经完成。`,
};





export function dispatcherSteerCopy(
  language: PolicyLanguage | undefined,
): DispatcherSteerCopy {
  return language === "zh" ? DISPATCHER_STEER_COPY_ZH : DISPATCHER_STEER_COPY_EN;
}





export function steerRefusalCopy(
  result: SteerResult,
  workerId: string,
  copy: DispatcherSteerCopy = DISPATCHER_STEER_COPY_EN,
): CommandResultLike {
  if (result.ok) {
    
    return { kind: "error", text: copy.usage };
  }
  switch (result.reason) {
    case "unknown-worker":
      return { kind: "error", text: copy.unknownWorker(workerId) };
    case "not-running":
      return { kind: "error", text: copy.notRunning(workerId) };
    case "already-reviving":
      
      
      return { kind: "error", text: copy.notRunning(workerId) };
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
  




  readonly language?: () => PolicyLanguage;
}







export function createDispatcherSteerCommand(
  options: RegisterDispatcherSteerCommandOptions,
): CommandDefinitionLike {
  const initialCopy = dispatcherSteerCopy(options.language?.());
  return {
    name: DISPATCHER_STEER_COMMAND,
    description: initialCopy.description,
    input: { hint: initialCopy.inputHint },
    handler(invocation) {
      const copy = dispatcherSteerCopy(options.language?.());
      const agent: AgentLike | undefined = invocation?.agent;
      const active = options.activeSessionIds();
      const sessionId =
        agent?.session == null ? undefined : String(agent.session.id);
      if (active.length === 0 || sessionId === undefined) {
        return { kind: "error", text: copy.notActive };
      }
      if (!active.includes(sessionId)) {
        return { kind: "error", text: copy.notDispatcher };
      }
      const parsed = parseSteerInput(invocation.rawInput);
      if (parsed === null) {
        return { kind: "error", text: copy.usage };
      }
      return options.steer(parsed.workerId, parsed.instruction).then(
        (result): CommandResultLike =>
          result.ok
            ? { kind: "success", text: copy.success(parsed.workerId) }
            : steerRefusalCopy(result, parsed.workerId, copy),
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
