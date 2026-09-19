










































































import type {
  AccessDecision,
  AccessNotice,
  AccessRequestBody,
  AccessTicket,
} from "../core/access-types.js";


export const ACCESS_PROMPT_ALLOW = "Allow";






export const ACCESS_PROMPT_ALWAYS_ALLOW = "Always allow (this session)";


export const ACCESS_PROMPT_DENY = "Deny";





export const ACCESS_PROMPT_DENY_DETAIL = "denied from the access prompt";









export const APPROVAL_LOCATION_LOCAL = "Runs on your computer.";









export const APPROVAL_LOCATION_REMOTE =
  "Runs on the product's computer (remote box).";









export const APPROVAL_PRODUCER_KINDS = {
  
  worker: "worker",
  
  computerWorker: "computer-worker",
  
  browserWorker: "browser-worker",
} as const;












export function approvalLocationLineFor(
  producerKind: string | null | undefined,
): string {
  switch (producerKind) {
    case APPROVAL_PRODUCER_KINDS.computerWorker:
    case APPROVAL_PRODUCER_KINDS.browserWorker:
      return APPROVAL_LOCATION_REMOTE;
    default:
      
      
      return APPROVAL_LOCATION_LOCAL;
  }
}






export const APPROVAL_EXPIRED_COPY =
  "This request already expired and was denied by default.";






export const APPROVAL_SECRET_STORED_COPY =
  "Saved. The value is stored securely and is never shown to workers or in this chat.";





export const APPROVAL_DETAIL_CLAMP_CHARS = 240;


export function approvalDetailOmissionMarker(omittedChars: number): string {
  return `… [+${omittedChars} more characters]`;
}







export function clampApprovalDetail(
  raw: string,
  limit: number = APPROVAL_DETAIL_CLAMP_CHARS,
): string {
  const text = raw.trim();
  if (text.length <= limit) return text;
  return `${text.slice(0, limit)}${approvalDetailOmissionMarker(text.length - limit)}`;
}


export interface AccessPromptOptionLike {
  readonly label: string;
  readonly description?: string;
}


export interface AccessPromptQuestionLike {
  
  readonly id: string;
  
  readonly question: string;
  
  readonly detail?: string;
  
  readonly options?: readonly AccessPromptOptionLike[];
}


export interface AccessPromptRequestLike {
  readonly questions: readonly AccessPromptQuestionLike[];
  
  readonly agent?: unknown;
  
  readonly signal?: AbortSignal;
}


export interface AccessPromptAnswerItemLike {
  readonly id: string;
  readonly selected: readonly string[];
  readonly custom?: string;
}


export interface AccessPromptAnswerLike {
  readonly answers: readonly AccessPromptAnswerItemLike[];
}


export interface UserQuestionsLike {
  ask(request: AccessPromptRequestLike): Promise<AccessPromptAnswerLike>;
}


export function accessPromptQuestionId(requestId: string): string {
  return `access:${requestId}`;
}






export function describeAccessAction(body: AccessRequestBody): string {
  const target = body.target.length > 0 ? body.target : "(unnamed)";
  switch (body.class) {
    case "tool":
      return `use the tool "${target}"`;
    case "credential":
      return `use the credential "${body.credentialName ?? target}"`;
    case "network":
      return `reach the network target "${target}"`;
    case "filesystem":
      return `access the path "${target}"`;
    default:
      return `perform "${target}"`;
  }
}









export function isWildcardAccessTarget(target: string): boolean {
  return target.includes("*");
}











export function accessPromptQuestion(
  ticket: {
    workerId: string;
    requestId: string;
    body: AccessRequestBody;
  },
  producerKind: string = APPROVAL_PRODUCER_KINDS.worker,
): AccessPromptQuestionLike {
  const reason = clampApprovalDetail(ticket.body.reason);
  const locationLine = approvalLocationLineFor(producerKind);
  const detail =
    reason.length > 0 ? `${reason}\n\n${locationLine}` : locationLine;
  return {
    id: accessPromptQuestionId(ticket.requestId),
    question: `Worker ${ticket.workerId} needs approval to ${describeAccessAction(ticket.body)}.`,
    detail,
    options: isWildcardAccessTarget(ticket.body.target)
      ? [{ label: ACCESS_PROMPT_ALLOW }, { label: ACCESS_PROMPT_DENY }]
      : [
          { label: ACCESS_PROMPT_ALLOW },
          { label: ACCESS_PROMPT_ALWAYS_ALLOW },
          { label: ACCESS_PROMPT_DENY },
        ],
  };
}









export function parseAccessPromptAnswer(
  answer: AccessPromptAnswerLike | undefined,
  questionId: string,
): "allow" | "always-allow" | "deny" | null {
  if (answer === undefined) return null;
  const answers = answer.answers;
  if (!Array.isArray(answers)) return null;
  for (const item of answers) {
    if (item === null || typeof item !== "object") continue;
    if (item.id !== questionId) continue;
    const selected = Array.isArray(item.selected) ? item.selected : [];
    const allow = selected.includes(ACCESS_PROMPT_ALLOW);
    const always = selected.includes(ACCESS_PROMPT_ALWAYS_ALLOW);
    const deny = selected.includes(ACCESS_PROMPT_DENY);
    
    
    
    if (deny) return "deny";
    if (always) return "always-allow";
    if (allow) return "allow";
    return null;
  }
  return null;
}







