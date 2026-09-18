























import type {
  RosterSnapshot,
  RosterSnapshotWorker,
} from "../core/roster-snapshot.js";
import { rosterSectionFor } from "./roster-store.js";


export interface ShellPresenceSummary {
  
  readonly working: number;
  
  readonly needsYou: number;
  
  readonly finished: number;
}


export interface ShellSessionRow {
  readonly sessionId: string;
  readonly title: string;
  
  readonly dispatcher: boolean;
  



  readonly presence: ShellPresenceSummary | null;
}


export type ShellSelection =
  | { readonly kind: "none" }
  | { readonly kind: "session"; readonly sessionId: string };


export interface ShellState {
  readonly rows: ReadonlyMap<string, ShellSessionRow>;
  readonly order: readonly string[];
  readonly selection: ShellSelection;
}


export interface ShellSessionInput {
  readonly sessionId: string;
  readonly title: string;
  readonly dispatcher?: boolean;
}






export function describePresence(
  snapshot: RosterSnapshot,
): ShellPresenceSummary {
  const counters = { working: 0, needsYou: 0, finished: 0 };
  for (const worker of snapshot.workers as readonly RosterSnapshotWorker[]) {
    const section = rosterSectionFor(
      worker.status,
      worker.blocked,
      worker.delivered,
    );
    if (section === "active") counters.working += 1;
    else if (section === "needs-you") counters.needsYou += 1;
    else counters.finished += 1;
  }
  return counters;
}


export interface ShellRowView extends ShellSessionRow {
  readonly selected: boolean;
}


export type ShellSidebarView =
  | { readonly kind: "empty" }
  | { readonly kind: "ready"; readonly rows: readonly ShellRowView[] };






export function describeShellSidebar(state: ShellState): ShellSidebarView {
  if (state.order.length === 0) return { kind: "empty" };
  const rows: ShellRowView[] = [];
  for (const id of state.order) {
    const row = state.rows.get(id);
    if (row?.dispatcher === true) {
      rows.push({ ...row, selected: isSelected(state, id) });
    }
  }
  for (const id of state.order) {
    const row = state.rows.get(id);
    if (row?.dispatcher === false) {
      rows.push({ ...row, selected: isSelected(state, id) });
    }
  }
  return { kind: "ready", rows };
}

function isSelected(state: ShellState, sessionId: string): boolean {
  return (
    state.selection.kind === "session" &&
    state.selection.sessionId === sessionId
  );
}







export interface ShellPaneView {
  readonly main:
    | { readonly kind: "no-selection" }
    | { readonly kind: "conversation-pending"; readonly sessionId: string };
  readonly right:
    | { readonly kind: "none" }
    | { readonly kind: "hosted-roster"; readonly sessionId: string };
}

export function describeShellPanes(state: ShellState): ShellPaneView {
  if (state.selection.kind === "none") {
    return { main: { kind: "no-selection" }, right: { kind: "none" } };
  }
  const sessionId = state.selection.sessionId;
  return {
    main: { kind: "conversation-pending", sessionId },
    right: { kind: "hosted-roster", sessionId },
  };
}


export interface ShellStoreBox {
  readonly state: ShellState;
  readonly version: number;
}

export interface DispatcherShellStore {
  subscribe(listener: () => void): () => void;
  getBox(): ShellStoreBox;
  
  upsertSessions(rows: readonly ShellSessionInput[]): void;
  
  removeSessions(sessionIds: readonly string[]): void;
  
  applyPresence(snapshot: RosterSnapshot): void;
  
  markPresenceUnavailable(sessionId: string): void;
  
  select(sessionId: string): void;
}

const EMPTY_PRESENCE: ShellPresenceSummary | null = null;

export function createDispatcherShellStore(): DispatcherShellStore {
  let state: ShellState = {
    rows: new Map<string, ShellSessionRow>(),
    order: [],
    selection: { kind: "none" },
  };
  let version = 0;
  let box: ShellStoreBox = { state, version };
  const listeners = new Set<() => void>();

  function emit(next: ShellState): void {
    state = next;
    version += 1;
    box = { state, version };
    for (const listener of [...listeners]) listener();
  }

  function withRow(
    sessionId: string,
    update: (row: ShellSessionRow) => ShellSessionRow,
  ): void {
    const row = state.rows.get(sessionId);
    if (row === undefined) return;
    const rows = new Map(state.rows);
    rows.set(sessionId, update(row));
    emit({ ...state, rows });
  }

  return {
    getBox() {
      return box;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    upsertSessions(inputs) {
      let next: Map<string, ShellSessionRow> | null = null;
      let order = state.order;
      for (const input of inputs) {
        if (
          typeof input.sessionId !== "string" ||
          input.sessionId.length === 0
        ) {
          continue; 
        }
        const existing = (next ?? state.rows).get(input.sessionId);
        if (existing === undefined) {
          if (next === null) next = new Map(state.rows);
          next.set(input.sessionId, {
            sessionId: input.sessionId,
            title: input.title,
            dispatcher: input.dispatcher === true,
            presence: EMPTY_PRESENCE,
          });
          order = [...order, input.sessionId];
        } else {
          const title = input.title;
          
          
          const dispatcher = input.dispatcher === undefined
            ? existing.dispatcher
            : input.dispatcher === true;
          if (existing.title === title && existing.dispatcher === dispatcher) {
            continue;
          }
          if (next === null) next = new Map(state.rows);
          next.set(input.sessionId, { ...existing, title, dispatcher });
        }
      }
      if (next !== null) emit({ rows: next, order, selection: state.selection });
    },
    removeSessions(sessionIds) {
      const drop = new Set(sessionIds);
      const kept = state.order.filter((id) => !drop.has(id));
      if (kept.length === state.order.length) return;
      const rows = new Map(state.rows);
      for (const id of drop) rows.delete(id);
      const selection =
        state.selection.kind === "session" && drop.has(state.selection.sessionId)
          ? ({ kind: "none" } as const)
          : state.selection;
      emit({ rows, order: kept, selection });
    },
    applyPresence(snapshot) {
      if (
        typeof snapshot.dispatcherSessionId !== "string" ||
        !state.rows.has(snapshot.dispatcherSessionId)
      ) {
        return; 
      }
      withRow(snapshot.dispatcherSessionId, (row) => ({
        ...row,
        presence: describePresence(snapshot),
      }));
    },
    markPresenceUnavailable(sessionId) {
      withRow(sessionId, (row) => ({ ...row, presence: null }));
    },
    select(sessionId) {
      if (!state.rows.has(sessionId)) return; 
      if (isSelected(state, sessionId)) return; 
      emit({ ...state, selection: { kind: "session", sessionId } });
    },
  };
}
