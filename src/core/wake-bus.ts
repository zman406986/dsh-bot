import type {
  AccessNotice,
  AccessRequestNotice,
} from "./access-types.js";
import type { AgentMessageWakeOrigin, PeerNotice } from "./peer-types.js";
import type { TerminalWorkerStatus } from "./types.js";







export type WakeSource =
  | "user"
  | "worker-settled"
  | "worker-access-request"
  | "peer"
  | "timer"
  | "external-event";


export const WAKE_SOURCES: readonly WakeSource[] = [
  "user",
  "worker-settled",
  "worker-access-request",
  "peer",
  "timer",
  "external-event",
] as const;






export type TurnOwner = "user" | "peer" | "worker-settled";


export interface SettledWorkerNotice {
  readonly workerId: string;
  readonly status: TerminalWorkerStatus;
  readonly title: string;
  readonly resultText: string;
}







export interface ExternalJobNotice {
  readonly jobId: string;
  readonly promptText: string;
  readonly jobDir: string;
}







export type { AgentMessageWakeOrigin };


export interface WakeEvent {
  readonly sessionId: string;
  readonly source: WakeSource;
  readonly settledWorkers: readonly SettledWorkerNotice[];
  
  readonly accessRequests?: readonly AccessRequestNotice[];
  
  readonly accessNotices?: readonly AccessNotice[];
  



  readonly peerMessages?: readonly PeerNotice[];
  




  readonly messageOrigin?: AgentMessageWakeOrigin;
  



  readonly externalJobs?: readonly ExternalJobNotice[];
}

export interface EnqueueSettledInput {
  parentSessionId: string;
  workerId: string;
  status: TerminalWorkerStatus;
  title: string;
  resultText: string;
}

export interface EnqueueAccessRequestInput {
  parentSessionId: string;
  workerId: string;
  requestId: string;
  title: string;
  body: AccessRequestNotice["body"];
}

export interface EnqueueAccessNoticeInput {
  parentSessionId: string;
  notice: AccessNotice;
}

export interface EnqueuePeerInput {
  readonly sessionId: string;
  readonly notice: PeerNotice;
  
  readonly effectivePriority: boolean;
}

export interface EnqueueExternalJobInput {
  readonly sessionId: string;
  readonly job: ExternalJobNotice;
}



























export interface WakeBus {
  
  enqueueWorkerSettled(input: EnqueueSettledInput): void;
  
  enqueueAccessRequest(input: EnqueueAccessRequestInput): void;
  
  enqueueAccessNotice(input: EnqueueAccessNoticeInput): void;
  




  enqueuePeer(input: EnqueuePeerInput): void;
  





  enqueueExternalJob(input: EnqueueExternalJobInput): void;
  
  enqueueUserWake(sessionId: string): void;
  






  enqueueDeliveryRedrive(sessionId: string): void;
  




  noteTurnStarted(sessionId: string, owner?: TurnOwner): void;
  
  noteTurnEnded(sessionId: string): void;
  





  dispose(): void;
  
  drain(sessionId: string): WakeEvent | undefined;
  
  peek(sessionId: string): WakeEvent | undefined;
  
  isBusy(sessionId: string): boolean;
  
  getTurnOwner(sessionId: string): TurnOwner | null;
}

interface SessionWakeState {
  busy: boolean;
  
  currentTurn: TurnOwner | null;
  



  pendingOwner: TurnOwner | null;
  
  pending: SettledWorkerNotice[];
  
  pendingAccessRequests: AccessRequestNotice[];
  
  pendingAccessNotices: AccessNotice[];
  
  priorityPeers: PeerNotice[];
  
  normalPeers: PeerNotice[];
  
  pendingExternalJobs: ExternalJobNotice[];
  
  ready: WakeEvent | null;
  




  pendingRedrive: boolean;
  




  coalescing: { cancel: () => void; dueAtMs: number } | null;
}

export interface WakeBusDegradedInfo {
  
