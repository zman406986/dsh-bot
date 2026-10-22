





import type {
  AccessDecision,
  AccessNotice,
  AccessRequestBody,
  AccessRequestEvent,
  AccessTicket,
  PolicyEntry,
  PolicyLookupCtx,
} from "./access-types.js";
import { isDenyDecision } from "./access-types.js";


export const DEFAULT_ACCESS_TIMEOUT_MS = 120_000;





export function defaultProfileAskSeed(): readonly PolicyEntry[] {
  return [];
}


export function matchTargetPattern(pattern: string, target: string): boolean {
  if (pattern === "*") return true;
  if (pattern.endsWith("*")) {
    return target.startsWith(pattern.slice(0, -1));
  }
  return pattern === target;
}


export interface AccessPolicyTable {
  lookup(req: AccessRequestBody, ctx: PolicyLookupCtx): AccessDecision | "ask";
  
  set(entry: PolicyEntry): void;
  list(): readonly PolicyEntry[];
  








  clearSession(sessionId?: string): void;
}

function rowKey(entry: PolicyEntry): string {
  
  
  
  return `${entry.scope}\u0000${entry.session ?? ""}\u0000${entry.class}\u0000${entry.targetPattern}`;
}





function sessionRowApplies(
  entry: PolicyEntry,
  parentSessionId: string,
): boolean {
  return entry.session === undefined || entry.session === parentSessionId;
}





export function createAccessPolicyTable(
  seed: readonly PolicyEntry[] = defaultProfileAskSeed(),
): AccessPolicyTable {
  const rows = new Map<string, PolicyEntry>();
  for (const entry of seed) {
    rows.set(rowKey(entry), entry);
  }

  function hit(
    req: AccessRequestBody,
    scope: PolicyEntry["scope"],
    parentSessionId: string,
  ): AccessDecision | undefined {
    for (const entry of rows.values()) {
      if (entry.scope !== scope) continue;
      if (entry.class !== req.class) continue;
      if (
        scope === "session" &&
        !sessionRowApplies(entry, parentSessionId)
      ) {
        continue;
      }
      if (!matchTargetPattern(entry.targetPattern, req.target)) continue;
      if (entry.decision === "allow") return { kind: "allow" };
      return {
        kind: "deny",
        reason: "policy-denied",
        detail: `policy denied ${req.class} "${req.target}"`,
      };
    }
    return undefined;
  }

  return {
    lookup(req, ctx): AccessDecision | "ask" {
      return (
        hit(req, "session", ctx.parentSessionId) ??
        hit(req, "profile", ctx.parentSessionId) ??
        "ask"
      );
    },
    set(entry: PolicyEntry): void {
      rows.set(rowKey(entry), entry);
    },
    list(): readonly PolicyEntry[] {
      return [...rows.values()];
    },
    clearSession(sessionId?: string): void {
      for (const [key, entry] of [...rows]) {
        if (entry.scope !== "session") continue;
        
        
        
        if (sessionId === undefined || sessionRowApplies(entry, sessionId)) {
          rows.delete(key);
        }
      }
    },
  };
}

export interface AccessRelayOptions {
  
  timeoutMs?: number;
  
  now?: () => number;
  



  schedule?: (fn: () => void, ms: number) => () => void;
  
  lookupPolicy: (req: AccessRequestBody, ctx: PolicyLookupCtx) => AccessDecision | "ask";
  
  deliver: (workerId: string, message: string) => void | Promise<void>;
  
  wakeForAsk: (notice: {
    parentSessionId: string;
    workerId: string;
    requestId: string;
    title: string;
    body: AccessRequestBody;
  }) => void;
  
  onResolved: (notice: AccessNotice, parentSessionId: string) => void;
  
  getWorkerTitle?: (workerId: string) => string;
  



  isWorkerLive?: (workerId: string) => boolean;
}

export interface AccessRelay {
  



  noteRequest(event: AccessRequestEvent, parentSessionId: string): void;
  



  resolve(workerId: string, decision: AccessDecision): boolean;
  
  clear(workerId: string): void;
  listPending(parentSessionId?: string): readonly AccessTicket[];
  





  dispose(): void;
}

interface LiveTicket {
  ticket: AccessTicket;
  cancelTimeout: () => void;
}

function defaultSchedule(fn: () => void, ms: number): () => void {
  const handle = setTimeout(fn, ms);
  return () => clearTimeout(handle);
}






