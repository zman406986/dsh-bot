


















import type {
  AccessClass,
  AccessDecision,
  AccessRequestBody,
  PolicyLookupCtx,
} from "./access-types.js";
import { matchTargetPattern } from "./access-relay.js";






export type ReviewPostureClass = AccessClass | "worker-dispatch";


export interface ReviewPostureEntry {
  readonly class: ReviewPostureClass;
  





  readonly targetPattern: string;
  readonly decision: "allow" | "deny";
  
  readonly scope: "session" | "profile";
  






  readonly session?: string;
}







export function reviewPostureDenyDetail(
  askClass: ReviewPostureClass,
  target: string,
): string {
  const named = target.length > 0 ? target : "(unnamed)";
  return `auto-review posture denied ${askClass} "${named}"`;
}


function isWildcardPattern(pattern: string): boolean {
  return pattern.includes("*");
}


function rowKey(entry: ReviewPostureEntry): string {
  return `${entry.scope}\u0000${entry.session ?? ""}\u0000${entry.class}\u0000${entry.targetPattern}`;
}


function sessionRowApplies(
  entry: ReviewPostureEntry,
  parentSessionId: string,
): boolean {
  return entry.session === undefined || entry.session === parentSessionId;
}


type PostureHit = AccessDecision | undefined;

export interface ReviewPostureTable {
  




  lookup(req: AccessRequestBody, ctx: PolicyLookupCtx): AccessDecision | "ask";
  






  lookupDispatch(
    title: string,
    ctx: PolicyLookupCtx,
  ): AccessDecision | undefined;
  




  set(entry: ReviewPostureEntry): boolean;
  
  list(): readonly ReviewPostureEntry[];
  







  clearSession(sessionId?: string): void;
}





















export function createReviewPostureTable(): ReviewPostureTable {
  const rows = new Map<string, ReviewPostureEntry>();

  function hit(
    target: string,
    askClass: ReviewPostureClass,
    scope: ReviewPostureEntry["scope"],
    parentSessionId: string,
  ): PostureHit {
    for (const entry of rows.values()) {
      if (entry.scope !== scope) continue;
      if (entry.class !== askClass) continue;
      if (
        scope === "session" &&
        !sessionRowApplies(entry, parentSessionId)
      ) {
        continue;
      }
      if (!matchTargetPattern(entry.targetPattern, target)) continue;
      if (entry.decision === "allow") return { kind: "allow" };
      return {
        kind: "deny",
        reason: "policy-denied",
        detail: reviewPostureDenyDetail(askClass, target),
      };
    }
    return undefined;
  }

  return {
    lookup(req, ctx): AccessDecision | "ask" {
      return (
        hit(req.target, req.class, "session", ctx.parentSessionId) ??
        hit(req.target, req.class, "profile", ctx.parentSessionId) ??
        "ask"
      );
    },

    lookupDispatch(title, ctx): AccessDecision | undefined {
      return (
        hit(title, "worker-dispatch", "session", ctx.parentSessionId) ??
        hit(title, "worker-dispatch", "profile", ctx.parentSessionId)
      );
    },

    set(entry: ReviewPostureEntry): boolean {
      
      if (isWildcardPattern(entry.targetPattern)) return false;
      rows.set(rowKey(entry), entry);
      return true;
    },

    list(): readonly ReviewPostureEntry[] {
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
