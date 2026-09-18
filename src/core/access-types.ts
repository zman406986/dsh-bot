






export type AccessClass =
  | "tool" 
  | "credential" 
  | "network" 
  | "filesystem" 
  | "other";


export const ACCESS_CLASSES: readonly AccessClass[] = [
  "tool",
  "credential",
  "network",
  "filesystem",
  "other",
] as const;


export interface AccessRequestBody {
  readonly class: AccessClass;
  
  readonly target: string;
  
  readonly reason: string;
  



  readonly credentialName?: string;
}


export interface AccessRequestEvent {
  readonly workerId: string;
  
  readonly requestId: string;
  readonly body: AccessRequestBody;
  
  readonly createdAtMs: number;
}





export type AccessDecision =
  | { readonly kind: "allow"; readonly note?: string }
  | {
      readonly kind: "deny";
      readonly reason: "user-denied" | "policy-denied" | "timeout" | "aborted";
      readonly detail: string;
    };


export interface AccessTicket {
  readonly workerId: string;
  readonly requestId: string;
  readonly body: AccessRequestBody;
  readonly createdAtMs: number;
  readonly parentSessionId: string;
  readonly status: "pending" | "resolved";
}


export interface AccessRequestNotice {
  readonly workerId: string;
  readonly requestId: string;
  readonly title: string;
  readonly body: AccessRequestBody;
}





export interface AccessNotice {
  readonly kind: "access-resolved";
  readonly workerId: string;
  readonly title: string;
  readonly decision: AccessDecision;
  readonly body: AccessRequestBody;
}


export interface PolicyEntry {
  
  readonly class: AccessClass;
  
  readonly targetPattern: string;
  readonly decision: "allow" | "deny";
  
  readonly scope: "session" | "profile";
  







  readonly session?: string;
}


export type PolicyLookupCtx = {
  readonly parentSessionId: string;
};


export function isDenyDecision(
  decision: AccessDecision,
): decision is Extract<AccessDecision, { kind: "deny" }> {
  return decision.kind === "deny";
}


export function toAccessClass(value: string): AccessClass | undefined {
  return (ACCESS_CLASSES as readonly string[]).includes(value)
    ? (value as AccessClass)
    : undefined;
}
