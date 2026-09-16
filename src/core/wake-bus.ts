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


export interface SettledWorkerNotice {
  readonly workerId: string;
  readonly status: TerminalWorkerStatus;
  readonly title: string;
  readonly resultText: string;
}


export interface WakeEvent {
  readonly sessionId: string;
  readonly source: WakeSource;
  readonly settledWorkers: readonly SettledWorkerNotice[];
}

export interface EnqueueSettledInput {
  parentSessionId: string;
  workerId: string;
  status: TerminalWorkerStatus;
  title: string;
  resultText: string;
}














export interface WakeBus {
  
  enqueueWorkerSettled(input: EnqueueSettledInput): void;
  
  enqueueUserWake(sessionId: string): void;
  
  noteTurnStarted(sessionId: string): void;
  
  noteTurnEnded(sessionId: string): void;
  
  drain(sessionId: string): WakeEvent | undefined;
  
  peek(sessionId: string): WakeEvent | undefined;
  
  isBusy(sessionId: string): boolean;
}

interface SessionWakeState {
  busy: boolean;
  
  pending: SettledWorkerNotice[];
  
  ready: WakeEvent | null;
}

export interface WakeBusOptions {
  
  onDeliver: (sessionId: string) => void;
}

export function createWakeBus(options: WakeBusOptions): WakeBus {
  const { onDeliver } = options;
  const sessions = new Map<string, SessionWakeState>();

  function ensure(sessionId: string): SessionWakeState {
    let state = sessions.get(sessionId);
    if (state === undefined) {
      state = { busy: false, pending: [], ready: null };
      sessions.set(sessionId, state);
    }
    return state;
  }

  
  function flushBackground(sessionId: string, state: SessionWakeState): void {
    if (state.pending.length === 0) return;
    const settledWorkers = state.pending;
    state.pending = [];
    state.ready = {
      sessionId,
      source: "worker-settled",
      settledWorkers,
    };
    onDeliver(sessionId);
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
      
      if (state.ready !== null && state.ready.source === "worker-settled") {
        state.ready = {
          sessionId: state.ready.sessionId,
          source: "worker-settled",
          settledWorkers: [...state.ready.settledWorkers, notice],
        };
        return;
      }
      state.pending.push(notice);
      
      if (!state.busy && state.ready === null) {
        flushBackground(input.parentSessionId, state);
      }
    },

    enqueueUserWake(sessionId: string): void {
      const state = ensure(sessionId);
      
      if (state.ready !== null && state.ready.source === "worker-settled") {
        state.pending.unshift(...state.ready.settledWorkers);
        state.ready = null;
      }
      
      state.ready = { sessionId, source: "user", settledWorkers: [] };
    },

    noteTurnStarted(sessionId: string): void {
      ensure(sessionId).busy = true;
    },

    noteTurnEnded(sessionId: string): void {
      const state = ensure(sessionId);
      state.busy = false;
      
      if (state.ready !== null && state.ready.source === "user") {
        return;
      }
      if (state.ready === null) {
        flushBackground(sessionId, state);
      }
    },

    drain(sessionId: string): WakeEvent | undefined {
      const state = sessions.get(sessionId);
      if (state === undefined || state.ready === null) return undefined;
      const event = state.ready;
      state.ready = null;
      return event;
    },

    peek(sessionId: string): WakeEvent | undefined {
      return sessions.get(sessionId)?.ready ?? undefined;
    },

    isBusy(sessionId: string): boolean {
      return sessions.get(sessionId)?.busy ?? false;
    },
  };
}
