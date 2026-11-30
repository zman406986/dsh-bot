import type { DshHost } from "./dsh-host.js";
import {
  isTerminalStatus,
  type AdoptSpawnedWorkerRequest,
  type SettledEvent,
  type SpawnRequest,
  type SpawnResult,
  type SteerResult,
  type StopResult,
  type WorkerRecord,
  type WorkerStatus,
  type WorkerSummary,
} from "./types.js";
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
  
  readonly enqueuedAtMs?: number;
  
  readonly origin?: string;
}


export type EnqueueExternalJobResult =
  | { readonly ok: true; readonly todoId: string }
  | { readonly ok: false; readonly reason: "duplicate-job" };







export type UnknownStateReleaseOutcome =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly reason: "not-held" | "hold-release-failed";
      readonly detail: string;
    };







export interface UnknownStateHoldSweepEntry {
  readonly workerId: string;
  readonly streamKey: string;
  readonly outcome: UnknownStateReleaseOutcome;
}







export interface RedriveReport {
  readonly redriven: readonly TodoItem[];
  readonly lost: readonly TodoItem[];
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











export interface MultitaskSteerOptions {
  
  readonly retryDelayMs?: number;
  
  readonly maxRetries?: number;
  
  readonly schedule?: (fn: () => void, ms: number) => () => void;
}


export interface MultitaskOptions {
  




  readonly durability?: DurabilityPort;
  
  readonly wake?: MultitaskWakeOptions;
  
  readonly peer?: PeerInboxOptions;
  











  readonly onRosterChanged?: (
    parentSessionId: string,
  ) => void | Promise<void>;
  




  readonly maxRedrives?: number;
  








  readonly isLiveDispatcherSession?: (sessionId: string) => boolean;
  












  readonly isDurablyMarkedDispatcher?: (sessionId: string) => boolean;
  









  readonly canSeePeer?: (fromSessionId: string, toSessionId: string) => boolean;
  














  readonly findDurableWorker?: (
    workerId: string,
  ) => { readonly parentSessionId: string } | undefined;
  










  readonly onInboxJobResolved?: (
    resolution: InboxJobResolution,
  ) => void | Promise<void>;
  
  readonly awaits?: MultitaskAwaitOptions;
  
  readonly steer?: MultitaskSteerOptions;
  





  readonly isAgentAlive?: (workerId: string) => boolean;
  
  readonly now?: () => number;
}







export const DORMANT_WAKE_IN_FLIGHT_TTL_MS = 10 * 60_000;






export interface Multitask {
  






  spawnWorker(request: SpawnRequest): Promise<SpawnResult>;
  









  abortWorker(workerId: string): Promise<StopResult>;
  











  steerWorker(workerId: string, message: string): Promise<SteerResult>;
  












  reclaimWorker(workerId: string, parentSessionId: string): boolean;
  














  adoptSpawnedWorker(request: AdoptSpawnedWorkerRequest): boolean;
  




  noteTurnStarted(workerId: string): void;
  
  noteSteerReceived(workerId: string): void;
  
  noteSteerInjected(workerId: string): void;
  
  noteToolCall(workerId: string): void;
  



  listWorkers(parentSessionId: string): WorkerSummary[];
  getWorker(workerId: string, runId?: string): WorkerRecord | undefined;
  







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
  







  releaseUnknownStateHoldOutcome(
    workerId: string,
  ): Promise<UnknownStateReleaseOutcome>;
  


























  sweepUnknownStateHolds(
    parentSessionId: string,
  ): Promise<readonly UnknownStateHoldSweepEntry[]>;
  





  readonly wakeBus: WakeBus;
  






  dispose(): void;
  









  sendPeer(sessionId: string, envelope: PeerEnvelope): PeerSendAck;
  






  canSeePeer(fromSessionId: string, toSessionId: string): boolean;
  
  listPendingPeers(sessionId: string): readonly PeerEnvelope[];
  


  readonly peerInbox: PeerInbox;
  
  readonly todos: TodoLedger;
  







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
  const canSeePeerOption = options?.canSeePeer;
  




  function canSeePeer(fromSessionId: string, toSessionId: string): boolean {
    
    
    if (fromSessionId === toSessionId) return false;
    if (canSeePeerOption === undefined) return true;
    try {
      return canSeePeerOption(fromSessionId, toSessionId);
    } catch {
      return false;
    }
  }
  const workers = new Map<string, WorkerRecord>();
  
  const priorWorkerRuns = new Map<string, Map<string, WorkerRecord>>();
  






  const liveByStreamKey = new Map<string, string>();
  









  const inFlightStreamKeys = new Set<string>();
  











  const unknownStateHolds = new Map<string, UnknownStateWorker>();
  







  const adoptedAwaitingMarker = new Map<string, string>();
  








  const pendingSettles = new Map<string, SettledEvent>();
  






