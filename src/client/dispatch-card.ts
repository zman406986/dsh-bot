

















export type WorkerDispatchGating =
  | "ungated"
  | "approval-allowed"
  | "approval-refused";











export interface WorkerDispatchCard {
  readonly cardKind: "worker-dispatch";
  readonly toolCallId: string;
  readonly streamKey: string | null;
  readonly title: string | null;
  readonly outcome:
    | { readonly kind: "spawned"; readonly workerId: string }
    | { readonly kind: "refused"; readonly reason: string };
  readonly gating: WorkerDispatchGating;
}


export interface SpawnToolCallRecord {
  readonly callId: string;
  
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








export function projectDispatchCard(
  record: SpawnToolCallRecord,
): WorkerDispatchCard | null {
  const args = asRecord(record.args);
  const result = asRecord(record.result);
  if (result === null) return null; 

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