  readonly consecutiveFailures: number;
  
  readonly lastError: unknown;
}

export interface WakeBusOptions {
  





  onDeliver: (sessionId: string, origin?: AgentMessageWakeOrigin) => void;
  




  onInterrupt?: (sessionId: string) => void;
  
  onDrain?: (event: WakeEvent) => void;
  








  coalesceWindowMs?: number;
  
  now?: () => number;
  




  schedule?: (fn: () => void, ms: number) => () => void;
  





  coalesceFailBudget?: number;
  
  onDegraded?: (info: WakeBusDegradedInfo) => void;
}


export const DEFAULT_COALESCE_FAIL_BUDGET = 3;

function isBackground(source: WakeSource): boolean {
  return (
    source === "worker-settled" ||
    source === "worker-access-request" ||
    
    
    source === "external-event"
  );
}







function canJoinBackground(source: WakeSource): boolean {
  return isBackground(source) || source === "timer";
}

function isNonUser(source: WakeSource): boolean {
  return isBackground(source) || source === "peer";
}

function sourceFor(
  settled: readonly SettledWorkerNotice[],
  accessRequests: readonly AccessRequestNotice[],
  accessNotices: readonly AccessNotice[],
  externalJobs: readonly ExternalJobNotice[],
): WakeSource {
  if (settled.length > 0) return "worker-settled";
  if (accessRequests.length > 0 || accessNotices.length > 0) {
    return "worker-access-request";
  }
  if (externalJobs.length > 0) return "external-event";
  return "worker-settled";
}

function ownerForSource(source: WakeSource): TurnOwner {
  if (source === "peer") return "peer";
  if (source === "user") return "user";
  return "worker-settled";
}

function defaultSchedule(fn: () => void, ms: number): () => void {
  const handle = setTimeout(fn, ms);
  return () => clearTimeout(handle);
}

