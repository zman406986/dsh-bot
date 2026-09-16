






















import {
  ROSTER_SETTINGS_KEY,
  ROSTER_STALE_WINDOW_MS,
  isRosterSnapshotStale,
  parseRosterSnapshot,
  type RosterSnapshot,
  type RosterSnapshotBlocked,
} from "../core/roster-snapshot.js";
import { isTerminalStatus, type WorkerStatus } from "../core/types.js";
import type { AccessClass } from "../core/access-types.js";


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
  
  readonly visual: RosterStatusVisual;
  
  readonly todoId: string | null;
  
  readonly blocked: RosterSnapshotBlocked | null;
  



  readonly marker:
    | { readonly kind: "blocked"; readonly blocked: RosterSnapshotBlocked }
    | { readonly kind: "landed" }
    | null;
  
  readonly finished: boolean;
  
  readonly elapsedText: string;
  readonly toolCallCount: number;
}


export type RosterPanelView =
  | { readonly kind: "unavailable" }
  | { readonly kind: "loading" }
  | { readonly kind: "empty" }
  | { readonly kind: "rows"; readonly rows: readonly RosterRowView[] };





export function rosterStatusLabel(status: WorkerStatus): string {
  return status;
}






export type RosterStatusVisual =
  | "working"
  | "starting"
  | "done"
  | "failed"
  | "stopped";

export function rosterStatusVisual(status: WorkerStatus): RosterStatusVisual {
  switch (status) {
    case "running":
    case "steering":
      return "working";
    case "spawned":
      return "starting";
    case "completed":
      return "done";
    case "error":
      return "failed";
    case "aborted":
      return "stopped";
  }
}






export function formatTemplate(
  template: string,
  values: Readonly<Record<string, string>>,
): string {
  return template.replace(/\{([a-z]+)\}/g, (match, key: string) =>
    key in values ? (values[key] as string) : match,
  );
}





export function formatRosterElapsed(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const days = Math.floor(totalSeconds / 86_400);
  const hours = Math.floor((totalSeconds % 86_400) / 3_600);
  const minutes = Math.floor((totalSeconds % 3_600) / 60);
  const seconds = totalSeconds % 60;
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  if (minutes > 0) return `${minutes}m ${seconds}s`;
  return `${seconds}s`;
}







export function describeRosterPanel(
  state: RosterPanelState,
  nowMs: number,
  windowMs: number = ROSTER_STALE_WINDOW_MS,
): RosterPanelView {
  if (state.kind === "waiting") return { kind: "loading" };
  if (state.kind !== "snapshot") return { kind: "unavailable" };
  if (isRosterSnapshotStale(state.snapshot, nowMs, windowMs)) {
    return { kind: "unavailable" };
  }
  if (state.snapshot.workers.length === 0) return { kind: "empty" };
  return {
    kind: "rows",
    rows: state.snapshot.workers.map((worker) => {
      const finished = isTerminalStatus(worker.status);
      const landed = finished && !worker.delivered;
      return {
        workerId: worker.workerId,
        title: worker.title.length > 0 ? worker.title : worker.workerId,
        statusLabel: rosterStatusLabel(worker.status),
        visual: rosterStatusVisual(worker.status),
        todoId: worker.todoId,
        blocked: worker.blocked,
        marker:
          worker.blocked !== null
            ? { kind: "blocked", blocked: worker.blocked }
            : landed
              ? { kind: "landed" }
              : null,
        finished,
        elapsedText: formatRosterElapsed(nowMs - worker.startedAtMs),
        toolCallCount: worker.toolCallCount,
      };
    }),
  };
}






export function rosterBlockedKey(accessClass: AccessClass): string {
  return `roster.blocked.${accessClass}`;
}
