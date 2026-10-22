import type { DshHost } from "./dsh-host.js";
import {
  isTerminalStatus,
  type SpawnRequest,
  type SpawnResult,
  type SteerResult,
  type StopResult,
  type WorkerRecord,
  type WorkerStatus,
  type WorkerSummary,
} from "./types.js";
import type { AccessDecision, AccessTicket } from "./access-types.js";
import {
  createAccessRelay,
  createAccessPolicyTable,
  type AccessPolicyTable,
  type AccessRelay,
} from "./access-relay.js";
import {
  createReviewPostureTable,
  type ReviewPostureTable,
} from "./review-posture.js";
import {
  createSteerQueue,
  type SteerQueue,
  wrapParentCorrection,
} from "./steer-queue.js";
import {
  createWakeBus,
  type WakeBus,
  type WakeBusDegradedInfo,
  type WakeEvent,
} from "./wake-bus.js";
import {
  createPeerInbox,
  type PeerInbox,
  type PeerInboxOptions,
} from "./peer-inbox.js";
import type { PeerEnvelope, PeerSendAck } from "./peer-types.js";
import {
  effectivePeerPriority,
  toPeerNotice,
} from "./peer-types.js";
import { applyEvent, type WorkerEvent } from "./worker-fsm.js";
import {
  MAX_DELIVERY_REDRIVES,
  createTodoLedger,
  reconcileTodos,
  type CreateTodoInput,
  type ReconcileReport,
  type TodoExternalOrigin,
  type TodoItem,
  type TodoLedger,
} from "./todo-reconciler.js";
import {
  toDurableMarker,
  type DurabilityPort,
  type RebuildReport,
  type UnknownStateWorker,
} from "./durability.js";
import { clampReport } from "./report-clamp.js";
import {
  createSettleRecords,
  resolveAwaitTarget,
  validateAwaitTimeout,
  type AwaitWorkerHooks,
  type AwaitReleasedReason,
  type AwaitWorkerOutcome,
  type AwaitWorkerRefusal,
  type SettleRecord,
  type SettleRecords,
} from "./settle-records.js";


export interface DrainedWake {
  readonly wake: WakeEvent;
  readonly reconcile: ReconcileReport;
}







export type InboxJobResolution =
  | {
      
      readonly kind: "replied";
      readonly todoId: string;
      readonly sessionId: string;
      readonly jobId: string;
      readonly jobDir: string;
      
      readonly replyText: string;
    }
  | {
      
      readonly kind: "failed";
      readonly todoId: string;
      readonly sessionId: string;
      readonly jobId: string;
      readonly jobDir: string;
      readonly error: string;
    }
  | {
      
      readonly kind: "cancelled";
      readonly todoId: string;
      readonly sessionId: string;
      readonly jobId: string;
      readonly jobDir: string;
      readonly reason: string;
    };


export interface EnqueueExternalJobInput {
  readonly sessionId: string;
  readonly jobId: string;
  readonly jobDir: string;
  
  readonly promptText: string;
  
  readonly title?: string;
}


export type EnqueueExternalJobResult =
  | { readonly ok: true; readonly todoId: string }
  | { readonly ok: false; readonly reason: "duplicate-job" };







export interface RedriveReport {
  readonly redriven: readonly TodoItem[];
  readonly lost: readonly TodoItem[];
}


export interface MultitaskAccessOptions {
  
  readonly timeoutMs?: number;
  
  readonly now?: () => number;
  
  readonly schedule?: (fn: () => void, ms: number) => () => void;
}





export interface MultitaskWakeOptions {
  




  readonly coalesceWindowMs?: number;
  
  readonly schedule?: (fn: () => void, ms: number) => () => void;
  
  readonly coalesceFailBudget?: number;
  
  readonly onDegraded?: (info: WakeBusDegradedInfo) => void;
}





export interface MultitaskAwaitOptions {
  
  readonly now?: () => number;
  
  readonly schedule?: (fn: () => void, ms: number) => () => void;
}


export interface MultitaskOptions {
  




  readonly durability?: DurabilityPort;
  
  readonly access?: MultitaskAccessOptions;
  
  readonly wake?: MultitaskWakeOptions;
  
  readonly peer?: PeerInboxOptions;
  











  readonly onRosterChanged?: (parentSessionId: string) => void;
  




  readonly maxRedrives?: number;
  








  readonly isLiveDispatcherSession?: (sessionId: string) => boolean;
  












  readonly isDurablyMarkedDispatcher?: (sessionId: string) => boolean;
  














  readonly findDurableWorker?: (
    workerId: string,
  ) => { readonly parentSessionId: string } | undefined;
  









  readonly onInboxJobResolved?: (resolution: InboxJobResolution) => void;
  
  readonly awaits?: MultitaskAwaitOptions;
  





  readonly isAgentAlive?: (workerId: string) => boolean;
}






export interface Multitask {
  






  spawnWorker(request: SpawnRequest): Promise<SpawnResult>;
  









