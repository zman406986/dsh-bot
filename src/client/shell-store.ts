
























































import type {
  RosterSnapshot,
  RosterSnapshotBlocked,
  RosterSnapshotRecentResult,
} from "../core/roster-snapshot.js";
import { ROSTER_STALE_WINDOW_MS, parseRosterSnapshot } from "../core/roster-snapshot.js";
import { isTerminalStatus } from "../core/types.js";
import { rosterSectionFor } from "./roster-store.js";


export interface ShellPresenceSummary {
  
  readonly working: number;
  
  readonly needsYou: number;
  
  readonly finished: number;
}






export type ShellWaitingMarker =
  | { readonly kind: "blocked"; readonly blocked: RosterSnapshotBlocked }
  | { readonly kind: "landed" }
  | null;


export interface ShellSessionRow {
  readonly sessionId: string;
  readonly title: string;
  
  readonly dispatcher: boolean;
  



  readonly presence: ShellPresenceSummary | null;
  



  readonly waiting: ShellWaitingMarker;
  



  readonly recentResult: RosterSnapshotRecentResult | null;
}





export type ShellMirror =
  | { readonly kind: "snapshot"; readonly snapshot: RosterSnapshot }
  | { readonly kind: "cleared" }
  | { readonly kind: "unavailable" };


export type ShellSelection =
  | { readonly kind: "none" }
  | { readonly kind: "session"; readonly sessionId: string };


export interface ShellState {
  readonly rows: ReadonlyMap<string, ShellSessionRow>;
  readonly order: readonly string[];
  readonly selection: ShellSelection;
  
  readonly mirrors: ReadonlyMap<string, ShellMirror>;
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
  for (const worker of snapshot.workers) {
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







export function describeWaiting(
  snapshot: RosterSnapshot,
): ShellWaitingMarker {
  for (const worker of snapshot.workers) {
    if (worker.blocked !== null) {
      return { kind: "blocked", blocked: worker.blocked };
    }
  }
  if (
    snapshot.workers.some(
      (worker) => isTerminalStatus(worker.status) && !worker.delivered,
    )
  ) {
    return { kind: "landed" };
  }
  return null;
}










function mirrorSnapshotStale(
  mirror: ShellMirror,
  nowMs: number | undefined,
): boolean {
  return (
    nowMs !== undefined &&
    mirror.kind === "snapshot" &&
    nowMs - mirror.snapshot.publishedAtMs > ROSTER_STALE_WINDOW_MS
  );
}



















export interface CapsuleCounts {
  readonly dispatchers: number;
  readonly workers: number;
}

export function describeCapsuleCounts(
  mirrors: ReadonlyMap<string, ShellMirror>,
  nowMs?: number,
): CapsuleCounts {
  let dispatchers = 0;
  let workers = 0;
  for (const mirror of mirrors.values()) {
    if (mirror.kind !== "snapshot" || mirrorSnapshotStale(mirror, nowMs)) {
      continue;
    }
    dispatchers += 1;
    workers += describePresence(mirror.snapshot).working;
  }
  return { dispatchers, workers };
}


export interface ShellRowView extends ShellSessionRow {
  readonly selected: boolean;
  





  readonly presenceAvailable: boolean;
}


export type ShellSidebarView =
  | { readonly kind: "empty" }
  | { readonly kind: "ready"; readonly rows: readonly ShellRowView[] };











export function describeShellSidebar(
  state: ShellState,
  nowMs?: number,
): ShellSidebarView {
  if (state.order.length === 0) return { kind: "empty" };
  const rows: ShellRowView[] = [];
  for (const id of state.order) {
    const row = state.rows.get(id);
    if (row?.dispatcher === true) {
      rows.push(view(row, state, nowMs, isSelected(state, id)));
    }
  }
  for (const id of state.order) {
    const row = state.rows.get(id);
    if (row?.dispatcher === false) {
      rows.push(view(row, state, nowMs, isSelected(state, id)));
    }
  }
  return { kind: "ready", rows };
}

function view(
  row: ShellSessionRow,
  state: ShellState,
  nowMs: number | undefined,
  selected: boolean,
): ShellRowView {
  const mirror = state.mirrors.get(row.sessionId);
  
  
  const stale = mirror !== undefined && mirrorSnapshotStale(mirror, nowMs);
  return {
    ...row,
    selected,
    presenceAvailable: row.presence !== null && !stale,
  };
}















export function describeRowPreview(
  row: Pick<ShellSessionRow, "waiting" | "recentResult">,
  presenceAvailable: boolean,
):
  | {
      readonly kind: "waiting";
      readonly waiting: Exclude<ShellWaitingMarker, null>;
    }
  | { readonly kind: "excerpt"; readonly text: string }
  | null {
  if (!presenceAvailable) return null;
  if (row.waiting !== null) return { kind: "waiting", waiting: row.waiting };
  if (row.recentResult !== null) {
    return { kind: "excerpt", text: row.recentResult.text };
  }
  return null;
}








export interface ShellPaneView {
  readonly main:
    | { readonly kind: "no-selection" }
    | { readonly kind: "conversation"; readonly sessionId: string };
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
    main: { kind: "conversation", sessionId },
    right: { kind: "hosted-roster", sessionId },
  };
}



















export type ShellAddPickerView =
  | {
      
      readonly kind: "ready";
      readonly candidates: readonly ShellSessionRow[];
    }
  | {
      
      readonly kind: "empty";
    };

export function describeAddPicker(state: ShellState): ShellAddPickerView {
  const candidates: ShellSessionRow[] = [];
  for (const id of state.order) {
    const row = state.rows.get(id);
    if (row !== undefined && row.dispatcher === false) {
      candidates.push(row);
    }
  }
  return candidates.length === 0
    ? { kind: "empty" }
    : { kind: "ready", candidates };
}











export const SHELL_DELETE_CONFIRM_MS = 4_000;

export interface ShellDeleteArmState {
  