export function wrapAccessDecision(
  decision: AccessDecision,
  body: AccessRequestBody,
): string {
  const target = body.target.length > 0 ? body.target : "(unnamed)";
  if (decision.kind === "allow") {
    const note =
      decision.note !== undefined && decision.note.length > 0
        ? ` ${decision.note}`
        : "";
    return [
      "[Parent: access allowed]",
      `Allowed: ${body.class} "${target}".${note}`,
      "Continue from here; do not restart.",
    ].join("\n");
  }
  const reasonLabel =
    decision.reason === "user-denied"
      ? "denied by the user"
      : decision.reason === "policy-denied"
        ? "denied by policy"
        : decision.reason === "timeout"
          ? "denied — the wait for an answer timed out"
          : "denied — the request was aborted";
  return [
    "[Parent: access denied]",
    `Denied: ${body.class} "${target}" — ${reasonLabel}.`,
    decision.detail.length > 0 ? `Detail: ${decision.detail}` : "",
    "Do not retry this ask. Adjust the plan without this action, or end with a final report explaining what was blocked.",
  ]
    .filter((line) => line.length > 0)
    .join("\n");
}


export function createAccessRelay(options: AccessRelayOptions): AccessRelay {
  const timeoutMs = options.timeoutMs ?? DEFAULT_ACCESS_TIMEOUT_MS;
  const now = options.now ?? (() => Date.now());
  const schedule = options.schedule ?? defaultSchedule;
  const getWorkerTitle = options.getWorkerTitle ?? ((id: string) => id);
  const isWorkerLive = options.isWorkerLive ?? (() => true);

  
  const byWorker = new Map<string, LiveTicket>();
  





  let closed = false;

  async function deliverDecision(
    workerId: string,
    decision: AccessDecision,
    body: AccessRequestBody,
  ): Promise<void> {
    try {
      await options.deliver(workerId, wrapAccessDecision(decision, body));
    } catch {
      
      
      
      
      
    }
  }

  function finish(
    workerId: string,
    decision: AccessDecision,
  ): boolean {
    
    
    
    if (closed) return false;
    const live = byWorker.get(workerId);
    if (live === undefined) return false;
    byWorker.delete(workerId);
    live.cancelTimeout();
    const { ticket } = live;
    if (ticket.status === "resolved") return false;
    void deliverDecision(workerId, decision, ticket.body);
    if (isDenyDecision(decision)) {
      options.onResolved(
        {
          kind: "access-resolved",
          workerId,
          title: getWorkerTitle(workerId),
          decision,
          body: ticket.body,
        },
        ticket.parentSessionId,
      );
    }
    return true;
  }

  return {
    noteRequest(event: AccessRequestEvent, parentSessionId: string): void {
      
      
      if (closed) return;
      
      if (byWorker.has(event.workerId)) return;
      if (!isWorkerLive(event.workerId)) return;

      const policy = options.lookupPolicy(event.body, { parentSessionId });
      if (policy !== "ask") {
        
        void deliverDecision(event.workerId, policy, event.body);
        if (isDenyDecision(policy)) {
          options.onResolved(
            {
              kind: "access-resolved",
              workerId: event.workerId,
              title: getWorkerTitle(event.workerId),
              decision: policy,
              body: event.body,
            },
            parentSessionId,
          );
        }
        return;
      }

      const ticket: AccessTicket = {
        workerId: event.workerId,
        requestId: event.requestId,
        body: event.body,
        createdAtMs: event.createdAtMs > 0 ? event.createdAtMs : now(),
        parentSessionId,
        status: "pending",
      };

      const cancelTimeout = schedule(() => {
        
        
        finish(event.workerId, {
          kind: "deny",
          reason: "timeout",
          detail: "stopped waiting for an answer",
        });
      }, timeoutMs);

      byWorker.set(event.workerId, { ticket, cancelTimeout });

      options.wakeForAsk({
        parentSessionId,
        workerId: event.workerId,
        requestId: event.requestId,
        title: getWorkerTitle(event.workerId),
        body: event.body,
      });
    },

    resolve(workerId: string, decision: AccessDecision): boolean {
      return finish(workerId, decision);
    },

    clear(workerId: string): void {
      const live = byWorker.get(workerId);
      if (live === undefined) return;
      byWorker.delete(workerId);
      live.cancelTimeout();
      
    },

    listPending(parentSessionId?: string): readonly AccessTicket[] {
      const all = [...byWorker.values()].map((live) => live.ticket);
      if (parentSessionId === undefined) return all;
      return all.filter((t) => t.parentSessionId === parentSessionId);
    },

    dispose(): void {
      
      
      
      
      
      closed = true;
      for (const live of byWorker.values()) {
        live.cancelTimeout();
      }
      byWorker.clear();
    },
  };
}
