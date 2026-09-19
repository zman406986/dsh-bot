




































import {
  ACCESS_PROMPT_ALLOW,
  ACCESS_PROMPT_ALWAYS_ALLOW,
  ACCESS_PROMPT_DENY,
  APPROVAL_PRODUCER_KINDS,
  approvalLocationLineFor,
  clampApprovalDetail,
  isWildcardAccessTarget,
} from "../adapter/access-prompt.js";
import type {
  AccessDecision,
  AccessNotice,
  AccessRequestBody,
  AccessTicket,
} from "../core/access-types.js";


export type AccessAskCardKind = "access-ask" | "secret-ask";


export type AccessAskOptionChoice = "allow" | "always-allow" | "deny";

export interface AccessAskOption {
  readonly kind: AccessAskOptionChoice;
  




  readonly label: string;
}


export type AccessAskCardStatus = "pending" | "resolved" | "expired";





export interface AccessAskCard {
  readonly cardKind: AccessAskCardKind;
  readonly requestId: string;
  readonly workerId: string;
  
  readonly workerTitle: string;
  
  readonly body: AccessRequestBody;
  readonly parentSessionId: string;
  readonly createdAtMs: number;
  readonly status: AccessAskCardStatus;
  
  readonly decision?: AccessDecision;
  



  readonly optionSet: readonly AccessAskOption[];
  
  readonly locationLine: string;
  
  readonly detail: string;
}


export type AccessAskCardLocationInput = Omit<AccessAskCard, "locationLine">;






export function accessAskOptionSet(
  target: string,
): readonly AccessAskOption[] {
  if (isWildcardAccessTarget(target)) {
    return [
      { kind: "allow", label: ACCESS_PROMPT_ALLOW },
      { kind: "deny", label: ACCESS_PROMPT_DENY },
    ];
  }
  return [
    { kind: "allow", label: ACCESS_PROMPT_ALLOW },
    { kind: "always-allow", label: ACCESS_PROMPT_ALWAYS_ALLOW },
    { kind: "deny", label: ACCESS_PROMPT_DENY },
  ];
}







export function defaultLocationFor(): string {
  return approvalLocationLineFor(APPROVAL_PRODUCER_KINDS.worker);
}

function asSecretAsk(body: AccessRequestBody): AccessAskCardKind {
  return body.class === "credential" ? "secret-ask" : "access-ask";
}















export function projectAccessAskCards(
  pending: readonly AccessTicket[],
  notices: readonly AccessNotice[] = [],
  options: {
    
    readonly remembered?: readonly AccessTicket[];
    
    readonly locationFor?: (card: AccessAskCardLocationInput) => string;
    
    readonly workerTitleOf?: (workerId: string) => string | null;
  } = {},
): readonly AccessAskCard[] {
  const locationFor = options.locationFor ?? defaultLocationFor;
  const cards: AccessAskCard[] = pending.map((ticket) => {
    const base: AccessAskCardLocationInput = {
      cardKind: asSecretAsk(ticket.body),
      requestId: ticket.requestId,
      workerId: ticket.workerId,
      workerTitle: options.workerTitleOf?.(ticket.workerId) ?? ticket.workerId,
      body: ticket.body,
      parentSessionId: ticket.parentSessionId,
      createdAtMs: ticket.createdAtMs,
      status: "pending",
      optionSet: accessAskOptionSet(ticket.body.target),
      detail: clampApprovalDetail(ticket.body.reason),
    };
    return { ...base, locationLine: locationFor(base) };
  });

  const pendingWorkers = new Set(pending.map((ticket) => ticket.workerId));
  for (const notice of notices) {
    if (pendingWorkers.has(notice.workerId)) continue;
    const rememberedTicket = options.remembered?.find(
      (ticket) => ticket.workerId === notice.workerId,
    );
    const expired =
      notice.decision.kind === "deny" &&
      notice.decision.reason === "timeout";
    const base: AccessAskCardLocationInput = {
      cardKind: asSecretAsk(notice.body),
      requestId: rememberedTicket?.requestId ?? "",
      workerId: notice.workerId,
      workerTitle:
        options.workerTitleOf?.(notice.workerId) ??
        (notice.title.length > 0 ? notice.title : notice.workerId),
      body: notice.body,
      parentSessionId: rememberedTicket?.parentSessionId ?? "",
      createdAtMs: rememberedTicket?.createdAtMs ?? 0,
      status: expired ? "expired" : "resolved",
      decision: notice.decision,
      optionSet: [],
      detail: clampApprovalDetail(notice.body.reason),
    };
    cards.push({ ...base, locationLine: locationFor(base) });
  }
  return cards;
}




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

  const refusedByReview =
    ok === false && result.reason === "auto-review-refused";
  const gating: WorkerDispatchGating = refusedByReview
    ? "approval-refused"
    : ok === true && result.gated === true
      ? "approval-allowed"
      : "ungated";

  return {
    cardKind: "worker-dispatch",
    toolCallId: record.callId,
    streamKey: asString(result.stream_key) ?? asString(args?.stream_key),
    title: asString(result.title) ?? asString(args?.title),
    outcome,
    gating,
  };
}










export type ApprovalCardsState =
  | { readonly kind: "unfed" }
  | { readonly kind: "ready"; readonly cards: readonly AccessAskCard[] };

export interface ApprovalCardsStoreBox {
  readonly state: ApprovalCardsState;
  readonly version: number;
}










export interface ApprovalCardsStore {
  subscribe(listener: () => void): () => void;
  getBox(): ApprovalCardsStoreBox;
  
  applyRelayTruth(
    pending: readonly AccessTicket[],
    notices?: readonly AccessNotice[],
  ): void;
}

export function createApprovalCardsStore(options: {
  
  readonly locationFor?: (card: AccessAskCardLocationInput) => string;
  readonly workerTitleOf?: (workerId: string) => string | null;
} = {}): ApprovalCardsStore {
  let state: ApprovalCardsState = { kind: "unfed" };
  let version = 0;
  let box: ApprovalCardsStoreBox = { state, version };
  const listeners = new Set<() => void>();
  
  const remembered: AccessTicket[] = [];

  function emit(next: ApprovalCardsState): void {
    state = next;
    version += 1;
    box = { state, version };
    for (const listener of [...listeners]) listener();
  }

  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getBox() {
      return box;
    },
    applyRelayTruth(pending, notices = []) {
      for (const ticket of pending) {
        if (!remembered.some((row) => row.requestId === ticket.requestId)) {
          remembered.push(ticket);
        }
      }
      emit({
        kind: "ready",
        
        
        
        
        
        
        
        cards: projectAccessAskCards(pending, notices, {
          remembered,
          ...(options.locationFor !== undefined && {
            locationFor: options.locationFor,
          }),
          ...(options.workerTitleOf !== undefined && {
            workerTitleOf: options.workerTitleOf,
          }),
        }),
      });
    },
  };
}
