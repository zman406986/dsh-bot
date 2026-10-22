












export type PeerTarget = { readonly kind: "agent"; readonly agentId: string };







export type WorkerReplyStatus = "progress" | "blocked" | "note";


export function isWorkerReplyStatus(
  value: unknown,
): value is WorkerReplyStatus {
  return value === "progress" || value === "blocked" || value === "note";
}












export interface WorkerReplyOrigin {
  readonly kind: "worker-reply";
  readonly workerId: string;
  readonly status?: WorkerReplyStatus;
}













export interface AgentMessageWakeOrigin {
  readonly kind: "agent-message";
  readonly form: "relay";
  readonly senderSessionId: string;
}


export interface PeerEnvelope {
  
  readonly messageId: string;
  readonly fromAgentId: string;
  readonly fromName: string;
  readonly to: PeerTarget;
  





  readonly conversationId: string;
  readonly text: string;
  
  readonly imageRefs?: readonly string[];
  




  readonly priority: boolean;
  readonly createdAtMs: number;
  





  readonly origin?: WorkerReplyOrigin;
}









export type PeerSendAck =
  | {
      readonly ok: true;
      readonly messageId: string;
      readonly acceptedAtMs: number;
    }
  | {
      readonly ok: false;
      readonly messageId: string;
      readonly reason:
        | "invalid-envelope"
        | "unknown-target"
        | "inbox-full"
        | "message-id-reuse"
        | "self-target";
      readonly detail: string;
    };





export interface PeerNotice {
  readonly messageId: string;
  readonly fromAgentId: string;
  readonly fromName: string;
  readonly to: PeerTarget;
  readonly conversationId: string;
  readonly text: string;
  readonly priority: boolean;
  readonly createdAtMs: number;
  
  readonly origin?: WorkerReplyOrigin;
}





export function isWorkerReply(notice: PeerNotice): boolean {
  return notice.origin?.kind === "worker-reply";
}








export function workerReplySenderLabel(
  workerTitle: string,
  status: WorkerReplyStatus | undefined,
): string {
  const title = workerTitle.length > 0 ? workerTitle : "worker";
  return status === undefined
    ? `worker reply — ${title}`
    : `worker reply (${status}) — ${title}`;
}






export function effectivePeerPriority(envelope: PeerEnvelope): boolean {
  return envelope.priority;
}


export function peerTargetLabel(to: PeerTarget): string {
  return `agent ${to.agentId}`;
}


export function toPeerNotice(
  envelope: PeerEnvelope,
  priority: boolean,
): PeerNotice {
  return {
    messageId: envelope.messageId,
    fromAgentId: envelope.fromAgentId,
    fromName: envelope.fromName,
    to: envelope.to,
    conversationId: envelope.conversationId,
    text: envelope.text,
    priority,
    createdAtMs: envelope.createdAtMs,
    ...(envelope.origin !== undefined ? { origin: envelope.origin } : {}),
  };
}





export function samePeerPayload(
  a: PeerEnvelope,
  b: PeerEnvelope,
): boolean {
  return (
    a.messageId === b.messageId &&
    a.fromAgentId === b.fromAgentId &&
    a.fromName === b.fromName &&
    a.conversationId === b.conversationId &&
    a.text === b.text &&
    a.priority === b.priority &&
    targetsEqual(a.to, b.to) &&
    imageRefsEqual(a.imageRefs, b.imageRefs) &&
    originsEqual(a.origin, b.origin)
  );
}

function originsEqual(
  a: WorkerReplyOrigin | undefined,
  b: WorkerReplyOrigin | undefined,
): boolean {
  if (a === undefined || b === undefined) return a === b;
  return (
    a.kind === b.kind && a.workerId === b.workerId && a.status === b.status
  );
}

function targetsEqual(a: PeerTarget, b: PeerTarget): boolean {
  return a.kind === b.kind && a.agentId === b.agentId;
}

function imageRefsEqual(
  a: readonly string[] | undefined,
  b: readonly string[] | undefined,
): boolean {
  const left = a ?? [];
  const right = b ?? [];
  if (left.length !== right.length) return false;
  return left.every((value, index) => value === right[index]);
}
