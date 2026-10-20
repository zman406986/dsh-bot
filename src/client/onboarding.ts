






















































import type { ShellMirror } from "./shell-store.js";







export function isOnboardingSeenRecord(value: unknown): boolean {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  return (value as { seen?: unknown }).seen === true;
}










export function isOnboardingSuppressed(
  seenValue: unknown,
  mirrors: ReadonlyMap<string, ShellMirror>,
): boolean {
  if (isOnboardingSeenRecord(seenValue)) return true;
  for (const mirror of mirrors.values()) {
    if (mirror.kind !== "cleared") return true;
  }
  return false;
}


export interface OnboardingBeat {
  readonly id: string;
  
  readonly titleKey: string;
  
  readonly bodyKey: string;
}








export const ONBOARDING_BEATS: readonly OnboardingBeat[] = [
  {
    id: "intro",
    titleKey: "shell.onboard.intro.title",
    bodyKey: "shell.onboard.intro.body",
  },
  {
    id: "background",
    titleKey: "shell.onboard.background.title",
    bodyKey: "shell.onboard.background.body",
  },
  {
    id: "tools",
    titleKey: "shell.onboard.tools.title",
    bodyKey: "shell.onboard.tools.body",
  },
  {
    id: "first",
    titleKey: "shell.onboard.first.title",
    bodyKey: "shell.onboard.first.body",
  },
  {
    id: "handoff",
    titleKey: "shell.onboard.handoff.title",
    bodyKey: "shell.onboard.handoff.body",
  },
];




export type OnboardingPhase = "beats" | "done";


export interface OnboardingBox {
  



  readonly seenValue: unknown;
  









  readonly buffering: boolean;
  
  readonly beatIndex: number;
  readonly phase: OnboardingPhase;
  




  readonly saveFailed: boolean;
  readonly version: number;
}







export interface OnboardingStore {
  
  getBox(): OnboardingBox;
  
  subscribe(listener: () => void): () => void;
  




  applySeenValue(value: unknown): void;
  





  applySnapshot(
    status: "loading" | "ready" | "unavailable",
    value: unknown,
  ): void;
  
  advance(): void;
  
  complete(): void;
  
  markSaveFailed(): void;
}

export function createOnboardingStore(): OnboardingStore {
  let seenValue: unknown = undefined;
  let buffering = false;
  let beatIndex = 0;
  let phase: OnboardingPhase = "beats";
  let saveFailed = false;
  let version = 0;
  let box: OnboardingBox = {
    seenValue,
    buffering,
    beatIndex,
    phase,
    saveFailed,
    version,
  };
  const listeners = new Set<() => void>();

  




  function publish(changed: boolean): void {
    if (!changed) return;
    version += 1;
    box = { seenValue, buffering, beatIndex, phase, saveFailed, version };
    for (const listener of [...listeners]) listener();
  }

  return {
    getBox() {
      return box;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    applySeenValue(value: unknown) {
      if (Object.is(value, seenValue)) return; 
      seenValue = value;
      publish(true);
    },
    applySnapshot(status, value) {
      if (status === "unavailable") {
        
        
        const seenChanged = !Object.is(seenValue, undefined);
        seenValue = undefined;
        const bufferingChanged = buffering;
        buffering = false;
        publish(seenChanged || bufferingChanged);
        return;
      }
      if (status === "loading" || value === undefined) {
        
        
        
        if (!buffering) {
          buffering = true;
          publish(true);
        }
        return;
      }
      
      
      
      const seenChanged = !Object.is(value, seenValue);
      seenValue = value;
      const bufferingChanged = buffering;
      buffering = false;
      publish(seenChanged || bufferingChanged);
    },
    advance() {
      if (phase !== "beats") return;
      const last = ONBOARDING_BEATS.length - 1;
      const next = Math.min(beatIndex + 1, last);
      if (next === beatIndex) return; 
      beatIndex = next;
      publish(true);
    },
    complete() {
      if (phase === "done") return; 
      phase = "done";
      publish(true);
    },
    markSaveFailed() {
      if (saveFailed) return;
      saveFailed = true;
      publish(true);
    },
  };
}


export type OnboardingPaneView =
  | {
      
      readonly kind: "settled";
      




      readonly saveFailed: boolean;
    }
  | {
      





      readonly kind: "pending";
    }
  | {
      readonly kind: "beats";
      readonly beatId: string;
      readonly titleKey: string;
      readonly bodyKey: string;
      
      readonly isLast: boolean;
      readonly stepCurrent: number;
      readonly stepTotal: number;
      
      readonly activeDot: number;
    };








export function describeOnboardingPane(
  box: Pick<
    OnboardingBox,
    "seenValue" | "buffering" | "beatIndex" | "phase" | "saveFailed"
  >,
  mirrors: ReadonlyMap<string, ShellMirror>,
): OnboardingPaneView {
  if (isOnboardingSuppressed(box.seenValue, mirrors) || box.phase === "done") {
    return {
      kind: "settled",
      saveFailed: box.phase === "done" && box.saveFailed,
    };
  }
  if (box.buffering) {
    return { kind: "pending" };
  }
  const index = Math.min(box.beatIndex, ONBOARDING_BEATS.length - 1);
  const beat = ONBOARDING_BEATS[index]!;
  return {
    kind: "beats",
    beatId: beat.id,
    titleKey: beat.titleKey,
    bodyKey: beat.bodyKey,
    isLast: index >= ONBOARDING_BEATS.length - 1,
    stepCurrent: index + 1,
    stepTotal: ONBOARDING_BEATS.length,
    activeDot: index,
  };
}
