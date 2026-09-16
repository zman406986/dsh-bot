





import {
  effectivePeerPriority,
  samePeerPayload,
  type PeerEnvelope,
  type PeerSendAck,
  type PeerTarget,
} from "./peer-types.js";


export const DEFAULT_PEER_INBOX_CAP = 64;

export interface PeerInboxOptions {
  
  readonly maxPendingPerSession?: number;
}


export interface PeerSendResult {
  readonly ack: PeerSendAck;
  
  readonly appended: boolean;
}

export interface PeerInbox {
  



  send(sessionId: string, envelope: PeerEnvelope): PeerSendResult;
  
  listPending(sessionId: string): readonly PeerEnvelope[];
  
  pendingCount(sessionId: string): number;
  



  markDelivered(sessionId: string, messageId: string): boolean;
  
  has(sessionId: string, messageId: string): boolean;
}

interface PeerRow {
  readonly key: string;
  readonly envelope: PeerEnvelope;
  readonly priorityHonored: boolean;
  readonly acceptedAtMs: number;
  delivered: boolean;
}

function indexKey(envelope: PeerEnvelope): string {
  
  return `${envelope.fromAgentId}\u0000${envelope.messageId}`;
}

function isPresent(value: unknown): boolean {
  return value !== undefined && value !== null && value !== "";
}

function validateEnvelope(
  envelope: PeerEnvelope,
): { ok: true } | { ok: false; detail: string } {
  if (!isPresent(envelope.messageId)) {
    return { ok: false, detail: "messageId is required" };
  }
  if (!isPresent(envelope.fromAgentId)) {
    return { ok: false, detail: "fromAgentId is required" };
  }
  if (!isPresent(envelope.fromName)) {
    return { ok: false, detail: "fromName is required" };
  }
  if (!isPresent(envelope.conversationId)) {
    return { ok: false, detail: "conversationId is required" };
  }
  if (typeof envelope.text !== "string" || envelope.text.length === 0) {
    return { ok: false, detail: "text is required" };
  }
  if (typeof envelope.priority !== "boolean") {
    return { ok: false, detail: "priority must be a boolean" };
  }
  
  const to = envelope.to as Partial<PeerTarget> | null | undefined;
  if (to == null || typeof to !== "object" || typeof to.kind !== "string") {
    return { ok: false, detail: "to must be a peer target" };
  }
  if (to.kind === "agent") {
    if (!isPresent((to as { agentId?: unknown }).agentId)) {
      return { ok: false, detail: "to.agentId is required" };
    }
  } else if (to.kind === "group") {
    if (!isPresent((to as { groupId?: unknown }).groupId)) {
      return { ok: false, detail: "to.groupId is required" };
    }
  } else if (to.kind !== "broadcast") {
    return { ok: false, detail: `unknown target kind "${String(to.kind)}"` };
  }
  return { ok: true };
}

function priorityAckFields(envelope: PeerEnvelope): {
  priorityHonored: boolean;
  reason?: "group-target" | "broadcast-target";
} {
  if (!envelope.priority) {
    return { priorityHonored: true };
  }
  if (envelope.to.kind === "group") {
    return { priorityHonored: false, reason: "group-target" };
  }
  if (envelope.to.kind === "broadcast") {
    return { priorityHonored: false, reason: "broadcast-target" };
  }
  return { priorityHonored: true };
}

interface SessionInboxState {
  
  readonly rows: Map<string, PeerRow>;
}

export function createPeerInbox(options?: PeerInboxOptions): PeerInbox {
  const maxPending =
    options?.maxPendingPerSession ?? DEFAULT_PEER_INBOX_CAP;
  const sessions = new Map<string, SessionInboxState>();

  function ensure(sessionId: string): SessionInboxState {
    let state = sessions.get(sessionId);
    if (state === undefined) {
      state = { rows: new Map() };
      sessions.set(sessionId, state);
    }
    return state;
  }

  function countUndelivered(state: SessionInboxState): number {
    let count = 0;
    for (const row of state.rows.values()) {
      if (!row.delivered) count += 1;
    }
    return count;
  }

  return {
    send(sessionId: string, envelope: PeerEnvelope): PeerSendResult {
      const validation = validateEnvelope(envelope);
      if (!validation.ok) {
        return {
          ack: {
            ok: false,
            messageId: String(envelope.messageId ?? ""),
            reason: "invalid-envelope",
            detail: validation.detail,
          },
          appended: false,
        };
      }

      const state = ensure(sessionId);
      const key = indexKey(envelope);
      const existing = state.rows.get(key);
      if (existing !== undefined) {
        if (!samePeerPayload(existing.envelope, envelope)) {
          return {
            ack: {
              ok: false,
              messageId: envelope.messageId,
              reason: "message-id-reuse",
              detail: `messageId "${envelope.messageId}" was already accepted from this sender with a different payload`,
            },
            appended: false,
          };
        }
        
        return {
          ack: {
            ok: true,
            messageId: envelope.messageId,
            acceptedAtMs: existing.acceptedAtMs,
            priorityHonored: existing.priorityHonored,
            ...(priorityAckFields(existing.envelope).reason !== undefined
              ? { reason: priorityAckFields(existing.envelope).reason }
              : {}),
          },
          appended: false,
        };
      }

      if (countUndelivered(state) >= maxPending) {
        return {
          ack: {
            ok: false,
            messageId: envelope.messageId,
            reason: "inbox-full",
            detail: `peer inbox is full (${maxPending} undelivered messages)`,
          },
          appended: false,
        };
      }

      const acceptedAtMs = Date.now();
      const ackFields = priorityAckFields(envelope);
      const row: PeerRow = {
        key,
        envelope,
        priorityHonored: ackFields.priorityHonored,
        acceptedAtMs,
        delivered: false,
      };
      state.rows.set(key, row);
      return {
        ack: {
          ok: true,
          messageId: envelope.messageId,
          acceptedAtMs,
          priorityHonored: ackFields.priorityHonored,
          ...(ackFields.reason !== undefined
            ? { reason: ackFields.reason }
            : {}),
        },
        appended: true,
      };
    },

    listPending(sessionId: string): readonly PeerEnvelope[] {
      const state = sessions.get(sessionId);
      if (state === undefined) return [];
      const out: PeerEnvelope[] = [];
      for (const row of state.rows.values()) {
        if (!row.delivered) out.push(row.envelope);
      }
      return out;
    },

    pendingCount(sessionId: string): number {
      const state = sessions.get(sessionId);
      if (state === undefined) return 0;
      return countUndelivered(state);
    },

    markDelivered(sessionId: string, messageId: string): boolean {
      const state = sessions.get(sessionId);
      if (state === undefined) return false;
      for (const row of state.rows.values()) {
        if (row.envelope.messageId === messageId && !row.delivered) {
          row.delivered = true;
          return true;
        }
      }
      return false;
    },

    has(sessionId: string, messageId: string): boolean {
      const state = sessions.get(sessionId);
      if (state === undefined) return false;
      for (const row of state.rows.values()) {
        if (row.envelope.messageId === messageId) return true;
      }
      return false;
    },
  };
}


export { effectivePeerPriority };