export function accessExpiredNotice(
  ticket: AccessTicket,
  title?: string,
): AccessNotice {
  return {
    kind: "access-resolved",
    workerId: ticket.workerId,
    title: title !== undefined && title.length > 0 ? title : ticket.workerId,
    decision: { kind: "deny", reason: "timeout", detail: APPROVAL_EXPIRED_COPY },
    body: ticket.body,
  };
}






export function secretStoredAccessNotice(
  ticket: AccessTicket,
  title?: string,
): AccessNotice {
  return {
    kind: "access-resolved",
    workerId: ticket.workerId,
    title: title !== undefined && title.length > 0 ? title : ticket.workerId,
    decision: { kind: "allow", note: APPROVAL_SECRET_STORED_COPY },
    body: ticket.body,
  };
}

export interface AccessPromptPumpOptions {
  




  readonly userQuestions?: UserQuestionsLike;
  
  readonly isActive: () => boolean;
  
  readonly listPending: () => readonly AccessTicket[];
  




  readonly resolve: (workerId: string, decision: AccessDecision) => boolean;
  







  readonly alwaysAllow?: (ticket: AccessTicket) => void;
  




  readonly notifyExpired?: (ticket: AccessTicket) => void;
  




  readonly notifySecretStored?: (ticket: AccessTicket) => void;
  



  readonly getAgent?: () => unknown;
  




  readonly requeueConversational?: (ticket: AccessTicket) => void;
}

export interface AccessPromptPump {
  



  sync(): void;
  
  isPrompted(requestId: string): boolean;
  





  suppressesConversational(requestId: string): boolean;
  





  reset(): void;
}

interface OutstandingPrompt {
  readonly ticket: AccessTicket;
  readonly controller: AbortController;
}





export function createAccessPromptPump(
  options: AccessPromptPumpOptions,
): AccessPromptPump {
  
  const outstanding = new Map<string, OutstandingPrompt>();
  
  const released = new Set<string>();

  const seam = options.userQuestions;

  function dropState(requestId: string): void {
    outstanding.delete(requestId);
  }

  async function askOne(
    ticket: AccessTicket,
    controller: AbortController,
  ): Promise<void> {
    try {
      if (seam === undefined) return;
      const agent = options.getAgent?.();
      const answer = await seam.ask({
        questions: [accessPromptQuestion(ticket)],
        ...(agent === undefined ? {} : { agent }),
        signal: controller.signal,
      });
      const choice = parseAccessPromptAnswer(
        answer,
        accessPromptQuestionId(ticket.requestId),
      );
      if (choice === null) {
        
        
        return;
      }
      
      
      
      
      
      const stillPending = options
        .listPending()
        .some((live) => live.requestId === ticket.requestId);
      if (!stillPending) {
        options.notifyExpired?.(ticket);
        return;
      }
      if (
        choice === "always-allow" &&
        !isWildcardAccessTarget(ticket.body.target)
      ) {
        
        
        
        
        
        
        
        options.alwaysAllow?.(ticket);
      }
      const allowed =
        choice === "allow" || choice === "always-allow"
          ? options.resolve(ticket.workerId, { kind: "allow" })
          : options.resolve(ticket.workerId, {
              kind: "deny",
              reason: "user-denied",
              detail: ACCESS_PROMPT_DENY_DETAIL,
            });
      if (!allowed) {
        options.notifyExpired?.(ticket);
      } else if (
        (choice === "allow" || choice === "always-allow") &&
        ticket.body.class === "credential"
      ) {
        options.notifySecretStored?.(ticket);
      }
    } catch (error) {
      if (controller.signal.aborted) {
        
        
        return;
      }
      
      
      released.add(ticket.requestId);
      options.requeueConversational?.(ticket);
      
      void error;
    } finally {
      dropState(ticket.requestId);
    }
  }

  return {
    sync(): void {
      if (seam === undefined) return;
      const pending = options.listPending();
      const live = new Set(pending.map((ticket) => ticket.requestId));
      
      
      for (const [requestId, entry] of [...outstanding]) {
        if (live.has(requestId)) continue;
        entry.controller.abort();
        dropState(requestId);
      }
      if (!options.isActive()) return;
      for (const ticket of pending) {
        if (outstanding.has(ticket.requestId)) continue;
        if (released.has(ticket.requestId)) continue;
        const controller = new AbortController();
        outstanding.set(ticket.requestId, { ticket, controller });
        void askOne(ticket, controller);
      }
    },

    isPrompted(requestId: string): boolean {
      return outstanding.has(requestId);
    },

    suppressesConversational(requestId: string): boolean {
      return (
        seam !== undefined && options.isActive() && !released.has(requestId)
      );
    },

    reset(): void {
      for (const entry of outstanding.values()) {
        entry.controller.abort();
      }
      outstanding.clear();
    },
  };
}
