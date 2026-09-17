



























































































import {
  ROSTER_STALE_WINDOW_MS,
  isRosterSnapshotStale,
  type RosterSnapshot,
  type RosterSnapshotRecentResult,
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
  
  readonly deliverablesOpen: boolean;
  readonly version: number;
}

export interface CapsuleStore {
  
  getBox(): CapsuleStoreBox;
  
  expand(): void;
  
  collapse(): void;
  
  toggle(): void;
  
  toggleDeliverables(): void;
  
  subscribe(listener: () => void): () => void;
}






export function createCapsuleStore(): CapsuleStore {
  let expanded = false;
  let deliverablesOpen = false;
  let version = 0;
  let box: CapsuleStoreBox = { expanded, deliverablesOpen, version };
  const listeners = new Set<() => void>();

  function notify(): void {
    version += 1;
    box = { expanded, deliverablesOpen, version };
    for (const listener of [...listeners]) {
      listener();
    }
  }

  function set(next: boolean): void {
    if (next === expanded) return;
    expanded = next;
    notify();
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
    toggleDeliverables() {
      deliverablesOpen = !deliverablesOpen;
      notify();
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







export type CapsuleActivationIntent = "start" | "stop";


export type OnActivationIntent = (intent: CapsuleActivationIntent) => void;





export function noopOnActivationIntent(_intent: CapsuleActivationIntent): void {
  
}







export interface CapsuleActivationAffordance {
  readonly intent: CapsuleActivationIntent;
  readonly labelKey: string;
}







export type CapsuleActivationComposition =
  | "dormant"
  | "activated"
  | "unavailable";


export interface CapsuleActivationRowView {
  readonly composition: CapsuleActivationComposition;
  



  readonly stateKey: string;
  



  readonly affordance: CapsuleActivationAffordance | null;
}









export function describeCapsuleActivationRow(
  state: RosterPanelState,
  nowMs: number,
  windowMs: number = ROSTER_STALE_WINDOW_MS,
): CapsuleActivationRowView {
  if (state.kind === "waiting") {
    return {
      composition: "dormant",
      stateKey: CAPSULE_DOT_KEYS.dormant,
      affordance: { intent: "start", labelKey: CAPSULE_ACTIVATION_START_KEY },
    };
  }
  if (
    state.kind !== "snapshot" ||
    isRosterSnapshotStale(state.snapshot, nowMs, windowMs)
  ) {
    return {
      composition: "unavailable",
      stateKey: CAPSULE_DOT_KEYS.error,
      affordance: null,
    };
  }
  return {
    composition: "activated",
    stateKey: CAPSULE_DOT_KEYS.active,
    affordance: { intent: "stop", labelKey: CAPSULE_ACTIVATION_STOP_KEY },
  };
}







export function dispatchActivationIntent(
  affordance: CapsuleActivationAffordance,
  onActivationIntent: OnActivationIntent,
): void {
  onActivationIntent(affordance.intent);
}


export const CAPSULE_ACTIVATION_START_KEY = "capsule.activation.start";


export const CAPSULE_ACTIVATION_STOP_KEY = "capsule.activation.stop";


export const CAPSULE_ACTIVATION_PITCH_KEY = "capsule.activation.pitch";


export const CAPSULE_DELIVERABLES_LABEL_KEY = "capsule.deliverables.label";


export const CAPSULE_DELIVERABLES_COUNT_KEY = "capsule.deliverables.count";


export const CAPSULE_DELIVERABLES_EXPAND_KEY = "capsule.deliverables.expand";


export const CAPSULE_DELIVERABLES_COLLAPSE_KEY = "capsule.deliverables.collapse";









export const FLAG_SETTINGS_KEY = "enabled";


export const CAPSULE_FOOTER_FLAG_ON_KEY = "capsule.footer.flag.on";


export const CAPSULE_FOOTER_FLAG_OFF_KEY = "capsule.footer.flag.off";






export const CAPSULE_FOOTER_SETTINGS_HINT_KEY = "capsule.footer.settings-hint";







export interface CapsuleFooterView {
  readonly flagEnabled: boolean | null;
}






export function describeCapsuleFooter(channelValue: unknown): CapsuleFooterView {
  if (typeof channelValue !== "object" || channelValue === null) {
    return { flagEnabled: null };
  }
  const enabled = (channelValue as Record<string, unknown>)[FLAG_SETTINGS_KEY];
  return { flagEnabled: typeof enabled === "boolean" ? enabled : null };
}


export interface CapsuleFooterBox {
  readonly flagEnabled: boolean | null;
  readonly version: number;
}

export interface CapsuleFooterStore {
  
  getBox(): CapsuleFooterBox;
  





  applyChannelValue(value: unknown): void;
  
  subscribe(listener: () => void): () => void;
}






export function createCapsuleFooterStore(): CapsuleFooterStore {
  let flagEnabled: boolean | null = null;
  let version = 0;
  let box: CapsuleFooterBox = { flagEnabled, version };
  const listeners = new Set<() => void>();

  return {
    getBox() {
      return box;
    },
    applyChannelValue(value: unknown) {
      const view = describeCapsuleFooter(value);
      if (view.flagEnabled === null || view.flagEnabled === flagEnabled) return;
      flagEnabled = view.flagEnabled;
      version += 1;
      box = { flagEnabled, version };
      for (const listener of [...listeners]) {
        listener();
      }
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}












export interface CapsuleDeliverablesView {
  
  readonly visible: boolean;
  
  readonly count: number | null;
  
  readonly excerpt: RosterSnapshotRecentResult | null;
}






export function describeCapsuleDeliverables(
  state: RosterPanelState,
  nowMs: number,
  windowMs: number = ROSTER_STALE_WINDOW_MS,
): CapsuleDeliverablesView {
  if (
    state.kind !== "snapshot" ||
    isRosterSnapshotStale(state.snapshot, nowMs, windowMs)
  ) {
    return { visible: false, count: null, excerpt: null };
  }
  const count = countSettledUndelivered(state.snapshot);
  return {
    visible: count > 0,
    count,
    excerpt: count > 0 ? state.snapshot.recentResult ?? null : null,
  };
}
