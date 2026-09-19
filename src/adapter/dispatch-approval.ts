































import type {
  DispatchApprovalFn,
  DispatchApprovalOutcome,
} from "../core/tools.js";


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
}

const APPROVAL_OUTCOMES: readonly string[] = [
  "allowed-once",
  "rejected",
  "cancelled",
  "unavailable",
];







export function createDispatchApprovalSeam(
  options: DispatchApprovalSeamOptions,
): DispatchApprovalFn {
  const toolName = options.toolName ?? DISPATCH_APPROVAL_TOOL_NAME;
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
      const outcome = await (
        service as HostApprovalServiceLike
      ).request({
        agent,
        toolName,
        reason:
          `auto-review gate: dispatch "${request.title}" ` +
          `(${request.streamKey}) needs approval before it can spawn`,
      });
      return APPROVAL_OUTCOMES.includes(outcome as string)
        ? (outcome as DispatchApprovalOutcome)
        : "unavailable";
    } catch {
      
      return "unavailable";
    }
  };
}
