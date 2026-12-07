import type { AgentMessageWakeOrigin, PeerNotice } from "./peer-types.js";
import type { TerminalWorkerStatus } from "./types.js";








export type WakeSource =
  | "user"
  | "worker-settled"
  | "peer"
  | "timer"
  | "external-event";


export const WAKE_SOURCES: readonly WakeSource[] = [
  "user",
  "worker-settled",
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
  
  readonly enqueuedAtMs?: number;
  
  readonly origin?: string;
}







export type { AgentMessageWakeOrigin };


export interface WakeEvent {
  readonly sessionId: string;
  readonly source: WakeSource;
  readonly settledWorkers: readonly SettledWorkerNotice[];
  



  readonly peerMessages?: readonly PeerNotice[];
  




  readonly messageOrigin?: AgentMessageWakeOrigin;
  



  readonly externalJobs?: readonly ExternalJobNotice[];
  







  readonly deliveryRedrive?: boolean;
}

export interface EnqueueSettledInput {
  parentSessionId: string;
  workerId: string;
  status: TerminalWorkerStatus;
  title: string;
  resultText: string;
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
  




  enqueuePeer(input: EnqueuePeerInput): void;
  





  enqueueExternalJob(input: EnqueueExternalJobInput): void;
  
  enqueueUserWake(sessionId: string): void;
  






  enqueueDeliveryRedrive(sessionId: string): void;
  




  noteTurnStarted(sessionId: string, owner?: TurnOwner): void;
  
  noteTurnEnded(sessionId: string): void;
  










  cancelTurn(sessionId: string): void;
  





  dispose(): void;
  
  drain(sessionId: string): WakeEvent | undefined;
  
  peek(sessionId: string): WakeEvent | undefined;
  








  peekPending(sessionId: string): WakeEvent | undefined;
  





  dropSettledWorker(sessionId: string, workerId: string): boolean;
  






  dropPendingRedrive(sessionId: string): boolean;
  
  isBusy(sessionId: string): boolean;
  
  getTurnOwner(sessionId: string): TurnOwner | null;
}

interface SessionWakeState {
  busy: boolean;
  
  currentTurn: TurnOwner | null;
  



  pendingOwner: TurnOwner | null;
  
  pending: SettledWorkerNotice[];
  
  priorityPeers: PeerNotice[];
  
  normalPeers: PeerNotice[];
  
  pendingExternalJobs: ExternalJobNotice[];
  
  ready: WakeEvent | null;
  





  deliveryFailed: boolean;
  






  readyVersion: number;
  
  deliveryInFlightVersion: number | null;
  




  pendingRedrive: boolean;
  





  coalescing: { cancel: () => void } | null;
}

export interface WakeBusDegradedInfo {
  
  readonly consecutiveFailures: number;
  
  readonly lastError: unknown;
}

export interface WakeBusOptions {
  










  onDeliver: (
    sessionId: string,
    origin?: AgentMessageWakeOrigin,
  ) => void | Promise<void>;
  




  onInterrupt?: (sessionId: string) => void | Promise<void>;
  
  onDrain?: (event: WakeEvent) => void;
  








  coalesceWindowMs?: number;
  




  schedule?: (fn: () => void, ms: number) => () => void;
  





  coalesceFailBudget?: number;
  






  onDegraded?: (info: WakeBusDegradedInfo) => void;
}


export const DEFAULT_COALESCE_FAIL_BUDGET = 3;

