




















import {
  ROSTER_SETTINGS_KEY,
  ROSTER_STALE_WINDOW_MS,
  isRosterSnapshotStale,
  parseRosterSnapshot,
  type RosterSnapshot,
} from "../core/roster-snapshot.js";
import type { WorkerStatus } from "../core/types.js";


export const ROSTER_STALE_RECHECK_MS = 10_000;


export type RosterPanelState =
  | { readonly kind: "channel-missing" }
  | { readonly kind: "waiting" }
  | { readonly kind: "invalid" }
  | { readonly kind: "snapshot"; readonly snapshot: RosterSnapshot };





export interface RosterStoreBox {
  readonly state: RosterPanelState;
  readonly version: number;
}

export interface RosterStore {
  
  getBox(): RosterStoreBox;
  
  set(next: RosterPanelState): void;
  




  applyChannelValue(value: unknown): void;
  
  refresh(): void;
  
  subscribe(listener: () => void): () => void;
}

export function createRosterStore(): RosterStore {
  let state: RosterPanelState = { kind: "waiting" };
  let version = 0;
  let box: RosterStoreBox = { state, version };
  const listeners = new Set<() => void>();

  function emit(next: RosterPanelState): void {
    state = next;
    version += 1;
    box = { state, version };
    for (const listener of [...listeners]) {
      listener();
    }
  }

  return {
    getBox() {
      return box;
    },
    set(next: RosterPanelState) {
      emit(next);
    },
    applyChannelValue(value: unknown) {
      if (typeof value !== "object" || value === null) {
        
        emit({ kind: "invalid" });
        return;
      }
      const roster = (value as Record<string, unknown>)[ROSTER_SETTINGS_KEY];
      if (roster === undefined) {
        
        
        return;
      }
      const snapshot = parseRosterSnapshot(roster);
      emit(
        snapshot === null
          ? { kind: "invalid" }
          : { kind: "snapshot", snapshot },
      );
    },
    refresh() {
      emit(state);
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}


export interface RosterRowView {
  readonly workerId: string;
  readonly title: string;
  
  readonly statusLabel: string;
  readonly todoId: string | null;
}


export type RosterPanelView =
  | { readonly kind: "unavailable" }
  | { readonly kind: "empty" }
  | { readonly kind: "rows"; readonly rows: readonly RosterRowView[] };





export function rosterStatusLabel(status: WorkerStatus): string {
  return status;
}






export function describeRosterPanel(
  state: RosterPanelState,
  nowMs: number,
  windowMs: number = ROSTER_STALE_WINDOW_MS,
): RosterPanelView {
  if (state.kind !== "snapshot") return { kind: "unavailable" };
  if (isRosterSnapshotStale(state.snapshot, nowMs, windowMs)) {
    return { kind: "unavailable" };
  }
  if (state.snapshot.workers.length === 0) return { kind: "empty" };
  return {
    kind: "rows",
    rows: state.snapshot.workers.map((worker) => ({
      workerId: worker.workerId,
      title: worker.title.length > 0 ? worker.title : worker.workerId,
      statusLabel: rosterStatusLabel(worker.status),
      todoId: worker.todoId,
    })),
  };
}
