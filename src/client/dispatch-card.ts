


























import { SPAWN_WORKER_TOOL } from "../core/policy/prompts.js";


export const SUBAGENT_TOOL = "subagent";


export type WorkerDispatchGating =
  | "ungated"
  | "approval-allowed"
  | "approval-refused";











export interface WorkerDispatchCard {
  readonly cardKind: "worker-dispatch";
  readonly toolCallId: string;
  readonly streamKey: string | null;
  readonly title: string | null;
  



  readonly task?: string | null;
  



  readonly model?: string | null;
  readonly outcome:
    | {
        readonly kind: "spawned";
        




        readonly workerId?: string;
        





        readonly name?: string;
      }
    | { readonly kind: "refused"; readonly reason: string };
  readonly gating: WorkerDispatchGating;
}


export interface SpawnToolCallRecord {
  readonly callId: string;
  



  readonly toolName?: string;
  
  readonly args: unknown;
  
  readonly result: unknown;
}


function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return null;
  }
  return value as Record<string, unknown>;
}

function asString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}










function stockSpawnIdentity(
  result: Record<string, unknown>,
): { readonly name?: string; readonly workerId?: string } | null {
  if (result.kind !== undefined && result.kind !== "activation") return null;
  const name = asString(result.name);
  const workerId = asString(result.subagentId);
  if (name === null && workerId === null) return null;
  return {
    ...(name !== null ? { name } : {}),
    ...(workerId !== null ? { workerId } : {}),
  };
}









function projectSubagentCard(
  record: SpawnToolCallRecord,
  result: Record<string, unknown>,
): WorkerDispatchCard | null {
  const identity = stockSpawnIdentity(result);
  if (identity === null) return null; 
  const args = asRecord(record.args);
  return {
    cardKind: "worker-dispatch",
    toolCallId: record.callId,
    streamKey: null,
    title: asString(args?.description),
    task: asString(args?.prompt),
    model: asString(args?.model),
    outcome: { kind: "spawned", ...identity },
    gating: "ungated",
  };
}








export function projectDispatchCard(
  record: SpawnToolCallRecord,
): WorkerDispatchCard | null {
  const result = asRecord(record.result);
  if (result === null) return null; 

  
  if (record.toolName === SUBAGENT_TOOL) {
    return projectSubagentCard(record, result);
  }
  
  if ((record.toolName ?? SPAWN_WORKER_TOOL) !== SPAWN_WORKER_TOOL) return null;

  const args = asRecord(record.args);
  let outcome: WorkerDispatchCard["outcome"];
  const ok = result.ok;
  if (ok === true) {
    const workerId = asString(result.worker_id);
    if (workerId === null) return null; 
    outcome = { kind: "spawned", workerId };
  } else if (ok === false) {
    outcome = {
      kind: "refused",
      reason: asString(result.reason) ?? "failed",
    };
  } else {
    return null; 
  }

  return {
    cardKind: "worker-dispatch",
    toolCallId: record.callId,
    streamKey: asString(result.stream_key) ?? asString(args?.stream_key),
    title: asString(result.title) ?? asString(args?.title),
    outcome,
    gating: "ungated",
  };
}
