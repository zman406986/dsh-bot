





export type PeerTarget =
  | { readonly kind: "agent"; readonly agentId: string }
  | { readonly kind: "group"; readonly groupId: string }
  | { readonly kind: "broadcast" };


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
}


export type PeerSendAck =
  | {
      readonly ok: true;
      readonly messageId: string;
      readonly acceptedAtMs: number;
      



      readonly priorityHonored: boolean;
      readonly reason?: "group-target" | "broadcast-target";
    }
  | {
      readonly ok: false;
      readonly messageId: string;
      readonly reason:
        | "invalid-envelope"
        | "unknown-target"
        | "inbox-full"
        | "message-id-reuse";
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
}





export function effectivePeerPriority(envelope: PeerEnvelope): boolean {
  return envelope.priority && envelope.to.kind === "agent";
}


export function peerTargetLabel(to: PeerTarget): string {
  switch (to.kind) {
    case "agent":
      return `agent ${to.agentId}`;
    case "group":
      return `group ${to.groupId}`;
    case "broadcast":
      return "broadcast";
  }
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
    imageRefsEqual(a.imageRefs, b.imageRefs)
  );
}

function targetsEqual(a: PeerTarget, b: PeerTarget): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === "agent" && b.kind === "agent") {
    return a.agentId === b.agentId;
  }
  if (a.kind === "group" && b.kind === "group") {
    return a.groupId === b.groupId;
  }
  return a.kind === "broadcast" && b.kind === "broadcast";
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