export function createWakeBus(options: WakeBusOptions): WakeBus {
  const { onDeliver, onInterrupt, onDrain } = options;
  const coalesceWindowMs = options.coalesceWindowMs ?? 0;
  const now = options.now ?? Date.now;
  const schedule = options.schedule ?? defaultSchedule;
  const coalesceFailBudget =
    options.coalesceFailBudget ?? DEFAULT_COALESCE_FAIL_BUDGET;
  const onDegraded = options.onDegraded;
  const sessions = new Map<string, SessionWakeState>();
  




  let generation = 0;
  



  let degraded = false;
  let coalesceFailures = 0;

  function ensure(sessionId: string): SessionWakeState {
    let state = sessions.get(sessionId);
    if (state === undefined) {
      state = {
        busy: false,
        currentTurn: null,
        pendingOwner: null,
        pending: [],
        pendingAccessRequests: [],
        pendingAccessNotices: [],
        priorityPeers: [],
        normalPeers: [],
        pendingExternalJobs: [],
        ready: null,
        pendingRedrive: false,
        coalescing: null,
      };
      sessions.set(sessionId, state);
    }
    return state;
  }

  
  function coalescingActive(): boolean {
    return !degraded && coalesceWindowMs > 0;
  }

  




  function scheduleCoalescedDrain(
    sessionId: string,
    state: SessionWakeState,
  ): void {
    if (state.coalescing !== null) return;
    const gen = generation;
    const dueAtMs = now() + coalesceWindowMs;
    const cancel = schedule(() => {
      
      if (gen !== generation) return;
      const current = sessions.get(sessionId);
      if (current === undefined || current.coalescing === null) return;
      current.coalescing = null;
      
      if (current.busy) return;
      runCoalescedDrain(sessionId, current);
    }, coalesceWindowMs);
    state.coalescing = { cancel, dueAtMs };
  }

  
  function cancelCoalescedDrain(state: SessionWakeState): void {
    const pending = state.coalescing;
    if (pending === null) return;
    state.coalescing = null;
    pending.cancel();
  }

  






  function runCoalescedDrain(sessionId: string, state: SessionWakeState): void {
    try {
      tryFlush(sessionId, state);
      coalesceFailures = 0;
    } catch (error) {
      coalesceFailures += 1;
      if (degraded) return;
      if (coalesceFailures >= coalesceFailBudget) {
        degraded = true;
        onDegraded?.({
          consecutiveFailures: coalesceFailures,
          lastError: error,
        });
      }
    }
  }

  
  function coalesceOrFlush(sessionId: string, state: SessionWakeState): void {
    if (coalescingActive()) {
      scheduleCoalescedDrain(sessionId, state);
    } else {
      flushBackground(sessionId, state);
    }
  }

  
  function flushBackground(sessionId: string, state: SessionWakeState): void {
    const hasPending =
      state.pending.length > 0 ||
      state.pendingAccessRequests.length > 0 ||
      state.pendingAccessNotices.length > 0 ||
      state.pendingExternalJobs.length > 0;
    if (!hasPending) return;
    const settledWorkers = state.pending;
    const accessRequests = state.pendingAccessRequests;
    const accessNotices = state.pendingAccessNotices;
    const externalJobs = state.pendingExternalJobs;
    state.pending = [];
    state.pendingAccessRequests = [];
    state.pendingAccessNotices = [];
    state.pendingExternalJobs = [];
    const source = sourceFor(
      settledWorkers,
      accessRequests,
      accessNotices,
      externalJobs,
    );
    state.ready = {
      sessionId,
      source,
      settledWorkers,
      accessRequests,
      accessNotices,
      externalJobs,
    };
    
    
    state.pendingRedrive = false;
    state.pendingOwner = ownerForSource(source);
    onDeliver(sessionId);
  }

  

















  function makePeerWake(
    sessionId: string,
    peerMessages: readonly PeerNotice[],
  ): WakeEvent {
    const opener = peerMessages[0];
    return {
      sessionId,
      source: "peer",
      settledWorkers: [],
      accessRequests: [],
      accessNotices: [],
      peerMessages,
      ...(opener !== undefined
        ? {
            messageOrigin: {
              kind: "agent-message" as const,
              form: "relay" as const,
              senderSessionId: opener.fromAgentId,
            },
          }
        : {}),
    };
  }

  



  function tryFlush(sessionId: string, state: SessionWakeState): void {
    if (state.ready !== null) return;
    if (state.priorityPeers.length > 0) {
      const peerMessages = state.priorityPeers;
      state.priorityPeers = [];
      const wake = makePeerWake(sessionId, peerMessages);
      state.ready = wake;
      state.pendingOwner = "peer";
      onDeliver(sessionId, wake.messageOrigin);
      return;
    }
    if (state.normalPeers.length > 0) {
      const peerMessages = state.normalPeers;
      state.normalPeers = [];
      const wake = makePeerWake(sessionId, peerMessages);
      state.ready = wake;
      state.pendingOwner = "peer";
      onDeliver(sessionId, wake.messageOrigin);
      return;
    }
    
    
    flushBackground(sessionId, state);
    if (state.ready !== null) return;
    if (state.pendingRedrive) {
      state.pendingRedrive = false;
      state.ready = {
        sessionId,
        source: "timer",
        settledWorkers: [],
        accessRequests: [],
        accessNotices: [],
      };
      state.pendingOwner = "worker-settled";
      onDeliver(sessionId);
    }
  }

  




  function reclaimReadyNonUser(state: SessionWakeState): void {
    if (state.ready === null || state.ready.source === "user") return;
    if (state.ready.source === "peer") {
      const msgs = state.ready.peerMessages ?? [];
      const toPriority: PeerNotice[] = [];
      const toNormal: PeerNotice[] = [];
      for (const msg of msgs) {
        if (msg.priority) toPriority.push(msg);
        else toNormal.push(msg);
      }
      state.priorityPeers.unshift(...toPriority);
      state.normalPeers.unshift(...toNormal);
    } else if (state.ready.source === "timer") {
      
      
      
      state.pendingRedrive = true;
    } else if (state.ready.source === "external-event") {
      
      
      state.pendingExternalJobs.unshift(
        ...(state.ready.externalJobs ?? []),
      );
    } else {
      state.pending.unshift(...state.ready.settledWorkers);
      state.pendingAccessRequests.unshift(
        ...(state.ready.accessRequests ?? []),
      );
      state.pendingAccessNotices.unshift(...(state.ready.accessNotices ?? []));
    }
    state.ready = null;
  }

  



  function becomeReadyPriorityPeer(
    sessionId: string,
    state: SessionWakeState,
    notice: PeerNotice,
  ): void {
    reclaimReadyNonUser(state);
    const peerMessages = [notice, ...state.priorityPeers];
    state.priorityPeers = [];
    state.ready = makePeerWake(sessionId, peerMessages);
    state.pendingOwner = "peer";
  }

  return {
    enqueueWorkerSettled(input: EnqueueSettledInput): void {
      const state = ensure(input.parentSessionId);
      const notice: SettledWorkerNotice = {
        workerId: input.workerId,
        status: input.status,
        title: input.title,
        resultText: input.resultText,
      };
      
      
      
      if (state.ready !== null && canJoinBackground(state.ready.source)) {
        state.ready = {
          ...state.ready,
          settledWorkers: [...state.ready.settledWorkers, notice],
          source: "worker-settled",
        };
        return;
      }
      state.pending.push(notice);
      
      
      
      if (!state.busy && state.ready === null) {
        coalesceOrFlush(input.parentSessionId, state);
      }
    },

    enqueueAccessRequest(input: EnqueueAccessRequestInput): void {
      const state = ensure(input.parentSessionId);
      const notice: AccessRequestNotice = {
        workerId: input.workerId,
        requestId: input.requestId,
        title: input.title,
        body: input.body,
      };
      if (state.ready !== null && canJoinBackground(state.ready.source)) {
        const existing = state.ready.accessRequests ?? [];
        state.ready = {
          ...state.ready,
          accessRequests: [...existing, notice],
          source:
            state.ready.settledWorkers.length > 0
              ? state.ready.source
              : "worker-access-request",
        };
        return;
      }
      state.pendingAccessRequests.push(notice);
      if (!state.busy && state.ready === null) {
        coalesceOrFlush(input.parentSessionId, state);
      }
    },

    enqueueAccessNotice(input: EnqueueAccessNoticeInput): void {
      const state = ensure(input.parentSessionId);
      if (state.ready !== null && canJoinBackground(state.ready.source)) {
        const existing = state.ready.accessNotices ?? [];
        state.ready = {
          ...state.ready,
          accessNotices: [...existing, input.notice],
        };
        return;
      }
      state.pendingAccessNotices.push(input.notice);
      if (!state.busy && state.ready === null) {
        coalesceOrFlush(input.parentSessionId, state);
      }
    },

    enqueuePeer(input: EnqueuePeerInput): void {
      const state = ensure(input.sessionId);
      const { notice, effectivePriority } = input;

      
      const turnIsUser =
        state.busy &&
        (state.currentTurn === null || state.currentTurn === "user");

      if (turnIsUser) {
        if (effectivePriority) state.priorityPeers.push(notice);
        else state.normalPeers.push(notice);
        return;
      }

      
      if (
        state.busy &&
        (state.currentTurn === "worker-settled" ||
          state.currentTurn === "peer")
      ) {
        if (effectivePriority) {
          becomeReadyPriorityPeer(input.sessionId, state, notice);
          onInterrupt?.(input.sessionId);
          onDeliver(input.sessionId, state.ready?.messageOrigin);
        } else {
          state.normalPeers.push(notice);
        }
        return;
      }

      
      if (state.ready !== null && state.ready.source === "user") {
        if (effectivePriority) state.priorityPeers.push(notice);
        else state.normalPeers.push(notice);
        return;
      }

      
      if (state.ready !== null) {
        if (effectivePriority) {
          becomeReadyPriorityPeer(input.sessionId, state, notice);
          
          
          onDeliver(input.sessionId, state.ready?.messageOrigin);
        } else {
          
          state.normalPeers.push(notice);
        }
        return;
      }

      
      
      if (effectivePriority) state.priorityPeers.push(notice);
      else state.normalPeers.push(notice);
      if (coalescingActive()) {
        scheduleCoalescedDrain(input.sessionId, state);
      } else {
        tryFlush(input.sessionId, state);
      }
    },

    enqueueExternalJob(input: EnqueueExternalJobInput): void {
      const state = ensure(input.sessionId);
      
      
      if (state.ready !== null && canJoinBackground(state.ready.source)) {
        state.ready = {
          ...state.ready,
          externalJobs: [...(state.ready.externalJobs ?? []), input.job],
          
          
          
          source:
            state.ready.settledWorkers.length > 0 ||
            (state.ready.accessRequests ?? []).length > 0 ||
            (state.ready.accessNotices ?? []).length > 0
              ? state.ready.source
              : "external-event",
        };
        return;
      }
      state.pendingExternalJobs.push(input.job);
      
      
      
      if (!state.busy && state.ready === null) {
        coalesceOrFlush(input.sessionId, state);
      }
    },

    enqueueUserWake(sessionId: string): void {
      const state = ensure(sessionId);
      
      
      
      
      if (state.coalescing !== null) {
        cancelCoalescedDrain(state);
        if (!state.busy && state.ready === null) {
          runCoalescedDrain(sessionId, state);
        }
      }
      
      reclaimReadyNonUser(state);
      
      state.ready = {
        sessionId,
        source: "user",
        settledWorkers: [],
        accessRequests: [],
        accessNotices: [],
      };
      state.pendingOwner = "user";
    },

    enqueueDeliveryRedrive(sessionId: string): void {
      const state = ensure(sessionId);
      
      
      if (state.busy) {
        state.pendingRedrive = true;
        return;
      }
      
      
      
      if (state.coalescing !== null) {
        state.pendingRedrive = true;
        return;
      }
      if (state.ready !== null) {
        
        
        
        state.pendingRedrive = !isBackground(state.ready.source);
        return;
      }
      state.ready = {
        sessionId,
        source: "timer",
        settledWorkers: [],
        accessRequests: [],
        accessNotices: [],
      };
      state.pendingOwner = "worker-settled";
      onDeliver(sessionId);
    },

    noteTurnStarted(sessionId: string, owner?: TurnOwner): void {
      const state = ensure(sessionId);
      state.busy = true;
      
      
      
      cancelCoalescedDrain(state);
      
      
      state.currentTurn = owner ?? state.pendingOwner ?? "user";
      state.pendingOwner = null;
    },

    noteTurnEnded(sessionId: string): void {
      const state = ensure(sessionId);
      state.busy = false;
      state.currentTurn = null;
      
      if (state.ready !== null && state.ready.source === "user") {
        return;
      }
      if (state.ready === null) {
        tryFlush(sessionId, state);
      }
    },

    dispose(): void {
      
      
      
      generation += 1;
      for (const state of sessions.values()) {
        cancelCoalescedDrain(state);
      }
    },

    drain(sessionId: string): WakeEvent | undefined {
      const state = sessions.get(sessionId);
      if (state === undefined || state.ready === null) return undefined;
      const event = state.ready;
      state.ready = null;
      onDrain?.(event);
      return event;
    },

    peek(sessionId: string): WakeEvent | undefined {
      return sessions.get(sessionId)?.ready ?? undefined;
    },

    isBusy(sessionId: string): boolean {
      return sessions.get(sessionId)?.busy ?? false;
    },

    getTurnOwner(sessionId: string): TurnOwner | null {
      return sessions.get(sessionId)?.currentTurn ?? null;
    },
  };
}