  abortWorker(workerId: string): Promise<StopResult>;
  











  steerWorker(workerId: string, message: string): Promise<SteerResult>;
  












  reclaimWorker(workerId: string, parentSessionId: string): boolean;
  



  noteTurnStarted(workerId: string): void;
  
  noteSteerReceived(workerId: string): void;
  
  noteSteerInjected(workerId: string): void;
  
  noteToolCall(workerId: string): void;
  



  listWorkers(parentSessionId: string): WorkerSummary[];
  getWorker(workerId: string): WorkerRecord | undefined;
  







  durableWorkerParent(workerId: string): string | undefined;
  



  createTodo(input: CreateTodoInput): TodoItem;
  









  enqueueExternalJob(input: EnqueueExternalJobInput): EnqueueExternalJobResult;
  
  listTodos(sessionId: string): TodoItem[];
  





  markDelivered(todoId: string, replyText?: string): boolean;
  




  reconcileTodos(sessionId: string, wake?: WakeEvent): ReconcileReport;
  



  drainWake(sessionId: string): DrainedWake | undefined;
  









  redriveUndelivered(sessionId: string): RedriveReport;
  







  rebuildFromDurability(parentSessionId: string): Promise<RebuildReport>;
  




  listUnknownStateHolds(
    parentSessionId?: string,
  ): readonly UnknownStateWorker[];
  










  releaseUnknownStateHold(workerId: string): Promise<boolean>;
  





  readonly wakeBus: WakeBus;
  








  dispose(): void;
  









  sendPeer(sessionId: string, envelope: PeerEnvelope): PeerSendAck;
  
  listPendingPeers(sessionId: string): readonly PeerEnvelope[];
  


  readonly peerInbox: PeerInbox;
  
  readonly todos: TodoLedger;
  




  resolveAccess(workerId: string, decision: AccessDecision): boolean;
  
  listPendingAccess(parentSessionId?: string): readonly AccessTicket[];
  







  clearSessionAccessPolicy(sessionId?: string): void;
  
  readonly accessPolicy: AccessPolicyTable;
  






  readonly reviewPosture: ReviewPostureTable;
  







  readonly settleRecords: SettleRecords;
  





  cancelWaits(sessionId: string): void;
  










  releaseWaits(sessionId: string, reason: AwaitReleasedReason): void;
  


















  awaitWorker(
    parentSessionId: string,
    workerId: string,
    timeoutMs: number | undefined,
    signal?: AbortSignal,
    hooks?: AwaitWorkerHooks,
  ): Promise<AwaitWorkerOutcome>;
}