function isBackground(source: WakeSource): boolean {
  return (
    source === "worker-settled" ||
    
    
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
  externalJobs: readonly ExternalJobNotice[],
): WakeSource {
  if (settled.length > 0) return "worker-settled";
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
        priorityPeers: [],
        normalPeers: [],
        pendingExternalJobs: [],
        ready: null,
        deliveryFailed: false,
        readyVersion: 0,
        deliveryInFlightVersion: null,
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
    const cancel = schedule(() => {
      
      if (gen !== generation) return;
      const current = sessions.get(sessionId);
      if (current === undefined || current.coalescing === null) return;
      current.coalescing = null;
      
      if (current.busy) return;
      runCoalescedDrain(sessionId, current);
    }, coalesceWindowMs);
    state.coalescing = { cancel };
  }

  
  function cancelCoalescedDrain(state: SessionWakeState): void {
    const pending = state.coalescing;
    if (pending === null) return;
    state.coalescing = null;
    pending.cancel();
  }

  









  function reportDeliveryFailure(error: unknown): void {
    coalesceFailures += 1;
    if (degraded) return;
    if (coalesceFailures >= coalesceFailBudget) {
      degraded = true;
      if (onDegraded === undefined) return;
      try {
        const result: unknown = onDegraded({
          consecutiveFailures: coalesceFailures,
          lastError: error,
        });
        if (result !== undefined) {
          void Promise.resolve(result).catch(() => {
            
          });
        }
      } catch {
        
      }
    }
  }

  










  function invokeDelivery(
    run: () => void | Promise<void>,
    onOutcome?: (ok: boolean) => void,
  ): void {
    let result: void | Promise<void>;
    try {
      result = run();
    } catch (error) {
      reportDeliveryFailure(error);
      onOutcome?.(false);
      return;
    }
    if (result === undefined) {
      
      coalesceFailures = 0;
      onOutcome?.(true);
      return;
    }
    void Promise.resolve(result).then(
      () => {
        coalesceFailures = 0;
        onOutcome?.(true);
      },
      (error: unknown) => {
        reportDeliveryFailure(error);
        onOutcome?.(false);
      },
    );
  }

  






  function invokeInterrupt(sessionId: string): void {
    if (onInterrupt === undefined) return;
    let result: void | Promise<void>;
    try {
      result = onInterrupt(sessionId);
    } catch {
      return;
    }
    if (result !== undefined) {
      void Promise.resolve(result).catch(() => {
        
        
      });
    }
  }

  




  function setReady(state: SessionWakeState, wake: WakeEvent | null): void {
    state.ready = wake;
    state.readyVersion += 1;
    state.deliveryFailed = false;
    state.deliveryInFlightVersion = null;
  }

  






  function notifyReady(
    sessionId: string,
    state: SessionWakeState,
    origin?: AgentMessageWakeOrigin,
  ): void {
    if (state.ready === null) return;
    const version = state.readyVersion;
    if (state.deliveryInFlightVersion === version) return;
    state.deliveryInFlightVersion = version;
    state.deliveryFailed = false;
    invokeDelivery(
      () => onDeliver(sessionId, origin),
      (ok) => {
        if (state.deliveryInFlightVersion === version) {
          state.deliveryInFlightVersion = null;
        }
        if (state.readyVersion !== version || state.ready === null) return;
        state.deliveryFailed = !ok;
      },
    );
  }

  
  function retryFailedDelivery(
    sessionId: string,
    state: SessionWakeState,
  ): void {
    if (!state.deliveryFailed || state.ready === null) return;
    if (state.ready.source === "user") {
      
      state.deliveryFailed = false;
      return;
    }
    notifyReady(sessionId, state, state.ready.messageOrigin);
  }

  






  function runCoalescedDrain(sessionId: string, state: SessionWakeState): void {
    
    
    try {
      tryFlush(sessionId, state);
    } catch (error) {
      reportDeliveryFailure(error);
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
      state.pending.length > 0 || state.pendingExternalJobs.length > 0;
    if (!hasPending) return;
    const settledWorkers = state.pending;
    const externalJobs = state.pendingExternalJobs;
    state.pending = [];
    state.pendingExternalJobs = [];
    const source = sourceFor(settledWorkers, externalJobs);
    
    
    
    const subsumesRedrive = state.pendingRedrive;
    setReady(state, {
      sessionId,
      source,
      settledWorkers,
      externalJobs,
      ...(subsumesRedrive ? { deliveryRedrive: true } : {}),
    });
    
    
    state.pendingRedrive = false;
    state.pendingOwner = ownerForSource(source);
    notifyReady(sessionId, state);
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
      setReady(state, wake);
      state.pendingOwner = "peer";
      notifyReady(sessionId, state, wake.messageOrigin);
      return;
    }
    if (state.normalPeers.length > 0) {
      const peerMessages = state.normalPeers;
      state.normalPeers = [];
      const wake = makePeerWake(sessionId, peerMessages);
      setReady(state, wake);
      state.pendingOwner = "peer";
      notifyReady(sessionId, state, wake.messageOrigin);
      return;
    }
    
    
    flushBackground(sessionId, state);
    if (state.ready !== null) return;
    if (state.pendingRedrive) {
      state.pendingRedrive = false;
      setReady(state, {
        sessionId,
        source: "timer",
        settledWorkers: [],
        
        deliveryRedrive: true,
      });
      state.pendingOwner = "worker-settled";
      notifyReady(sessionId, state);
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
    } else {
      state.pending.unshift(...state.ready.settledWorkers);
    }
    
    
    
    
    state.pendingExternalJobs.unshift(
      ...(state.ready.externalJobs ?? []),
    );
    
    
    
    if (state.ready.deliveryRedrive === true) {
      state.pendingRedrive = true;
    }
    
    
    
    setReady(state, null);
  }

  



  function becomeReadyPriorityPeer(
    sessionId: string,
    state: SessionWakeState,
    notice: PeerNotice,
  ): void {
    reclaimReadyNonUser(state);
    const peerMessages = [notice, ...state.priorityPeers];
    state.priorityPeers = [];
    setReady(state, makePeerWake(sessionId, peerMessages));
    state.pendingOwner = "peer";
  }

  






  function replaceQueuedSettled(
    state: SessionWakeState,
    notice: SettledWorkerNotice,
  ): "pending" | "ready" | null {
    const queued = state.pending.findIndex(
      (n) => n.workerId === notice.workerId,
    );
    if (queued !== -1) {
      state.pending[queued] = notice;
      return "pending";
    }
    const ready = state.ready;
    if (ready !== null && canJoinBackground(ready.source)) {
      const existing = ready.settledWorkers.findIndex(
        (n) => n.workerId === notice.workerId,
      );
      if (existing !== -1) {
        state.ready = {
          ...ready,
          settledWorkers: ready.settledWorkers.map((n, index) =>
            index === existing ? notice : n,
          ),
        };
        return "ready";
      }
    }
    return null;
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
      
      
      const replaced = replaceQueuedSettled(state, notice);
      if (replaced === "pending") return;
      if (replaced === "ready") {
        retryFailedDelivery(input.parentSessionId, state);
        return;
      }
      
      
      
      if (state.ready !== null && canJoinBackground(state.ready.source)) {
        state.ready = {
          ...state.ready,
          settledWorkers: [...state.ready.settledWorkers, notice],
          source: "worker-settled",
        };
        
        
        
        retryFailedDelivery(input.parentSessionId, state);
        return;
      }
      state.pending.push(notice);
      
      
      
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
          invokeInterrupt(input.sessionId);
          notifyReady(
            input.sessionId,
            state,
            state.ready?.messageOrigin,
          );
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
          
          
          notifyReady(
            input.sessionId,
            state,
            state.ready?.messageOrigin,
          );
        } else if (state.ready.source === "peer") {
          
          
          
          
          
          state.ready = {
            ...state.ready,
            peerMessages: [...(state.ready.peerMessages ?? []), notice],
          };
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
            state.ready.settledWorkers.length > 0
              ? state.ready.source
              : "external-event",
        };
        
        
        retryFailedDelivery(input.sessionId, state);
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
      
      setReady(state, {
        sessionId,
        source: "user",
        settledWorkers: [],
      });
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
        if (isBackground(state.ready.source)) {
          
          
          
          state.ready = { ...state.ready, deliveryRedrive: true };
        }
        
        
        
        retryFailedDelivery(sessionId, state);
        return;
      }
      setReady(state, {
        sessionId,
        source: "timer",
        settledWorkers: [],
        
        deliveryRedrive: true,
      });
      state.pendingOwner = "worker-settled";
      notifyReady(sessionId, state);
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
        return;
      }
      
      
      
      
      retryFailedDelivery(sessionId, state);
    },

    cancelTurn(sessionId: string): void {
      const state = sessions.get(sessionId);
      
      
      if (state === undefined) return;
      state.busy = false;
      state.currentTurn = null;
      state.pendingOwner = null;
      state.pendingRedrive = false;
      
      
      
      cancelCoalescedDrain(state);
      
      
      
      setReady(state, null);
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
      
      
      setReady(state, null);
      onDrain?.(event);
      return event;
    },

    peek(sessionId: string): WakeEvent | undefined {
      return sessions.get(sessionId)?.ready ?? undefined;
    },

    peekPending(sessionId: string): WakeEvent | undefined {
      const state = sessions.get(sessionId);
      if (state === undefined) return undefined;
      const ready = state.ready;
      
      
      const readyBackground = ready !== null && canJoinBackground(ready.source);
      const settledWorkers = [
        ...(readyBackground ? ready.settledWorkers : []),
        ...state.pending,
      ];
      const externalJobs = [
        ...(readyBackground ? (ready.externalJobs ?? []) : []),
        ...state.pendingExternalJobs,
      ];
      
      
      if (
        readyBackground &&
        settledWorkers.length === 0 &&
        externalJobs.length === 0
      ) {
        return ready;
      }
      if (settledWorkers.length === 0 && externalJobs.length === 0) {
        return undefined;
      }
      return {
        sessionId,
        source: sourceFor(settledWorkers, externalJobs),
        settledWorkers,
        externalJobs,
        ...((readyBackground && ready.deliveryRedrive === true) ||
        state.pendingRedrive
          ? { deliveryRedrive: true }
          : {}),
      };
    },

    dropSettledWorker(sessionId: string, workerId: string): boolean {
      const state = sessions.get(sessionId);
      if (state === undefined) return false;
      const before = state.pending.length;
      state.pending = state.pending.filter(
        (notice) => notice.workerId !== workerId,
      );
      let dropped = state.pending.length !== before;

      const ready = state.ready;
      if (ready !== null && canJoinBackground(ready.source)) {
        const kept = ready.settledWorkers.filter(
          (notice) => notice.workerId !== workerId,
        );
        if (kept.length !== ready.settledWorkers.length) {
          dropped = true;
          const externalJobs = ready.externalJobs ?? [];
          if (kept.length === 0 && externalJobs.length === 0) {
            
            
            
            setReady(state, null);
            state.pendingOwner = null;
          } else {
            state.ready = { ...ready, settledWorkers: kept };
          }
        }
      }
      return dropped;
    },

    dropPendingRedrive(sessionId: string): boolean {
      const state = sessions.get(sessionId);
      if (state === undefined) return false;
      let dropped = state.pendingRedrive;
      state.pendingRedrive = false;
      const ready = state.ready;
      if (
        ready !== null &&
        ready.source === "timer" &&
        ready.settledWorkers.length === 0 &&
        (ready.externalJobs ?? []).length === 0
      ) {
        setReady(state, null);
        state.pendingOwner = null;
        dropped = true;
      }
      return dropped;
    },

    isBusy(sessionId: string): boolean {
      return sessions.get(sessionId)?.busy ?? false;
    },

    getTurnOwner(sessionId: string): TurnOwner | null {
      return sessions.get(sessionId)?.currentTurn ?? null;
    },
  };
}