  const pendingTurnStarts = new Set<string>();
  




  const steerSendInFlight = new Set<string>();
  







  const dormantWakeInFlight = new Map<string, number>();
  const nowMs = options?.now ?? Date.now;
  





  const steerBoundaryDeferred = new Set<string>();
  
  const steerRetryTimers = new Map<string, () => void>();
  
  const steerRetryAttempts = new Map<string, number>();
  const steerOptions = options?.steer;
  const steerRetryDelayMs = steerOptions?.retryDelayMs ?? 100;
  const steerMaxRetries = steerOptions?.maxRetries ?? 2;
  const steerSchedule =
    steerOptions?.schedule ??
    ((fn: () => void, ms: number): (() => void) => {
      const handle = setTimeout(fn, ms);
      return () => clearTimeout(handle);
    });
  const steerQueue: SteerQueue = createSteerQueue();
  const todoLedger: TodoLedger = createTodoLedger();
  





  let durableTodoIdsReserved = false;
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
      
      
      
      
      
      
      
      return host.requestDispatcherWakeup(sessionId, origin);
    },
    onInterrupt: (sessionId) => {
      
      
      if (typeof host.requestDispatcherInterrupt === "function") {
        return host.requestDispatcherInterrupt(sessionId);
      }
    },
    onDrain: (event) => {
      
      
      if (event.source !== "peer" || event.peerMessages === undefined) return;
      for (const notice of event.peerMessages) {
        peerInbox.markDelivered(event.sessionId, notice.messageId);
      }
    },
  });
  
  
  const awaits = options?.awaits;
  const settleRecords: SettleRecords = createSettleRecords({
    ...(awaits?.now !== undefined ? { now: awaits.now } : {}),
    ...(awaits?.schedule !== undefined ? { schedule: awaits.schedule } : {}),
    ...(options?.isAgentAlive !== undefined
      ? { isAgentAlive: options.isAgentAlive }
      : {}),
  });
  





  function warnBestEffort(what: string, error: unknown): void {
    try {
      console.warn(`[multitask-dispatcher] ${what}:`, error);
    } catch {
      
    }
  }

  







  function durabilityBestEffort(
    what: string,
    run: () => void | Promise<void>,
  ): void {
    try {
      const result = run();
      if (result === undefined) return;
      void Promise.resolve(result).catch((error: unknown) => {
        warnBestEffort(what, error);
      });
    } catch (error) {
      warnBestEffort(what, error);
    }
  }

  
  function notifyRosterChanged(parentSessionId: string): void {
    const observer = options?.onRosterChanged;
    if (observer === undefined) return;
    try {
      const result = observer(parentSessionId);
      if (result !== undefined) {
        
        
        void Promise.resolve(result).catch(() => {
          
        });
      }
    } catch {
      
    }
  }

  






  function forgetWorkerWake(workerId: string): void {
    adoptedAwaitingMarker.delete(workerId);
    pendingTurnStarts.delete(workerId);
    try {
      host.forgetWorkerWake?.(workerId);
    } catch {
      
    }
    if (durability === undefined) return;
    durabilityBestEffort(
      `worker session row for ${workerId} could not be dropped`,
      () => durability.deleteWorkerSession?.(workerId),
    );
  }

  




  function fireInboxHook(resolution: InboxJobResolution): void {
    const hook = options?.onInboxJobResolved;
    if (hook === undefined) return;
    try {
      const result = hook(resolution);
      if (result !== undefined) {
        void Promise.resolve(result).catch(() => {
          
        });
      }
    } catch {
      
    }
  }

  
  function todoExternalOf(
    todoId: string | null,
  ): TodoExternalOrigin | undefined {
    if (todoId === null) return undefined;
    return todoLedger.get(todoId)?.external ?? undefined;
  }

  





  function deliveredOf(todoId: string | null): boolean {
    return todoId !== null && todoLedger.get(todoId)?.delivered === true;
  }

  






  function dropObligationMarker(workerId: string | null): void {
    if (durability === undefined || workerId === null) return;
    durabilityBestEffort(
      `worker marker for ${workerId} could not be dropped`,
      () => durability.deleteWorkerMarker(workerId),
    );
  }

  










  function upsertDeliveredTombstone(workerId: string | null): void {
    if (durability === undefined || workerId === null) return;
    const record = workers.get(workerId);
    if (record === undefined) return;
    durabilityBestEffort(
      `worker marker for ${workerId} could not be acked`,
      () =>
        durability.writeWorkerMarker(
          toDurableMarker(record, todoExternalOf(record.todoId), true),
        ),
    );
  }

  






  function alreadySettledDetail(record: WorkerRecord): string {
    const base = `worker ${record.workerId} is not running; it may already be done`;
    const todoId = record.todoId;
    if (todoId === null) return base;
    const todo = todoLedger.get(todoId);
    if (todo === undefined || todo.delivered) return base;
    return `${base}; todo ${todoId} still owes delivery; close it with deliver_result(todo_id="${todoId}")`;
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

  





  function applyTurnStarted(workerId: string): void {
    const next = transition(workerId, { type: "turn-started" });
    if (next === undefined) return;
    const record = workers.get(workerId);
    if (record?.todoId != null) {
      todoLedger.markInProgress(record.todoId);
    }
  }

  























  function promoteSettledTodo(record: WorkerRecord): void {
    if (record.todoId === null) return;
    const todo = todoLedger.get(record.todoId);
    if (todo === undefined) return;
    if (todo.workerId !== null && todo.workerId !== record.workerId) return;
    todoLedger.markInProgress(record.todoId);
  }

  
  function cancelLinkedTodo(record: WorkerRecord): void {
    if (record.todoId === null) return;
    
    
    const todo = todoLedger.get(record.todoId);
    
    
    
    
    
    if (todo?.delivered === true) return;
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

  









  async function reserveDurableTodoIds(): Promise<void> {
    if (durableTodoIdsReserved || durability === undefined) return;
    try {
      const listed = durability.listWorkerMarkers?.();
      if (listed === undefined) return;
      for (const marker of await Promise.resolve(listed)) {
        if (marker.todoId !== null) todoLedger.reserveId(marker.todoId);
      }
      durableTodoIdsReserved = true;
    } catch (error) {
      warnBestEffort(
        "durable worker markers could not be listed for todo id reservation",
        error,
      );
    }
  }

  







  function restoreLedgerLink(args: {
    readonly workerId: string;
    readonly sessionId: string;
    readonly title: string;
    readonly streamKey: string;
    readonly todoId: string | null;
    



    readonly status: "pending" | "in_progress";
    readonly redriveAttempts: number;
    






    readonly delivered?: boolean;
    readonly lost?: boolean;
    readonly external?: TodoExternalOrigin;
    readonly nowMs?: number;
  }): void {
    if (args.todoId === null) return;
    const existing = todoLedger.get(args.todoId);
    
    
    
    
    
    
    if (existing !== undefined && existing.sessionId === args.sessionId) return;
    const todo = todoLedger.create({
      sessionId: args.sessionId,
      ...(existing === undefined ? { id: args.todoId } : {}),
      title: args.title,
      status: args.status,
      streamKey: args.streamKey,
      
      
      redriveAttempts: args.redriveAttempts,
      ...(args.external !== undefined ? { external: args.external } : {}),
      ...(args.nowMs !== undefined ? { nowMs: args.nowMs } : {}),
    });
    todoLedger.linkWorker(todo.id, args.workerId, args.streamKey);
    
    
    
    if (args.delivered === true) {
      todoLedger.markDelivered(todo.id, args.nowMs);
    } else if (args.lost === true) {
      todoLedger.markLost(todo.id, "max-redrives", args.nowMs);
    }
    if (todo.id === args.todoId) return;
    
    
    
    const record = workers.get(args.workerId);
    if (record === undefined) return;
    record.todoId = todo.id;
    if (durability !== undefined) {
      durabilityBestEffort(
        `worker marker for ${args.workerId} could not be re-linked to ${todo.id}`,
        () =>
          durability.writeWorkerMarker(
            toDurableMarker(record, args.external ?? null, args.delivered === true),
          ),
      );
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
      
      
      redriveTurn: wake.deliveryRedrive === true,
      workers: [...[...priorWorkerRuns.values()].flatMap((runs) => [...runs.values()]), ...workers.values()]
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

  











  function persistRedriveCharges(toRedrive: readonly TodoItem[]): void {
    for (const todo of toRedrive) {
      const current = todo.workerId !== null ? workers.get(todo.workerId) : undefined;
      const record = current?.todoId === todo.id ? current :
        todo.workerId !== null ? [...(priorWorkerRuns.get(todo.workerId)?.values() ?? [])].find((run) => run.todoId === todo.id) : undefined;
      if (record === undefined) continue;
      record.redriveAttempts = todo.redriveAttempts;
      if (durability !== undefined && record === current) {
        durabilityBestEffort(
          `worker marker for ${record.workerId} could not be written`,
          () =>
            durability.writeWorkerMarker(
              toDurableMarker(record, todoExternalOf(record.todoId), deliveredOf(record.todoId)),
            ),
        );
      }
    }
  }

  









  function applySettle(event: SettledEvent): boolean {
    const current = workers.get(event.workerId);
    if (current?.runId !== undefined && current.runId !== event.runId) return false;
    const next = transition(event.workerId, {
      type: "settled",
      status: event.status,
    });
    
    if (next === undefined) return false;
    const record = workers.get(event.workerId);
    if (record === undefined) return false;
    if (event.transcriptRef !== undefined) {
      record.transcriptRef = event.transcriptRef;
    }
    
    
    steerQueue.clear(event.workerId);
    clearSteerRetry(event.workerId);
    steerBoundaryDeferred.delete(event.workerId);
    
    
    
    
    const alreadyDelivered =
      record.todoId !== null &&
      todoLedger.get(record.todoId)?.delivered === true;
    
    
    if (event.status === "aborted") {
      cancelLinkedTodo(record);
      if (durability !== undefined) {
        durabilityBestEffort(
          `worker marker for ${record.workerId} could not be dropped`,
          () => durability.deleteWorkerMarker(record.workerId),
        );
      }
    } else {
      
      
      
      
      
      
      
      
      promoteSettledTodo(record);
      
      
      
      
      if (event.status === "error" && !alreadyDelivered) {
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
      if (durability !== undefined && !alreadyDelivered) {
        
        
        
        
        
        
        
        
        
        
        
        
        durabilityBestEffort(
          `worker marker for ${record.workerId} could not be written`,
          () =>
            durability.writeWorkerMarker(
              toDurableMarker(record, todoExternalOf(record.todoId), deliveredOf(record.todoId)),
            ),
        );
      }
    }
    
    
    
    
    forgetWorkerWake(record.workerId);
    
    
    
    
    settleRecords.record(record.parentSessionId, {
      workerId: event.workerId,
      ...(record.runId !== undefined ? { runId: record.runId } : {}),
      status: event.status,
      resultText: clampReport(event.report, {
        transcriptRef: record.transcriptRef,
      }),
      settledAtMs: Date.now(),
    });
    
    
    
    
    
    return true;
  }

  host.onWorkerSettled((event) => {
    
    
    
    
    
    
    if (
      workers.get(event.workerId) === undefined &&
      adoptedAwaitingMarker.has(event.workerId)
    ) {
      if (!pendingSettles.has(event.workerId)) {
        pendingSettles.set(event.workerId, event);
      }
      return;
    }
    applySettle(event);
  });

  
  function cancelSteerRetryTimer(workerId: string): void {
    const cancel = steerRetryTimers.get(workerId);
    if (cancel === undefined) return;
    steerRetryTimers.delete(workerId);
    try {
      cancel();
    } catch {
      
    }
  }

  
  function clearSteerRetry(workerId: string): void {
    cancelSteerRetryTimer(workerId);
    steerRetryAttempts.delete(workerId);
  }

  





  function scheduleSteerRetry(workerId: string): void {
    if (steerRetryTimers.has(workerId)) return;
    const spent = steerRetryAttempts.get(workerId) ?? 0;
    if (spent >= steerMaxRetries) return;
    steerRetryAttempts.set(workerId, spent + 1);
    const cancel = steerSchedule(() => {
      steerRetryTimers.delete(workerId);
      
      
      
      void attemptSteerSend(workerId, true);
    }, steerRetryDelayMs);
    steerRetryTimers.set(workerId, cancel);
  }

  













  function attemptSteerSend(
    workerId: string,
    fromRetry = false,
  ): Promise<void> | undefined {
    const record = workers.get(workerId);
    if (record === undefined || record.status !== "steering") {
      clearSteerRetry(workerId);
      steerSendInFlight.delete(workerId);
      steerBoundaryDeferred.delete(workerId);
      return undefined;
    }
    const pending = steerQueue.peek(workerId);
    if (pending === undefined) {
      clearSteerRetry(workerId);
      steerSendInFlight.delete(workerId);
      steerBoundaryDeferred.delete(workerId);
      return undefined;
    }
    if (steerSendInFlight.has(workerId)) {
      
      
      
      
      steerBoundaryDeferred.add(workerId);
      return undefined;
    }
    
    
    if (fromRetry) {
      cancelSteerRetryTimer(workerId);
    } else {
      clearSteerRetry(workerId);
    }
    steerSendInFlight.add(workerId);
    const onFailure = (error: unknown): void => {
      steerSendInFlight.delete(workerId);
      
      
      steerBoundaryDeferred.delete(workerId);
      
      
      
      
      
      warnBestEffort(
        `steer for ${workerId} could not be delivered; it stays parked`,
        error,
      );
      scheduleSteerRetry(workerId);
    };
    let result: void | Promise<void>;
    try {
      result = host.sendMessage(workerId, wrapParentCorrection(pending));
    } catch (error) {
      onFailure(error);
      return undefined;
    }
    return Promise.resolve(result).then(
      () => {
        steerSendInFlight.delete(workerId);
        clearSteerRetry(workerId);
        const replaced = steerQueue.peek(workerId) !== pending;
        if (!replaced) steerQueue.pop(workerId);
        
        
        
        
        
        if (steerQueue.peek(workerId) === undefined) {
          steerBoundaryDeferred.delete(workerId);
          transition(workerId, { type: "steer-injected" });
        } else if (steerBoundaryDeferred.delete(workerId)) {
          void attemptSteerSend(workerId);
        }
      },
      onFailure,
    );
  }

  host.onStepBoundary((workerId) => attemptSteerSend(workerId));

  





  async function releaseHold(
    workerId: string,
  ): Promise<UnknownStateReleaseOutcome> {
    const hold = unknownStateHolds.get(workerId);
    if (hold === undefined) {
      return {
        ok: false,
        reason: "not-held",
        detail: `no unknown-state hold for worker ${workerId}`,
      };
    }
    
    
    
    
    
    
    
    if (durability !== undefined) {
      try {
        await Promise.resolve(durability.deleteWorkerMarker(workerId));
      } catch (error) {
        warnBestEffort(
          `worker marker for ${workerId} could not be dropped; the hold was not released`,
          error,
        );
        return {
          ok: false,
          reason: "hold-release-failed",
          detail:
            `the durable marker for ${workerId} could not be dropped; ` +
            `the stream key is still held and the release can be retried`,
        };
      }
      
      
      
      
      try {
        await Promise.resolve(durability.deleteWorkerSession?.(workerId));
      } catch (error) {
        warnBestEffort(
          `worker session row for ${workerId} could not be dropped`,
          error,
        );
      }
    }
    unknownStateHolds.delete(workerId);
    
    try {
      host.forgetWorkerWake?.(workerId);
    } catch {
      
    }
    return { ok: true };
  }

  
































  async function holdIsDormantResumable(workerId: string): Promise<boolean> {
    
    
    if (findDurableWorker?.(workerId) !== undefined) return true;
    if (durability === undefined) return false;
    if (durability.readWorkerSession === undefined) return false;
    try {
      const row = await Promise.resolve(
        durability.readWorkerSession(workerId),
      );
      return row !== undefined;
    } catch (error) {
      warnBestEffort(
        `worker session row for ${workerId} could not be read; the hold was kept`,
        error,
      );
      return true;
    }
  }

  







  function dropQueuedWakesForDelivered(todo: TodoItem): void {
    if (todo.workerId !== null) {
      wakeBus.dropSettledWorker(todo.sessionId, todo.workerId);
    }
    const otherOwed = todoLedger.list(todo.sessionId).some((item) => {
      if (item.status !== "in_progress" || item.delivered) return false;
      if (item.workerId === null) return false;
      const worker = workers.get(item.workerId);
      return worker !== undefined && isTerminalStatus(worker.status);
    });
    if (!otherOwed) {
      wakeBus.dropPendingRedrive(todo.sessionId);
    }
  }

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
            
            
            
            
            
            ...(request.model !== undefined ? { model: request.model } : {}),
            
            
            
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
          if (!isTerminalStatus(record.status)) {
            try {
              await Promise.resolve(
                durability.writeWorkerMarker(
                  toDurableMarker(record, todoExternalOf(record.todoId), deliveredOf(record.todoId)),
                ),
              );
            } catch (error) {
              warnBestEffort(
                `worker marker for ${workerId} could not be written`,
                error,
              );
            }
          }
          
          
          
          
          
          
          
          
          
          
          
          
          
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
          detail: alreadySettledDetail(record),
        };
      }
      const next = transition(workerId, { type: "aborted" });
      if (next === undefined) {
        
        return {
          ok: false,
          reason: "already-settled",
          detail: alreadySettledDetail(record),
        };
      }
      
      steerQueue.clear(workerId);
      clearSteerRetry(workerId);
      steerBoundaryDeferred.delete(workerId);
      
      cancelLinkedTodo(record);
      
      if (durability !== undefined) {
        durabilityBestEffort(
          `worker marker for ${workerId} could not be dropped`,
          () => durability.deleteWorkerMarker(workerId),
        );
      }
      
      
      
      forgetWorkerWake(workerId);
      
      
      try {
        await host.interruptWorker(workerId);
      } catch (error) {
        
        
        
        
        warnBestEffort(`interrupt for stopped worker ${workerId} failed`, error);
      }
      return { ok: true };
    },

    async steerWorker(workerId: string, message: string): Promise<SteerResult> {
      const record = workers.get(workerId);
      if (record === undefined) {
        
        
        
        
        
        
        
        const durable = findDurableWorker?.(workerId);
        if (durable !== undefined) {
          const wake = host.wakeDormantWorker;
          if (wake !== undefined) {
            
            
            
            
            
            
            
            const markedAt = dormantWakeInFlight.get(workerId);
            if (
              markedAt !== undefined &&
              nowMs() - markedAt < DORMANT_WAKE_IN_FLIGHT_TTL_MS
            ) {
              return {
                ok: false,
                reason: "already-reviving",
                detail: `a dormant revive for worker ${workerId} is already in flight; the correction rides it`,
              };
            }
            dormantWakeInFlight.set(workerId, nowMs());
            try {
              await wake.call(host, workerId, wrapParentCorrection(message));
            } catch (error) {
              dormantWakeInFlight.delete(workerId);
              throw error;
            }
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
        try {
          await host.interruptWorker(workerId);
        } catch (error) {
          
          
          
          
          warnBestEffort(
            `interrupt for steered worker ${workerId} failed; the correction stays parked`,
            error,
          );
        }
        
        
        
        
        
        
        const current = workers.get(workerId);
        if (current !== undefined && isTerminalStatus(current.status)) {
          steerQueue.clear(workerId);
          clearSteerRetry(workerId);
          steerBoundaryDeferred.delete(workerId);
        }
      }
      
      return { ok: true };
    },

    noteTurnStarted(workerId: string): void {
      if (!workers.has(workerId)) {
        
        
        
        
        if (adoptedAwaitingMarker.has(workerId)) {
          pendingTurnStarts.add(workerId);
        }
        return;
      }
      applyTurnStarted(workerId);
    },

    reclaimWorker(workerId: string, parentSessionId: string): boolean {
      
      
      
      
      const hold = unknownStateHolds.get(workerId);
      if (hold === undefined) {
        
        
        
        
        
        if (!workers.has(workerId)) {
          adoptedAwaitingMarker.set(workerId, parentSessionId);
          
          
          dormantWakeInFlight.delete(workerId);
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
        
        
        redriveAttempts: hold.redriveAttempts ?? 0,
        ...(hold.runId !== undefined ? { runId: hold.runId } : {}),
      });
      
      dormantWakeInFlight.delete(workerId);
      
      
      
      
      restoreLedgerLink({
        workerId,
        sessionId: parentSessionId,
        title: hold.title,
        streamKey: hold.streamKey,
        todoId: hold.todoId,
        status:
          hold.lastKnownStatus === "spawned" ? "pending" : "in_progress",
        redriveAttempts: hold.redriveAttempts ?? 0,
        
        
        ...(hold.external !== undefined ? { external: hold.external } : {}),
      });
      
      
      liveByStreamKey.set(
        liveStreamKeyId(parentSessionId, hold.streamKey),
        workerId,
      );
      notifyRosterChanged(parentSessionId);
      return true;
    },

    





    adoptSpawnedWorker(request: AdoptSpawnedWorkerRequest): boolean {
      const workerId = request.workerId;
      const parentSessionId = request.parentSessionId;
      if (workerId === "" || parentSessionId === "") return false;
      const previous = workers.get(workerId);
      const runId = request.runId;
      if (runId !== undefined && runId.length === 0) return false;
      if (priorWorkerRuns.get(workerId)?.has(runId ?? "")) return false;
      if (previous !== undefined) {
        if (previous.parentSessionId !== parentSessionId) return false;
        
        if (previous.runId === undefined && runId !== undefined && !isTerminalStatus(previous.status)) {
          previous.runId = runId;
          if (durability !== undefined) {
            durabilityBestEffort(
              `worker marker for ${workerId} could not be tagged`,
              () => durability.writeWorkerMarker(toDurableMarker(previous, todoExternalOf(previous.todoId), deliveredOf(previous.todoId))),
            );
            durabilityBestEffort(
              `worker session row for ${workerId} could not be tagged`,
              () => durability.writeWorkerSession?.({ sessionId: workerId, parentSessionId, runId }),
            );
          }
          return false;
        }
        
        if (runId === undefined || previous.runId === runId || !isTerminalStatus(previous.status)) return false;
      }
      const label = request.label?.trim();
      const title =
        label !== undefined && label.length > 0
          ? label
          : `Worker ${workerId.slice(0, 8)}`;
      
      
      
      
      
      const streamKey = workerId;
      
      
      const todo = todoLedger.create({
        sessionId: parentSessionId,
        title,
        status: "pending",
      });
      const record: WorkerRecord = {
        workerId,
        parentSessionId,
        streamKey,
        title,
        status: "spawned",
        startedAtMs: Date.now(),
        toolCallCount: 0,
        transcriptRef: null,
        todoId: todo.id,
        redriveAttempts: 0,
        ...(runId !== undefined ? { runId } : {}),
      };
      if (previous?.runId !== undefined) {
        let history = priorWorkerRuns.get(workerId);
        if (history === undefined) {
          history = new Map<string, WorkerRecord>();
          priorWorkerRuns.set(workerId, history);
        }
        history.set(previous.runId, previous);
      }
      workers.set(workerId, record);
      
      dormantWakeInFlight.delete(workerId);
      
      todoLedger.linkWorker(todo.id, workerId, streamKey);
      
      
      
      
      if (durability !== undefined) {
        try {
          host.rememberWorkerWake?.(workerId, parentSessionId);
        } catch {
          
        }
        durabilityBestEffort(
          `worker marker for ${workerId} could not be written`,
          () => durability.writeWorkerMarker(toDurableMarker(record, null, deliveredOf(record.todoId))),
        );
        durabilityBestEffort(
          `worker session row for ${workerId} could not be written`,
          () =>
            durability.writeWorkerSession?.({
              sessionId: workerId,
              parentSessionId,
              ...(runId !== undefined ? { runId } : {}),
            }),
        );
      }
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

    getWorker(workerId: string, runId?: string): WorkerRecord | undefined {
      const current = workers.get(workerId);
      if (runId === undefined || current?.runId === runId) return current;
      return priorWorkerRuns.get(workerId)?.get(runId);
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
          ...(input.enqueuedAtMs !== undefined ? { enqueuedAtMs: input.enqueuedAtMs } : {}),
          ...(input.origin !== undefined ? { origin: input.origin } : {}),
        },
      });
      notifyRosterChanged(input.sessionId);
      return { ok: true, todoId: todo.id };
    },

    listTodos(sessionId: string): TodoItem[] {
      return todoLedger.list(sessionId);
    },

    markDelivered(todoId: string, replyText?: string): boolean {
      const before = todoLedger.get(todoId);
      if (before === undefined) return false;
      
      
      
      
      
      
      
      if (before.delivered) {
        
        
        
        
        
        if (before.workerId === null || workers.get(before.workerId)?.todoId === before.id) {
          dropQueuedWakesForDelivered(before);
          
          upsertDeliveredTombstone(before.workerId);
          dropObligationMarker(before.workerId);
        }
        return true;
      }
      const ok = todoLedger.markDelivered(todoId);
      if (!ok) return false;
      
      const todo = todoLedger.get(todoId);
      if (todo !== undefined) {
        
        
        if (todo.workerId === null || workers.get(todo.workerId)?.todoId === todo.id) {
          dropQueuedWakesForDelivered(todo);
        }
        notifyRosterChanged(todo.sessionId);
      }
      
      
      
      if (todo?.workerId == null || workers.get(todo.workerId)?.todoId === todo.id) {
        upsertDeliveredTombstone(todo?.workerId ?? null);
        dropObligationMarker(todo?.workerId ?? null);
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
        };
      const report = runReconcile(sessionId, effectiveWake);
      todoLedger.apply(report.mutations);
      
      persistRedriveCharges(report.toRedrive);
      
      
      notifyRosterChanged(sessionId);
      return report;
    },

    drainWake(sessionId: string): DrainedWake | undefined {
      const wake = wakeBus.drain(sessionId);
      if (wake === undefined) return undefined;
      const reconcile = runReconcile(sessionId, wake);
      todoLedger.apply(reconcile.mutations);
      
      persistRedriveCharges(reconcile.toRedrive);
      notifyRosterChanged(sessionId);
      return { wake, reconcile };
    },

    redriveUndelivered(sessionId: string): RedriveReport {
      
      
      
      
      
      const pendingWake = wakeBus.peekPending(sessionId);
      const effectiveWake: WakeEvent = pendingWake ?? {
        sessionId,
        source: "timer",
        settledWorkers: [],
      };
      const report = runReconcile(sessionId, effectiveWake);
      todoLedger.apply(report.mutations);
      
      persistRedriveCharges(report.toRedrive);
      
      
      
      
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
      
      
      
      
      await reserveDurableTodoIds();
      const markers = await Promise.resolve(
        durability.readWorkerMarkers(parentSessionId),
      );
      for (const marker of markers) {
        
        if (workers.has(marker.workerId)) continue;
        
        
        
        
        
        if (adoptedAwaitingMarker.has(marker.workerId)) {
          adoptedAwaitingMarker.delete(marker.workerId);
          
          
          
          const observedRunning = pendingTurnStarts.delete(marker.workerId);
          const recovered: WorkerRecord = {
            workerId: marker.workerId,
            ...(marker.runId !== undefined ? { runId: marker.runId } : {}),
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
          
          
          
          restoreLedgerLink({
            workerId: marker.workerId,
            sessionId: marker.parentSessionId,
            title: marker.title,
            streamKey: marker.streamKey,
            todoId: marker.todoId,
            status: marker.status === "spawned" ? "pending" : "in_progress",
            redriveAttempts: marker.redriveAttempts ?? 0,
            ...(marker.external !== undefined
              ? { external: marker.external }
              : {}),
            nowMs: marker.updatedAtMs,
          });
          
          
          
          
          if (observedRunning) {
            applyTurnStarted(recovered.workerId);
          }
          
          
          
          
          
          
          
          const buffered = pendingSettles.get(marker.workerId);
          if (buffered !== undefined) {
            pendingSettles.delete(marker.workerId);
            applySettle(buffered);
          }
          restored.push(recovered);
          continue;
        }
        if (!isTerminalStatus(marker.status)) {
          
          
          
          
          
          
          
          
          const hold: UnknownStateWorker = {
            workerId: marker.workerId,
            ...(marker.runId !== undefined ? { runId: marker.runId } : {}),
            parentSessionId: marker.parentSessionId,
            streamKey: marker.streamKey,
            title: marker.title,
            lastKnownStatus: marker.status,
            transcriptRef: marker.transcriptRef ?? marker.workerId,
            todoId: marker.todoId,
            
            
            redriveAttempts: marker.redriveAttempts ?? 0,
            
            
            
            ...(marker.external !== undefined
              ? { external: marker.external }
              : {}),
          };
          unknownState.push(hold);
          unknownStateHolds.set(hold.workerId, hold);
          continue;
        }
        
        
        const record: WorkerRecord = {
          workerId: marker.workerId,
          ...(marker.runId !== undefined ? { runId: marker.runId } : {}),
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
        
        
        
        if (marker.status !== "aborted") {
          
          
          const attempts = marker.redriveAttempts ?? 0;
          const max = options?.maxRedrives ?? MAX_DELIVERY_REDRIVES;
          let delivered = false;
          let lost = false;
          if (marker.delivered === true) {
            
            delivered = true;
          } else if (marker.delivered === undefined) {
            
            
            
            
            
            delivered = true;
          } else if (attempts >= max) {
            
            
            lost = true;
          }
          
          
          restoreLedgerLink({
            workerId: marker.workerId,
            sessionId: marker.parentSessionId,
            title: marker.title,
            streamKey: marker.streamKey,
            todoId: marker.todoId,
            status: "in_progress",
            
            
            redriveAttempts: attempts,
            ...(delivered ? { delivered: true } : {}),
            ...(lost ? { lost: true } : {}),
            
            
            ...(marker.external !== undefined
              ? { external: marker.external }
              : {}),
            nowMs: marker.updatedAtMs,
          });
        }
        restored.push(record);
      }
      
      
      
      
      
      
      
      for (const workerId of [...pendingSettles.keys()]) {
        if (workers.has(workerId)) continue;
        if (adoptedAwaitingMarker.get(workerId) === parentSessionId) {
          pendingSettles.delete(workerId);
        }
      }
      
      
      
      for (const workerId of [...pendingTurnStarts]) {
        if (workers.has(workerId)) continue;
        if (adoptedAwaitingMarker.get(workerId) === parentSessionId) {
          pendingTurnStarts.delete(workerId);
        }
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
      const outcome = await releaseHold(workerId);
      return outcome.ok;
    },

    releaseUnknownStateHoldOutcome(
      workerId: string,
    ): Promise<UnknownStateReleaseOutcome> {
      return releaseHold(workerId);
    },

    async sweepUnknownStateHolds(
      parentSessionId: string,
    ): Promise<readonly UnknownStateHoldSweepEntry[]> {
      
      
      
      const held = [...unknownStateHolds.values()].filter(
        (hold) => hold.parentSessionId === parentSessionId,
      );
      const visited: UnknownStateHoldSweepEntry[] = [];
      for (const hold of held) {
        
        
        
        
        
        
        
        if (workers.has(hold.workerId)) continue;
        if (!unknownStateHolds.has(hold.workerId)) continue;
        
        
        
        
        
        
        
        
        
        if (await holdIsDormantResumable(hold.workerId)) continue;
        
        
        
        if (workers.has(hold.workerId)) continue;
        if (!unknownStateHolds.has(hold.workerId)) continue;
        const outcome = await releaseHold(hold.workerId);
        visited.push({
          workerId: hold.workerId,
          streamKey: hold.streamKey,
          outcome,
        });
      }
      return visited;
    },

    wakeBus,
    dispose(): void {
      
      
      
      wakeBus.dispose();
      
      for (const workerId of [...steerRetryTimers.keys()]) {
        clearSteerRetry(workerId);
      }
      steerBoundaryDeferred.clear();
    },
    todos: todoLedger,
    canSeePeer,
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
      
      
      
      
      
      if (!canSeePeer(envelope.fromAgentId, sessionId)) {
        return {
          ok: false,
          messageId: envelope.messageId,
          reason: "unknown-target",
          detail: `no live dispatcher session "${sessionId}" — the message was not delivered`,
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
      
      
      
      
      
      
      const record = workers.get(workerId);
      if (
        record !== undefined &&
        isTerminalStatus(record.status) &&
        settleRecords.lookup(parentSessionId, workerId, record.runId) === undefined
      ) {
        return {
          ok: true,
          status: "settled",
          workerStatus: record.status,
          result: "",
          
          
          settledAtMs: Date.now(),
          waitedMs: 0,
        };
      }
      return settleRecords.wait(
        parentSessionId,
        workerId,
        timeout.timeoutMs,
        signal,
        record?.runId,
      );
    },
  };
}

export type {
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
