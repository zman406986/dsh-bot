































import {
  ROSTER_SETTINGS_KEY,
  parseRosterSnapshot,
  type RosterSnapshot,
  type RosterSnapshotPendingAsk,
} from "../core/roster-snapshot.js";
import type { AccessTicket } from "../core/access-types.js";
import type { ApprovalCardsStore } from "./approval-cards.js";






export function accessTicketFromWireAsk(
  ask: RosterSnapshotPendingAsk,
): AccessTicket {
  return {
    workerId: ask.workerId,
    requestId: ask.requestId,
    body: {
      class: ask.class,
      target: ask.target,
      reason: ask.reason,
      ...(ask.credentialName.length > 0 && { credentialName: ask.credentialName }),
    },
    createdAtMs: ask.createdAtMs,
    parentSessionId: ask.parentSessionId,
    status: "pending",
  };
}








export function pendingAsksFromChannelValue(
  value: unknown,
): readonly AccessTicket[] | null {
  if (typeof value !== "object" || value === null) return null;
  const roster = (value as Record<string, unknown>)[ROSTER_SETTINGS_KEY];
  if (roster === undefined) return null;
  const snapshot: RosterSnapshot | null = parseRosterSnapshot(roster);
  if (snapshot === null) return null;
  return snapshot.pendingAsks.map(accessTicketFromWireAsk);
}








export interface ApprovalRelayFeed {
  




  attach(store: ApprovalCardsStore): () => void;
  
  applyChannelValue(value: unknown): void;
}

export function createApprovalRelayFeed(): ApprovalRelayFeed {
  const stores = new Set<ApprovalCardsStore>();
  
  let lastPending: readonly AccessTicket[] = [];
  





  let hasTruth = false;

  return {
    attach(store) {
      stores.add(store);
      if (hasTruth) {
        store.applyRelayTruth(lastPending);
      }
      return () => {
        stores.delete(store);
      };
    },
    applyChannelValue(value) {
      const pending = pendingAsksFromChannelValue(value);
      if (pending === null) return;
      lastPending = pending;
      hasTruth = true;
      for (const store of [...stores]) {
        store.applyRelayTruth(pending);
      }
    },
  };
}
