







































import {
  ROSTER_STALE_WINDOW_MS,
  isRosterSnapshotStale,
  type RosterSnapshot,
} from "../core/roster-snapshot.js";
import { isTerminalStatus } from "../core/types.js";
import type { RosterPanelState } from "./roster-store.js";


export type CapsuleChipDot = "dormant" | "active" | "error";


export interface CapsuleChipView {
  
  readonly dot: CapsuleChipDot;
  



  readonly workerCount: number | null;
  





  readonly wakeCount: number | null;
}






export function describeCapsuleChip(
  state: RosterPanelState,
  nowMs: number,
  windowMs: number = ROSTER_STALE_WINDOW_MS,
): CapsuleChipView {
  if (state.kind === "waiting") {
    return { dot: "dormant", workerCount: null, wakeCount: null };
  }
  if (state.kind !== "snapshot") {
    
    return { dot: "error", workerCount: null, wakeCount: null };
  }
  if (isRosterSnapshotStale(state.snapshot, nowMs, windowMs)) {
    
    return { dot: "error", workerCount: null, wakeCount: null };
  }
  return {
    dot: "active",
    workerCount: state.snapshot.workers.length,
    wakeCount: countSettledUndelivered(state.snapshot),
  };
}







function countSettledUndelivered(snapshot: RosterSnapshot): number {
  return snapshot.workers.filter(
    (worker) => isTerminalStatus(worker.status) && !worker.delivered,
  ).length;
}


export interface CapsuleStoreBox {
  readonly expanded: boolean;
  readonly version: number;
}

export interface CapsuleStore {
  
  getBox(): CapsuleStoreBox;
  
  expand(): void;
  
  collapse(): void;
  
  toggle(): void;
  
  subscribe(listener: () => void): () => void;
}






export function createCapsuleStore(): CapsuleStore {
  let expanded = false;
  let version = 0;
  let box: CapsuleStoreBox = { expanded, version };
  const listeners = new Set<() => void>();

  function set(next: boolean): void {
    if (next === expanded) return;
    expanded = next;
    version += 1;
    box = { expanded, version };
    for (const listener of [...listeners]) {
      listener();
    }
  }

  return {
    getBox() {
      return box;
    },
    expand() {
      set(true);
    },
    collapse() {
      set(false);
    },
    toggle() {
      set(!expanded);
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}


export const CAPSULE_CHIP_OPEN_KEY = "capsule.chip.open";


export const CAPSULE_CHIP_WORKERS_KEY = "capsule.chip.workers";


export const CAPSULE_CHIP_WAKE_KEY = "capsule.chip.wake";


export const CAPSULE_COLLAPSE_KEY = "capsule.collapse";





export const CAPSULE_DOT_KEYS: Readonly<Record<CapsuleChipDot, string>> = {
  dormant: "capsule.dot.dormant",
  active: "capsule.dot.active",
  error: "capsule.dot.error",
};
