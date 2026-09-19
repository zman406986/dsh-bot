











































import type {
  DispatchApprovalFn,
  DispatchApprovalOutcome,
} from "../core/tools.js";
import { DEFAULT_ACCESS_TIMEOUT_MS } from "../core/access-relay.js";


export type { DispatchApprovalFn };







export interface HostApprovalServiceLike {
  request(request: {
    
    agent: unknown;
    
    toolName: string;
    
    reason?: string;
  }): Promise<unknown>;
}


export const DISPATCH_APPROVAL_TOOL_NAME = "spawn_worker";

export interface DispatchApprovalSeamOptions {
  




  readonly getApproval: () => unknown;
  



  readonly getAgent: () => unknown;
  
  readonly toolName?: string;
  







  readonly timeoutMs?: number;
}

const APPROVAL_OUTCOMES: readonly string[] = [
  "allowed-once",
  "rejected",
  "cancelled",
  "unavailable",
];


function resolveTimeoutMs(value: number | undefined): number {
  return value !== undefined && Number.isFinite(value) && value > 0
    ? value
    : DEFAULT_ACCESS_TIMEOUT_MS;
}










function boundedAsk(
  asked: Promise<unknown>,
  timeoutMs: number,
): Promise<unknown> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error("dispatch approval ask: deadline reached")),
      timeoutMs,
    );
  });
  return Promise.race([asked, deadline]).finally(() => {
    if (timer !== undefined) clearTimeout(timer);
  });
}







export function createDispatchApprovalSeam(
  options: DispatchApprovalSeamOptions,
): DispatchApprovalFn {
  const toolName = options.toolName ?? DISPATCH_APPROVAL_TOOL_NAME;
  const timeoutMs = resolveTimeoutMs(options.timeoutMs);
  return async (request) => {
    let service: unknown;
    try {
      service = options.getApproval();
    } catch {
      return "unavailable";
    }
    if (
      typeof service !== "object" ||
      service === null ||
      typeof (service as HostApprovalServiceLike).request !== "function"
    ) {
      return "unavailable";
    }
    let agent: unknown;
    try {
      agent = options.getAgent();
    } catch {
      return "unavailable";
    }
    if (agent === undefined || agent === null) return "unavailable";
    try {
      const asked = (service as HostApprovalServiceLike).request({
        agent,
        toolName,
        reason:
          `auto-review gate: dispatch "${request.title}" ` +
          `(${request.streamKey}) needs approval before it can spawn`,
      });
      
      
      const outcome = await boundedAsk(asked, timeoutMs);
      return APPROVAL_OUTCOMES.includes(outcome as string)
        ? (outcome as DispatchApprovalOutcome)
        : "unavailable";
    } catch {
      
      
      return "unavailable";
    }
  };
}