export function createMultitask(
  host: DshHost,
  options?: MultitaskOptions,
): Multitask {
  const durability = options?.durability;
  const isLiveDispatcherSession = options?.isLiveDispatcherSession;
  const isDurablyMarkedDispatcher = options?.isDurablyMarkedDispatcher;
  const findDurableWorker = options?.findDurableWorker;
  const workers = new Map<string, WorkerRecord>();
  






  const liveByStreamKey = new Map<string, string>();
  









  const inFlightStreamKeys = new Set<string>();
  











  const unknownStateHolds = new Map<string, UnknownStateWorker>();
  







  const adoptedAwaitingMarker = new Map<string, string>();
  const steerQueue: SteerQueue = createSteerQueue();
  const todoLedger: TodoLedger = createTodoLedger();
  const peerInbox: PeerInbox = createPeerInbox(options?.peer);
  
  
  
  const wakeOptions = options?.wake;
  const wakeBus: WakeBus = createWakeBus({
    ...(wakeOptions?.coalesceWindowMs !== undefined
      ? { coalesceWindowMs: wakeOptions.coalesceWindowMs }
      : {}),
    ...(wakeOptions?.schedule !== undefined
      ? { schedule: wakeOptions.schedule }
      : {}),
    ...(wakeOptions?.coalesceFailBudget !== undefined
      ? { coalesceFailBudget: wakeOptions.coalesceFailBudget }
      : {}),
    ...(wakeOptions?.onDegraded !== undefined
      ? { onDegraded: wakeOptions.onDegraded }
      : {}),
    onDeliver: (sessionId, origin) => {
      
      
      
      void host.requestDispatcherWakeup(sessionId, origin);
    },
    onInterrupt: (sessionId) => {
      
      
      if (typeof host.requestDispatcherInterrupt === "function") {
        void host.requestDispatcherInterrupt(sessionId);
      }
    },
    onDrain: (event) => {
      
      
      if (event.source !== "peer" || event.peerMessages === undefined) return;
      for (const notice of event.peerMessages) {
        peerInbox.markDelivered(event.sessionId, notice.messageId);
      }
    },
  });
  const accessPolicy: AccessPolicyTable = createAccessPolicyTable();
  
  
  
  const awaits = options?.awaits;
  const settleRecords: SettleRecords = createSettleRecords({
    ...(awaits?.now !== undefined ? { now: awaits.now } : {}),
    ...(awaits?.schedule !== undefined ? { schedule: awaits.schedule } : {}),
    ...(options?.isAgentAlive !== undefined
      ? { isAgentAlive: options.isAgentAlive }
      : {}),
  });
  
  
  
  
  
  const reviewPosture: ReviewPostureTable = createReviewPostureTable();
  const accessRelay: AccessRelay = createAccessRelay({
    ...(options?.access?.timeoutMs !== undefined
      ? { timeoutMs: options.access.timeoutMs }
      : {}),
    ...(options?.access?.now !== undefined ? { now: options.access.now } : {}),
    ...(options?.access?.schedule !== undefined
      ? { schedule: options.access.schedule }
      : {}),
    lookupPolicy: (req, ctx) => {
      const consent = accessPolicy.lookup(req, ctx);
      if (consent !== "ask") return consent;
      return reviewPosture.lookup(req, ctx);
    },
    deliver: (workerId, message) => host.sendMessage(workerId, message),
    wakeForAsk: (notice) => {
      wakeBus.enqueueAccessRequest({
        parentSessionId: notice.parentSessionId,
        workerId: notice.workerId,
        requestId: notice.requestId,
        title: notice.title,
        body: notice.body,
      });
    },
    onResolved: (notice, parentSessionId) => {
      
      
      
      notifyRosterChanged(parentSessionId);
      wakeBus.enqueueAccessNotice({ parentSessionId, notice });
    },
    getWorkerTitle: (workerId) => workers.get(workerId)?.title ?? workerId,
    isWorkerLive: (workerId) => {
      const record = workers.get(workerId);
      return record !== undefined && !isTerminalStatus(record.status);
    },
  });

  
  function notifyRosterChanged(parentSessionId: string): void {
    const observer = options?.onRosterChanged;
    if (observer === undefined) return;
    try {
      observer(parentSessionId);
    } catch {
      
    }
  }

  






  function forgetWorkerWake(workerId: string): void {
    adoptedAwaitingMarker.delete(workerId);
    try {
      host.forgetWorkerWake?.(workerId);
    } catch {
      
    }
    if (durability === undefined) return;
    void Promise.resolve(durability.deleteWorkerSession?.(workerId)).catch(
      (error) => {
        try {
          console.warn(
            `[multitask-dispatcher] worker session row for ${workerId} could not be dropped:`,
            error,
          );
        } catch {
          
        }
      },
    );
  }

  




  function fireInboxHook(resolution: InboxJobResolution): void {
    const hook = options?.onInboxJobResolved;
    if (hook === undefined) return;
    try {
      hook(resolution);
    } catch {
      
    }
  }

  
  function todoExternalOf(
    todoId: string | null,
  ): TodoExternalOrigin | undefined {
    if (todoId === null) return undefined;
    return todoLedger.get(todoId)?.external ?? undefined;
  }

  



  function liveStreamKeyId(
    parentSessionId: string,
    streamKey: string,
  ): string {
    return `${parentSessionId}\u0000${streamKey}`;
  }

  
  function transition(
    workerId: string,
    event: WorkerEvent,
  ): WorkerStatus | undefined {
    const record = workers.get(workerId);
    if (record === undefined) return undefined;
    const next = applyEvent(record.status, event);
    if (next === null) return undefined;
    record.status = next;
    if (isTerminalStatus(next)) {
      
      const streamKeyId = liveStreamKeyId(record.parentSessionId, record.streamKey);
      if (liveByStreamKey.get(streamKeyId) === workerId) {
        liveByStreamKey.delete(streamKeyId);
      }
    }
    notifyRosterChanged(record.parentSessionId);
    return next;
  }

  
  function cancelLinkedTodo(record: WorkerRecord): void {
    if (record.todoId === null) return;
    
    
    const todo = todoLedger.get(record.todoId);
    todoLedger.markCancelled(record.todoId);
    
    todoLedger.prune(record.todoId);
    if (todo?.external?.kind === "inbox") {
      fireInboxHook({
        kind: "cancelled",
        todoId: todo.id,
        sessionId: todo.sessionId,
        jobId: todo.external.jobId,
        jobDir: todo.external.jobDir,
        reason: "worker-aborted",
      });
    }
  }

  
  






  function findUnknownStateHold(
    parentSessionId: string,
    streamKey: string,
  ): UnknownStateWorker | undefined {
    for (const hold of unknownStateHolds.values()) {
      if (
        hold.parentSessionId === parentSessionId &&
        hold.streamKey === streamKey
      ) {
        return hold;
      }
    }
    return undefined;
  }

  function runReconcile(
    sessionId: string,
    wake: WakeEvent,
  ): ReconcileReport {
    return reconcileTodos({
      wake,
      todos: todoLedger.list(sessionId),
      maxRedrives: options?.maxRedrives ?? MAX_DELIVERY_REDRIVES,
      workers: [...workers.values()]
        .filter((worker) => worker.parentSessionId === sessionId)
        .map((worker) => ({
          workerId: worker.workerId,
          parentSessionId: worker.parentSessionId,
          streamKey: worker.streamKey,
          title: worker.title,
          status: worker.status,
          startedAtMs: worker.startedAtMs,
          elapsedMs: 0,
          toolCallCount: worker.toolCallCount,
          transcriptRef: worker.transcriptRef,
          todoId: worker.todoId,
        })),
    });
  }

  host.onWorkerSettled((event) => {
    
    accessRelay.clear(event.workerId);
    const next = transition(event.workerId, {
      type: "settled",
      status: event.status,
    });
    
    if (next === undefined) return;
    const record = workers.get(event.workerId);
    if (record === undefined) return;
    if (event.transcriptRef !== undefined) {
      record.transcriptRef = event.transcriptRef;
    }
    
    
    if (event.status === "aborted") {
      cancelLinkedTodo(record);
      void durability?.deleteWorkerMarker(record.workerId);
    } else {
      
      
      
      
      if (event.status === "error") {
        const external = todoExternalOf(record.todoId);
        if (external?.kind === "inbox") {
          fireInboxHook({
            kind: "failed",
            todoId: record.todoId ?? "",
            sessionId: record.parentSessionId,
            jobId: external.jobId,
            jobDir: external.jobDir,
            error: event.report,
          });
        }
      }
      if (durability !== undefined) {
        
        
        
        
        void Promise.resolve(
          durability.writeWorkerMarker(
            toDurableMarker(record, todoExternalOf(record.todoId)),
          ),
        );
      }
    }
    
    
    
    
    forgetWorkerWake(record.workerId);
    
    
    
    
    settleRecords.record(record.parentSessionId, {
      workerId: event.workerId,
      status: event.status,
      resultText: clampReport(event.report, {
        transcriptRef: record.transcriptRef,
      }),
      settledAtMs: Date.now(),
    });
    
    
    wakeBus.enqueueWorkerSettled({
      parentSessionId: record.parentSessionId,
      workerId: event.workerId,
      status: event.status,
      title: record.title,
      resultText: event.report,
    });
  });

  
  
  
  host.onStepBoundary((workerId) => {
    const record = workers.get(workerId);
    if (record === undefined || record.status !== "steering") return;
    const latest = steerQueue.pop(workerId);
    if (latest === undefined) return;
    return host.sendMessage(workerId, wrapParentCorrection(latest)).then(() => {
      transition(workerId, { type: "steer-injected" });
    });
  });

  
  
  
  
  
  
  host.onAccessRequest((event) => {
    const record = workers.get(event.workerId);
    if (record === undefined || isTerminalStatus(record.status)) return;
    const pendingBefore = accessRelay.listPending(record.parentSessionId).length;
    accessRelay.noteRequest(event, record.parentSessionId);
    if (accessRelay.listPending(record.parentSessionId).length > pendingBefore) {
      notifyRosterChanged(record.parentSessionId);
    }
  });

  return {
    async spawnWorker(request: SpawnRequest): Promise<SpawnResult> {
      const streamKeyId = liveStreamKeyId(
        request.parentSessionId,
        request.streamKey,
      );
      const existingId = liveByStreamKey.get(streamKeyId);
      if (existingId !== undefined) {
        return {
          ok: false,
          reason: "duplicate-stream-key",
          detail: `stream key "${request.streamKey}" already has a running worker (${existingId})`,
        };
      }
      
      
      
      
      
      
      if (inFlightStreamKeys.has(streamKeyId)) {
        return {
          ok: false,
          reason: "duplicate-stream-key",
          detail: `stream key "${request.streamKey}" already has a spawn in flight`,
        };
      }
      inFlightStreamKeys.add(streamKeyId);
      try {
        
        
        
        
        
        
        
        const hold = findUnknownStateHold(request.parentSessionId, request.streamKey);
        if (hold !== undefined) {
          return {
            ok: false,
            reason: "stream-key-held-by-unknown-state",
            detail:
              `stream key "${request.streamKey}" is still held by ${hold.workerId}, ` +
              `whose state is unknown since the restart; resolve that worker (or use a new stream key) before re-dispatching onto this stream`,
          };
        }
        
        
        
        
        
        
        
        
        
        
        
        
        
        
        
        let announcedId: string | null = null;
        const register = (id: string): void => {
          if (id === "" || announcedId !== null) return;
          announcedId = id;
          workers.set(id, {
            workerId: id,
            parentSessionId: request.parentSessionId,
            streamKey: request.streamKey,
            title: request.title,
            status: "spawned",
            startedAtMs: Date.now(),
            toolCallCount: 0,
            transcriptRef: null,
            todoId: request.todoId ?? null,
            
            
            redriveAttempts: 0,
          });
          
          
          
          
          
          
        };
        




        const unregister = (): void => {
          if (announcedId === null) return;
          const id = announcedId;
          announcedId = null;
          workers.delete(id);
          if (liveByStreamKey.get(streamKeyId) === id) {
            liveByStreamKey.delete(streamKeyId);
          }
        };
        let workerId: string;
        try {
          workerId = await host.spawnWorker(request.prompt, {
            parentSessionId: request.parentSessionId,
            streamKey: request.streamKey,
            title: request.title,
            ...(request.credentialNames !== undefined
              ? { credentialNames: request.credentialNames }
              : {}),
            
            
            
            onWorkerId: register,
          });
        } catch (error) {
          unregister();
          throw error;
        }
        
        
        register(workerId);
        if (announcedId !== null && announcedId !== workerId) {
          
          
          
          
          
          const announced = announcedId;
          const moved = workers.get(announced);
          workers.delete(announced);
          if (moved !== undefined) {
            workers.set(workerId, { ...moved, workerId });
          }
          if (liveByStreamKey.get(streamKeyId) === announced) {
            liveByStreamKey.set(streamKeyId, workerId);
          }
          announcedId = workerId;
        }
        const record = workers.get(workerId);
        if (record === undefined) {
          throw new Error(
            `CordisDshHost: spawn resolved without a registered worker (${workerId})`,
          );
        }
        
        
        
        if (request.todoId !== undefined) {
          todoLedger.linkWorker(request.todoId, workerId, request.streamKey);
        }
        
        
        
        
        if (!isTerminalStatus(record.status)) {
          liveByStreamKey.set(streamKeyId, workerId);
        }
        
        
        
        
        
        
        
        
        if (durability !== undefined) {
          await Promise.resolve(
            durability.writeWorkerMarker(
              toDurableMarker(record, todoExternalOf(record.todoId)),
            ),
          );
          
          
          
          
          
          
          
          
          
          
          
          
          
          if (!isTerminalStatus(record.status)) {
            try {
              host.rememberWorkerWake?.(workerId, request.parentSessionId);
            } catch {
              
            }
            try {
              await Promise.resolve(
                durability.writeWorkerSession?.({
                  sessionId: workerId,
                  parentSessionId: request.parentSessionId,
                }),
              );
            } catch (error) {
              
              
              
              try {
                console.warn(
                  `[multitask-dispatcher] worker session row for ${workerId} could not be written:`,
                  error,
                );
              } catch {
                
              }
            }
          }
        }
        notifyRosterChanged(request.parentSessionId);
        return { ok: true, workerId };
      } finally {
        
        
        
        inFlightStreamKeys.delete(streamKeyId);
      }
    },

    async abortWorker(workerId: string): Promise<StopResult> {
      const record = workers.get(workerId);
      if (record === undefined) {
        throw new Error(`unknown worker: ${workerId}`);
      }
      if (isTerminalStatus(record.status)) {
        
        
        
        return {
          ok: false,
          reason: "already-settled",
          detail: `worker ${workerId} is not running; it may already be done`,
        };
      }
      const next = transition(workerId, { type: "aborted" });
      if (next === undefined) {
        
        return {
          ok: false,
          reason: "already-settled",
          detail: `worker ${workerId} is not running; it may already be done`,
        };
      }
      
      steerQueue.clear(workerId);
      
      accessRelay.clear(workerId);
      
      cancelLinkedTodo(record);
      
      void durability?.deleteWorkerMarker(workerId);
      
      
      
      forgetWorkerWake(workerId);
      
      
      await host.interruptWorker(workerId);
      return { ok: true };
    },

    async steerWorker(workerId: string, message: string): Promise<SteerResult> {
      const record = workers.get(workerId);
      if (record === undefined) {
        
        
        
        
        
        
        
        const durable = findDurableWorker?.(workerId);
        if (durable !== undefined) {
          const wake = host.wakeDormantWorker;
          if (wake !== undefined) {
            
            
            
            await wake.call(host, workerId, wrapParentCorrection(message));
            return { ok: true, dormant: true };
          }
        }
        return {
          ok: false,
          reason: "unknown-worker",
          detail: `unknown worker: ${workerId}`,
        };
      }
      
      
      if (record.status !== "running" && record.status !== "steering") {
        return {
          ok: false,
          reason: "not-running",
          detail: `worker ${workerId} is not running; it may already be done`,
        };
      }

      
      steerQueue.park(workerId, message);

      if (record.status === "running") {
        transition(workerId, { type: "steer-received" });
        await host.interruptWorker(workerId);
        
        
        if (workers.get(workerId)?.status !== "steering") {
          steerQueue.clear(workerId);
        }
      }
      
      return { ok: true };
    },

    noteTurnStarted(workerId: string): void {
      const next = transition(workerId, { type: "turn-started" });
      if (next === undefined) return;
      
      const record = workers.get(workerId);
      if (record?.todoId != null) {
        todoLedger.markInProgress(record.todoId);
      }
    },

    reclaimWorker(workerId: string, parentSessionId: string): boolean {
      
      
      
      
      const hold = unknownStateHolds.get(workerId);
      if (hold === undefined) {
        
        
        
        
        
        if (!workers.has(workerId)) {
          adoptedAwaitingMarker.set(workerId, parentSessionId);
        }
        return false;
      }
      if (hold.parentSessionId !== parentSessionId) return false;
      adoptedAwaitingMarker.delete(workerId);
      unknownStateHolds.delete(workerId);
      workers.set(workerId, {
        workerId,
        parentSessionId,
        streamKey: hold.streamKey,
        title: hold.title,
        
        
        
        status: "spawned",
        
        
        startedAtMs: Date.now(),
        toolCallCount: 0,
        transcriptRef: hold.transcriptRef,
        todoId: hold.todoId,
        redriveAttempts: 0,
      });
      
      
      liveByStreamKey.set(
        liveStreamKeyId(parentSessionId, hold.streamKey),
        workerId,
      );
      notifyRosterChanged(parentSessionId);
      return true;
    },

    noteSteerReceived(workerId: string): void {
      transition(workerId, { type: "steer-received" });
    },

    noteSteerInjected(workerId: string): void {
      transition(workerId, { type: "steer-injected" });
    },

    noteToolCall(workerId: string): void {
      const record = workers.get(workerId);
      if (record === undefined) return;
      record.toolCallCount += 1;
    },

    listWorkers(parentSessionId: string): WorkerSummary[] {
      const now = Date.now();
      return [...workers.values()]
        .filter((worker) => worker.parentSessionId === parentSessionId)
        .map((worker) => ({
          workerId: worker.workerId,
          parentSessionId: worker.parentSessionId,
          streamKey: worker.streamKey,
          title: worker.title,
          status: worker.status,
          startedAtMs: worker.startedAtMs,
          elapsedMs: Math.max(0, now - worker.startedAtMs),
          toolCallCount: worker.toolCallCount,
          transcriptRef: worker.transcriptRef,
          todoId: worker.todoId,
        }));
    },

    getWorker(workerId: string): WorkerRecord | undefined {
      return workers.get(workerId);
    },

    durableWorkerParent(workerId: string): string | undefined {
      return findDurableWorker?.(workerId)?.parentSessionId;
    },

    createTodo(input: CreateTodoInput): TodoItem {
      return todoLedger.create(input);
    },

    enqueueExternalJob(
      input: EnqueueExternalJobInput,
    ): EnqueueExternalJobResult {
      
      
      
      
      
      const existing = todoLedger
        .list(input.sessionId)
        .find(
          (todo) =>
            todo.external?.kind === "inbox" &&
            todo.external.jobId === input.jobId,
        );
      if (existing !== undefined) {
        return { ok: false, reason: "duplicate-job" };
      }
      const todo = todoLedger.create({
        sessionId: input.sessionId,
        title: input.title ?? `Inbox job ${input.jobId}`,
        status: "pending",
        external: { kind: "inbox", jobId: input.jobId, jobDir: input.jobDir },
      });
      
      
      
      wakeBus.enqueueExternalJob({
        sessionId: input.sessionId,
        job: {
          jobId: input.jobId,
          promptText: input.promptText,
          jobDir: input.jobDir,
        },
      });
      notifyRosterChanged(input.sessionId);
      return { ok: true, todoId: todo.id };
    },

    listTodos(sessionId: string): TodoItem[] {
      return todoLedger.list(sessionId);
    },

    markDelivered(todoId: string, replyText?: string): boolean {
      const ok = todoLedger.markDelivered(todoId);
      if (!ok) return false;
      
      const todo = todoLedger.get(todoId);
      if (todo !== undefined) notifyRosterChanged(todo.sessionId);
      
      if (durability !== undefined) {
        const workerId = todoLedger.get(todoId)?.workerId;
        if (workerId != null) {
          void durability.deleteWorkerMarker(workerId);
        }
      }
      
      
      
      if (todo?.external?.kind === "inbox") {
        fireInboxHook({
          kind: "replied",
          todoId: todo.id,
          sessionId: todo.sessionId,
          jobId: todo.external.jobId,
          jobDir: todo.external.jobDir,
          replyText: replyText ?? "",
        });
      }
      return true;
    },

    reconcileTodos(sessionId: string, wake?: WakeEvent): ReconcileReport {
      const effectiveWake: WakeEvent =
        wake ??
        wakeBus.peek(sessionId) ?? {
          sessionId,
          source: "user",
          settledWorkers: [],
          accessRequests: [],
          accessNotices: [],
        };
      const report = runReconcile(sessionId, effectiveWake);
      todoLedger.apply(report.mutations);
      
      
      notifyRosterChanged(sessionId);
      return report;
    },

    drainWake(sessionId: string): DrainedWake | undefined {
      const wake = wakeBus.drain(sessionId);
      if (wake === undefined) return undefined;
      const reconcile = runReconcile(sessionId, wake);
      todoLedger.apply(reconcile.mutations);
      notifyRosterChanged(sessionId);
      return { wake, reconcile };
    },

    redriveUndelivered(sessionId: string): RedriveReport {
      
      
      
      
      
      
      const emptyWake: WakeEvent = {
        sessionId,
        source: "timer",
        settledWorkers: [],
        accessRequests: [],
        accessNotices: [],
      };
      const report = runReconcile(sessionId, emptyWake);
      todoLedger.apply(report.mutations);
      
      
      
      
      let changed = report.mutations.length > 0;

      const lost: TodoItem[] = [...report.lost];

      
      
      for (const todo of todoLedger.list(sessionId)) {
        if (todo.status !== "in_progress" || todo.delivered) continue;
        if (todo.workerId === null || workers.has(todo.workerId)) continue;
        if (!todoLedger.markLost(todo.id, "worker-gone")) continue;
        const after = todoLedger.get(todo.id);
        if (after !== undefined) lost.push(after);
        changed = true;
      }

      if (changed) notifyRosterChanged(sessionId);

      
      
      
      for (const todo of report.toRedrive) {
        const record =
          todo.workerId !== null ? workers.get(todo.workerId) : undefined;
        if (record === undefined) continue;
        record.redriveAttempts = todo.redriveAttempts;
        if (durability !== undefined) {
          void Promise.resolve(
            durability.writeWorkerMarker(
              toDurableMarker(record, todoExternalOf(record.todoId)),
            ),
          );
        }
      }

      if (report.toRedrive.length > 0) {
        
        
        wakeBus.enqueueDeliveryRedrive(sessionId);
      }

      return { redriven: report.toRedrive, lost };
    },

    













    async rebuildFromDurability(
      parentSessionId: string,
    ): Promise<RebuildReport> {
      const restored: WorkerRecord[] = [];
      const unknownState: UnknownStateWorker[] = [];
      if (durability === undefined) {
        return { restored, unknownState };
      }
      const markers = await Promise.resolve(
        durability.readWorkerMarkers(parentSessionId),
      );
      for (const marker of markers) {
        
        if (workers.has(marker.workerId)) continue;
        
        
        
        
        
        if (adoptedAwaitingMarker.has(marker.workerId)) {
          adoptedAwaitingMarker.delete(marker.workerId);
          const recovered: WorkerRecord = {
            workerId: marker.workerId,
            parentSessionId: marker.parentSessionId,
            streamKey: marker.streamKey,
            title: marker.title,
            status: "spawned",
            startedAtMs: Date.now(),
            toolCallCount: 0,
            transcriptRef: marker.transcriptRef,
            todoId: marker.todoId,
            redriveAttempts: marker.redriveAttempts ?? 0,
          };
          workers.set(recovered.workerId, recovered);
          liveByStreamKey.set(
            liveStreamKeyId(marker.parentSessionId, marker.streamKey),
            recovered.workerId,
          );
          restored.push(recovered);
          continue;
        }
        if (!isTerminalStatus(marker.status)) {
          
          
          
          
          
          
          
          
          const hold: UnknownStateWorker = {
            workerId: marker.workerId,
            parentSessionId: marker.parentSessionId,
            streamKey: marker.streamKey,
            title: marker.title,
            lastKnownStatus: marker.status,
            transcriptRef: marker.transcriptRef ?? marker.workerId,
            todoId: marker.todoId,
          };
          unknownState.push(hold);
          unknownStateHolds.set(hold.workerId, hold);
          continue;
        }
        
        
        const record: WorkerRecord = {
          workerId: marker.workerId,
          parentSessionId: marker.parentSessionId,
          streamKey: marker.streamKey,
          title: marker.title,
          status: marker.status,
          startedAtMs: marker.startedAtMs,
          toolCallCount: 0,
          transcriptRef: marker.transcriptRef,
          todoId: marker.todoId,
          
          
          redriveAttempts: marker.redriveAttempts ?? 0,
        };
        workers.set(record.workerId, record);
        
        
        
        if (
          marker.status !== "aborted" &&
          marker.todoId !== null &&
          todoLedger.get(marker.todoId) === undefined
        ) {
          todoLedger.create({
            sessionId: marker.parentSessionId,
            id: marker.todoId,
            title: marker.title,
            status: "in_progress",
            streamKey: marker.streamKey,
            
            
            redriveAttempts: marker.redriveAttempts ?? 0,
            
            
            ...(marker.external ? { external: marker.external } : {}),
            nowMs: marker.updatedAtMs,
          });
          todoLedger.linkWorker(
            marker.todoId,
            marker.workerId,
            marker.streamKey,
          );
        }
        restored.push(record);
      }
      
      
      if (restored.length > 0) {
        notifyRosterChanged(parentSessionId);
      }
      return { restored, unknownState };
    },

    listUnknownStateHolds(
      parentSessionId?: string,
    ): readonly UnknownStateWorker[] {
      const holds = [...unknownStateHolds.values()];
      
      if (parentSessionId === undefined) return holds;
      return holds.filter((hold) => hold.parentSessionId === parentSessionId);
    },

    async releaseUnknownStateHold(workerId: string): Promise<boolean> {
      const hold = unknownStateHolds.get(workerId);
      if (hold === undefined) return false;
      unknownStateHolds.delete(workerId);
      
      
      
      if (durability !== undefined) {
        await Promise.resolve(durability.deleteWorkerMarker(workerId));
        
        
        
        
        try {
          await Promise.resolve(durability.deleteWorkerSession?.(workerId));
        } catch (error) {
          try {
            console.warn(
              `[multitask-dispatcher] worker session row for ${workerId} could not be dropped:`,
              error,
            );
          } catch {
            
          }
        }
      }
      
      try {
        host.forgetWorkerWake?.(workerId);
      } catch {
        
      }
      return true;
    },

    wakeBus,
    dispose(): void {
      
      
      
      
      
      
      
      accessRelay.dispose();
      wakeBus.dispose();
    },
    todos: todoLedger,
    sendPeer(sessionId: string, envelope: PeerEnvelope): PeerSendAck {
      
      
      
      
      
      
      
      if (envelope.fromAgentId === sessionId) {
        return {
          ok: false,
          messageId: envelope.messageId,
          reason: "self-target",
          detail:
            "the target dispatcher session is the sender's own session; peer messages to yourself are refused",
        };
      }
      if (isLiveDispatcherSession !== undefined && !isLiveDispatcherSession(sessionId)) {
        
        
        
        
        
        
        
        const durablyMarked =
          isDurablyMarkedDispatcher !== undefined &&
          isDurablyMarkedDispatcher(sessionId);
        if (!durablyMarked) {
          return {
            ok: false,
            messageId: envelope.messageId,
            reason: "unknown-target",
            detail: `no live dispatcher session "${sessionId}" — the message was not delivered`,
          };
        }
      }
      const result = peerInbox.send(sessionId, envelope);
      if (!result.ack.ok || !result.appended) {
        
        return result.ack;
      }
      
      
      const priority = effectivePeerPriority(envelope);
      wakeBus.enqueuePeer({
        sessionId,
        notice: toPeerNotice(envelope, priority),
        effectivePriority: priority,
      });
      return result.ack;
    },
    listPendingPeers(sessionId: string): readonly PeerEnvelope[] {
      return peerInbox.listPending(sessionId);
    },
    peerInbox,
    resolveAccess(workerId: string, decision: AccessDecision): boolean {
      const resolved = accessRelay.resolve(workerId, decision);
      
      
      if (resolved) {
        const record = workers.get(workerId);
        if (record !== undefined) notifyRosterChanged(record.parentSessionId);
      }
      return resolved;
    },
    listPendingAccess(parentSessionId?: string): readonly AccessTicket[] {
      return accessRelay.listPending(parentSessionId);
    },
    clearSessionAccessPolicy(sessionId?: string): void {
      
      
      
      accessPolicy.clearSession(sessionId);
      
      
      reviewPosture.clearSession(sessionId);
    },
    accessPolicy,
    reviewPosture,
    settleRecords,
    cancelWaits(sessionId: string): void {
      settleRecords.cancelWaits(sessionId);
    },
    releaseWaits(sessionId: string, reason: AwaitReleasedReason): void {
      settleRecords.releaseWaits(sessionId, reason);
    },
    async awaitWorker(
      parentSessionId: string,
      workerId: string,
      timeoutMs: number | undefined,
      signal?: AbortSignal,
      _hooks?: AwaitWorkerHooks,
    ): Promise<AwaitWorkerOutcome> {
      
      
      const timeout = validateAwaitTimeout(timeoutMs);
      if (!timeout.ok) return timeout;
      const target = resolveAwaitTarget({
        callerSessionId: parentSessionId,
        targetId: workerId,
        getWorker: (id) => workers.get(id),
        ...(isLiveDispatcherSession !== undefined
          ? { isLiveDispatcherSession }
          : {}),
      });
      if (target.kind === "refused") return target.outcome;
      return settleRecords.wait(
        parentSessionId,
        workerId,
        timeout.timeoutMs,
        signal,
      );
    },
  };
}

export type {
  AccessDecision,
  AccessTicket,
  AwaitWorkerHooks,
  AwaitReleasedReason,
  AwaitWorkerOutcome,
  AwaitWorkerRefusal,
  CreateTodoInput,
  PeerEnvelope,
  PeerInbox,
  PeerInboxOptions,
  PeerSendAck,
  ReconcileReport,
  ReviewPostureTable,
  SettleRecord,
  SettleRecords,
  SpawnRequest,
  SpawnResult,
  SteerResult,
  StopResult,
  TodoExternalOrigin,
  TodoItem,
  TodoLedger,
  WorkerRecord,
  WorkerStatus,
  WorkerSummary,
};
export type { DurabilityPort, RebuildReport };