  readonly armedSessionId: string | null;
  
  readonly armedAtMs: number;
}


export const SHELL_DELETE_IDLE: ShellDeleteArmState = {
  armedSessionId: null,
  armedAtMs: 0,
};


export type ShellDeletePressAction = "arm" | "confirm";

export function shellDeletePress(
  state: ShellDeleteArmState,
  sessionId: string,
  nowMs: number,
  windowMs: number = SHELL_DELETE_CONFIRM_MS,
): {
  readonly state: ShellDeleteArmState;
  readonly action: ShellDeletePressAction;
} {
  const elapsed = nowMs - state.armedAtMs;
  if (
    state.armedSessionId === sessionId &&
    elapsed >= 0 &&
    elapsed <= windowMs
  ) {
    
    
    return { state: SHELL_DELETE_IDLE, action: "confirm" };
  }
  return {
    state: { armedSessionId: sessionId, armedAtMs: nowMs },
    action: "arm",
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
  






  applySessionMirror(sessionId: string, value: unknown): void;
  
  markPresenceUnavailable(sessionId: string): void;
  
  select(sessionId: string): void;
}

const EMPTY_PRESENCE: ShellPresenceSummary | null = null;


function presenceFields(snapshot: RosterSnapshot): {
  presence: ShellPresenceSummary;
  waiting: ShellWaitingMarker;
  recentResult: RosterSnapshotRecentResult | null;
} {
  return {
    presence: describePresence(snapshot),
    waiting: describeWaiting(snapshot),
    recentResult: snapshot.recentResult,
  };
}


const NO_PRESENCE_FIELDS = {
  presence: EMPTY_PRESENCE,
  waiting: null,
  recentResult: null,
} as const;

export function createDispatcherShellStore(): DispatcherShellStore {
  let state: ShellState = {
    rows: new Map<string, ShellSessionRow>(),
    order: [],
    selection: { kind: "none" },
    mirrors: new Map<string, ShellMirror>(),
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

  
  function mirrorFlag(mirror: ShellMirror | undefined): boolean | undefined {
    if (mirror === undefined) return undefined;
    return mirror.kind !== "cleared";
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
          
          
          
          const mirrorEntry = state.mirrors.get(input.sessionId);
          const seeded =
            mirrorEntry !== undefined
              ? mirrorEntry.kind !== "cleared"
              : input.dispatcher === true;
          const fields =
            mirrorEntry?.kind === "snapshot"
              ? presenceFields(mirrorEntry.snapshot)
              : NO_PRESENCE_FIELDS;
          next.set(input.sessionId, {
            sessionId: input.sessionId,
            title: input.title,
            dispatcher: seeded,
            presence: fields.presence,
            waiting: fields.waiting,
            recentResult: fields.recentResult,
          });
          order = [...order, input.sessionId];
        } else {
          const title = input.title;
          
          
          
          const claimed =
            input.dispatcher === undefined
              ? existing.dispatcher
              : input.dispatcher === true;
          const dispatcher =
            mirrorFlag(state.mirrors.get(input.sessionId)) ?? claimed;
          if (
            existing.title === title &&
            existing.dispatcher === dispatcher
          ) {
            continue;
          }
          if (next === null) next = new Map(state.rows);
          next.set(input.sessionId, { ...existing, title, dispatcher });
        }
      }
      if (next !== null)
        emit({
          rows: next,
          order,
          selection: state.selection,
          mirrors: state.mirrors,
        });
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
      emit({ rows, order: kept, selection, mirrors: state.mirrors });
    },
    applyPresence(snapshot) {
      if (
        typeof snapshot.dispatcherSessionId !== "string" ||
        snapshot.dispatcherSessionId.length === 0
      ) {
        return; 
      }
      applyMirror(snapshot.dispatcherSessionId, {
        kind: "snapshot",
        snapshot,
      });
    },
    applySessionMirror(sessionId, value) {
      if (typeof sessionId !== "string" || sessionId.length === 0) return;
      if (value === null || value === undefined) {
        applyMirror(sessionId, { kind: "cleared" });
        return;
      }
      const snapshot = parseRosterSnapshot(value);
      applyMirror(
        sessionId,
        snapshot === null
          ? { kind: "unavailable" }
          : { kind: "snapshot", snapshot },
      );
    },
    markPresenceUnavailable(sessionId) {
      withRow(sessionId, (row) => ({ ...row, ...NO_PRESENCE_FIELDS }));
    },
    select(sessionId) {
      if (!state.rows.has(sessionId)) return; 
      if (isSelected(state, sessionId)) return; 
      emit({ ...state, selection: { kind: "session", sessionId } });
    },
  };

  





  function applyMirror(sessionId: string, mirror: ShellMirror): void {
    const mirrors = new Map(state.mirrors);
    mirrors.set(sessionId, mirror);
    const row = state.rows.get(sessionId);
    if (row === undefined) {
      emit({ ...state, mirrors });
      return;
    }
    const flag = mirrorFlag(mirror);
    const fields =
      mirror.kind === "snapshot"
        ? presenceFields(mirror.snapshot)
        : NO_PRESENCE_FIELDS;
    const rows = new Map(state.rows);
    rows.set(sessionId, {
      ...row,
      ...(flag !== undefined ? { dispatcher: flag } : {}),
      presence: fields.presence,
      waiting: fields.waiting,
      recentResult: fields.recentResult,
    });
    emit({ ...state, mirrors, rows });
  }
}

function isSelected(state: ShellState, sessionId: string): boolean {
  return (
    state.selection.kind === "session" &&
    state.selection.sessionId === sessionId
  );
}
