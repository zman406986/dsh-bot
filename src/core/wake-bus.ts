import type {
  AccessNotice,
  AccessRequestNotice,
} from "./access-types.js";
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
  
  readonly accessRequests?: readonly AccessRequestNotice[];
  
  readonly accessNotices?: readonly AccessNotice[];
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














export interface WakeBus {
  
  enqueueWorkerSettled(input: EnqueueSettledInput): void;
  
  enqueueAccessRequest(input: EnqueueAccessRequestInput): void;
  
  enqueueAccessNotice(input: EnqueueAccessNoticeInput): void;
  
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
  
  pendingAccessRequests: AccessRequestNotice[];
  
  pendingAccessNotices: AccessNotice[];
  
  ready: WakeEvent | null;
}

export interface WakeBusOptions {
  
  onDeliver: (sessionId: string) => void;
}

function isBackground(source: WakeSource): boolean {
  return (
    source === "worker-settled" || source === "worker-access-request"
  );
}

function sourceFor(
  settled: readonly SettledWorkerNotice[],
  accessRequests: readonly AccessRequestNotice[],
  accessNotices: readonly AccessNotice[],
): WakeSource {
  if (settled.length > 0) return "worker-settled";
  if (accessRequests.length > 0 || accessNotices.length > 0) {
    return "worker-access-request";
  }
  return "worker-settled";
}

export function createWakeBus(options: WakeBusOptions): WakeBus {
  const { onDeliver } = options;
  const sessions = new Map<string, SessionWakeState>();

  function ensure(sessionId: string): SessionWakeState {
    let state = sessions.get(sessionId);
    if (state === undefined) {
      state = {
        busy: false,
        pending: [],
        pendingAccessRequests: [],
        pendingAccessNotices: [],
        ready: null,
      };
      sessions.set(sessionId, state);
    }
    return state;
  }

  
  function flushBackground(sessionId: string, state: SessionWakeState): void {
    const hasPending =
      state.pending.length > 0 ||
      state.pendingAccessRequests.length > 0 ||
      state.pendingAccessNotices.length > 0;
    if (!hasPending) return;
    const settledWorkers = state.pending;
    const accessRequests = state.pendingAccessRequests;
    const accessNotices = state.pendingAccessNotices;
    state.pending = [];
    state.pendingAccessRequests = [];
    state.pendingAccessNotices = [];
    state.ready = {
      sessionId,
      source: sourceFor(settledWorkers, accessRequests, accessNotices),
      settledWorkers,
      accessRequests,
      accessNotices,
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
      
      if (state.ready !== null && isBackground(state.ready.source)) {
        state.ready = {
          ...state.ready,
          settledWorkers: [...state.ready.settledWorkers, notice],
          source: "worker-settled",
        };
        return;
      }
      state.pending.push(notice);
      
      if (!state.busy && state.ready === null) {
        flushBackground(input.parentSessionId, state);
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
      if (state.ready !== null && isBackground(state.ready.source)) {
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
        flushBackground(input.parentSessionId, state);
      }
    },

    enqueueAccessNotice(input: EnqueueAccessNoticeInput): void {
      const state = ensure(input.parentSessionId);
      if (state.ready !== null && isBackground(state.ready.source)) {
        const existing = state.ready.accessNotices ?? [];
        state.ready = {
          ...state.ready,
          accessNotices: [...existing, input.notice],
        };
        return;
      }
      state.pendingAccessNotices.push(input.notice);
      if (!state.busy && state.ready === null) {
        flushBackground(input.parentSessionId, state);
      }
    },

    enqueueUserWake(sessionId: string): void {
      const state = ensure(sessionId);
      
      if (state.ready !== null && isBackground(state.ready.source)) {
        state.pending.unshift(...state.ready.settledWorkers);
        state.pendingAccessRequests.unshift(...(state.ready.accessRequests ?? []));
        state.pendingAccessNotices.unshift(...(state.ready.accessNotices ?? []));
        state.ready = null;
      }
      
      state.ready = {
        sessionId,
        source: "user",
        settledWorkers: [],
        accessRequests: [],
        accessNotices: [],
      };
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
