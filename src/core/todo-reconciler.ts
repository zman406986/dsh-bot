import { isTerminalStatus, type WorkerSummary } from "./types.js";
import type { WakeEvent } from "./wake-bus.js";










export type TodoStatus =
  | "pending"
  | "in_progress"
  | "completed"
  | "cancelled"
  | "lost";






export type DeliveryDisposition = "delivered" | "superseded" | "dropped";





export type DeliveryReason =
  | "delivered-to-user"
  | "worker-aborted"
  | "superseded-by-redispatch"
  | "max-redrives"
  | "worker-gone"
  | "session-unavailable";









export interface TodoExternalOrigin {
  readonly kind: "inbox";
  readonly jobId: string;
  readonly jobDir: string;
}













export const MAX_DELIVERY_REDRIVES = 2;






export interface TodoItem {
  readonly id: string;
  readonly sessionId: string;
  readonly title: string;
  readonly status: TodoStatus;
  readonly streamKey: string | null;
  readonly workerId: string | null;
  
  readonly delivered: boolean;
  



  readonly redriveAttempts: number;
  
  readonly disposition: DeliveryDisposition | null;
  readonly dispositionReason: DeliveryReason | null;
  
  readonly external: TodoExternalOrigin | null;
  readonly createdAtMs: number;
  readonly updatedAtMs: number;
}





export type TodoMutation =
  | {
      readonly type: "set-status";
      readonly todoId: string;
      readonly status: TodoStatus;
      readonly reason: string;
    }
  | {
      readonly type: "link-worker";
      readonly todoId: string;
      readonly workerId: string;
      readonly streamKey: string;
      readonly reason: string;
    }
  | {
      readonly type: "mark-delivered";
      readonly todoId: string;
      readonly reason: string;
    }
  | {
      
      readonly type: "record-redrive";
      readonly todoId: string;
      readonly attempts: number;
      readonly reason: string;
    }
  | {
      
      readonly type: "record-disposition";
      readonly todoId: string;
      readonly disposition: DeliveryDisposition;
      readonly reason: DeliveryReason;
    }
  | {
      





      readonly type: "record-delivery-event";
      readonly todoId: string | null;
      readonly workerId: string | null;
      readonly disposition: DeliveryDisposition;
      readonly reason: DeliveryReason;
    }
  | {
      readonly type: "prune";
      readonly todoId: string;
      readonly reason: string;
    };


export interface ReconcileReport {
  
  readonly running: readonly TodoItem[];
  
  readonly landedUndelivered: readonly TodoItem[];
  
  readonly nextToDispatch: readonly TodoItem[];
  





  readonly toRedrive: readonly TodoItem[];
  
  readonly lost: readonly TodoItem[];
  readonly mutations: readonly TodoMutation[];
}


export interface ReconcileInput {
  readonly wake: WakeEvent;
  readonly todos: readonly TodoItem[];
  
  readonly workers: readonly WorkerSummary[];
  
  readonly nowMs?: number;
  
  readonly completedRetentionMs?: number;
  
  readonly stalePendingMs?: number;
  



  readonly maxRedrives?: number;
  





  readonly redriveTurn?: boolean;
}

const DEFAULT_COMPLETED_RETENTION_MS = 60 * 60 * 1000;
const DEFAULT_STALE_PENDING_MS = 60 * 60 * 1000;


function isLiveWorker(status: WorkerSummary["status"]): boolean {
  return !isTerminalStatus(status);
}


function hasStarted(status: WorkerSummary["status"]): boolean {
  return status === "running" || status === "steering";
}
















export function reconcileTodos(input: ReconcileInput): ReconcileReport {
  const now = input.nowMs ?? Date.now();
  const completedRetentionMs =
    input.completedRetentionMs ?? DEFAULT_COMPLETED_RETENTION_MS;
  const stalePendingMs = input.stalePendingMs ?? DEFAULT_STALE_PENDING_MS;
  const maxRedrives = input.maxRedrives ?? MAX_DELIVERY_REDRIVES;
  const mutations: TodoMutation[] = [];

  const workersById = new Map(input.workers.map((w) => [w.workerId, w]));
  const workersByTodoId = new Map(input.workers.filter((w) => w.todoId !== null).map((w) => [w.todoId, w]));
  
  function workerForTodo(todo: TodoItem): WorkerSummary | undefined {
    return workersByTodoId.get(todo.id) ??
      (todo.workerId !== null ? workersById.get(todo.workerId) : undefined);
  }

  
  const working = new Map<string, TodoItem>();
  for (const todo of input.todos) {
    working.set(todo.id, { ...todo });
  }

  function put(todo: TodoItem): void {
    working.set(todo.id, todo);
  }

  function setStatus(
    todo: TodoItem,
    status: TodoStatus,
    reason: string,
  ): TodoItem {
    if (todo.status === status) return todo;
    mutations.push({
      type: "set-status",
      todoId: todo.id,
      status,
      reason,
    });
    const next: TodoItem = { ...todo, status, updatedAtMs: now };
    put(next);
    return next;
  }

  
  function todoForWorker(workerId: string): TodoItem | undefined {
    const worker = workersById.get(workerId);
    if (worker?.todoId != null) {
      const byId = working.get(worker.todoId);
      if (byId !== undefined) return byId;
    }
    for (const todo of working.values()) {
      if (todo.workerId === workerId) return todo;
    }
    return undefined;
  }

  
  
  for (const notice of input.wake.settledWorkers) {
    const todo = todoForWorker(notice.workerId);
    if (todo === undefined) continue;

    
    
    
    
    
    
    if (todo.workerId !== null && todo.workerId !== notice.workerId) {
      mutations.push({
        type: "record-delivery-event",
        todoId: todo.id,
        workerId: notice.workerId,
        disposition: "superseded",
        reason: "superseded-by-redispatch",
      });
      continue;
    }

    if (notice.status === "aborted") {
      setStatus(todo, "cancelled", "worker-aborted");
      mutations.push({ type: "prune", todoId: todo.id, reason: "cancelled" });
      working.delete(todo.id);
      continue;
    }

    
    if (todo.status === "pending") {
      setStatus(todo, "in_progress", "worker-settled");
    }
    
  }

  
  for (const todo of [...working.values()]) {
    if (todo.status !== "pending" || todo.workerId === null) continue;
    const worker = workerForTodo(todo);
    if (worker !== undefined && hasStarted(worker.status)) {
      setStatus(todo, "in_progress", "worker-started");
    }
  }

  
  
  
  
  
  
  const settledNow = new Set(
    input.wake.settledWorkers.map((notice) => notice.workerId),
  );
  const toRedrive: TodoItem[] = [];
  const lost: TodoItem[] = [];

  for (const todo of [...working.values()]) {
    if (todo.status !== "in_progress" || todo.delivered) continue;
    const worker = workerForTodo(todo);
    if (worker === undefined || !isTerminalStatus(worker.status)) continue;
    
    
    
    if (todo.workerId !== null && settledNow.has(todo.workerId)) continue;
    
    
    
    if (input.redriveTurn === true) continue;
    if (todo.redriveAttempts >= maxRedrives) {
      const escalated = setStatus(todo, "lost", "max-redrives");
      mutations.push({
        type: "record-disposition",
        todoId: todo.id,
        disposition: "dropped",
        reason: "max-redrives",
      });
      lost.push(escalated);
      continue;
    }
    const attempts = todo.redriveAttempts + 1;
    mutations.push({
      type: "record-redrive",
      todoId: todo.id,
      attempts,
      reason: "delivery-retry",
    });
    const attempted: TodoItem = {
      ...todo,
      redriveAttempts: attempts,
      updatedAtMs: now,
    };
    put(attempted);
    toRedrive.push(attempted);
  }

  
  for (const todo of [...working.values()]) {
    
    
    
    if (
      todo.status === "lost" &&
      now - todo.updatedAtMs >= completedRetentionMs
    ) {
      mutations.push({
        type: "prune",
        todoId: todo.id,
        reason: "lost-retention",
      });
      working.delete(todo.id);
      continue;
    }
    if (
      todo.status === "completed" &&
      todo.delivered &&
      now - todo.updatedAtMs >= completedRetentionMs
    ) {
      mutations.push({
        type: "prune",
        todoId: todo.id,
        reason: "completed-retention",
      });
      working.delete(todo.id);
      continue;
    }
    if (todo.status === "pending" && todo.workerId === null) {
      if (now - todo.createdAtMs >= stalePendingMs) {
        mutations.push({
          type: "prune",
          todoId: todo.id,
          reason: "stale-pending",
        });
        working.delete(todo.id);
      }
    }
  }

  
  const running: TodoItem[] = [];
  const landedUndelivered: TodoItem[] = [];
  const nextToDispatch: TodoItem[] = [];

  for (const todo of working.values()) {
    if (todo.status === "in_progress" && !todo.delivered) {
      const worker = workerForTodo(todo);
      if (worker !== undefined && isTerminalStatus(worker.status)) {
        
        landedUndelivered.push(todo);
      } else {
        
        running.push(todo);
      }
      continue;
    }
    if (todo.status === "pending") {
      if (todo.workerId === null) {
        nextToDispatch.push(todo);
        continue;
      }
      const worker = workerForTodo(todo);
      if (worker === undefined) {
        nextToDispatch.push(todo);
      } else {
        running.push(todo);
      }
    }
  }

  return { running, landedUndelivered, nextToDispatch, toRedrive, lost, mutations };
}












export interface DeliveryEvent {
  readonly todoId: string | null;
  readonly workerId: string | null;
  readonly disposition: DeliveryDisposition;
  readonly reason: DeliveryReason;
  readonly atMs: number;
}


export interface CreateTodoInput {
  readonly sessionId: string;
  readonly title: string;
  
  readonly id?: string;
  readonly streamKey?: string;
  
  readonly status?: "pending" | "in_progress";
  



  readonly redriveAttempts?: number;
  
  readonly external?: TodoExternalOrigin;
  readonly nowMs?: number;
}





export interface TodoLedger {
  create(input: CreateTodoInput): TodoItem;
  







  reserveId(todoId: string): void;
  get(todoId: string): TodoItem | undefined;
  list(sessionId: string): TodoItem[];
  
  linkWorker(
    todoId: string,
    workerId: string,
    streamKey: string,
    nowMs?: number,
  ): boolean;
  
  markInProgress(todoId: string, nowMs?: number): boolean;
  




  markDelivered(todoId: string, nowMs?: number): boolean;
  



  recordRedrive(todoId: string, nowMs?: number): number;
  



  recordDisposition(
    todoId: string,
    disposition: DeliveryDisposition,
    reason: DeliveryReason,
    nowMs?: number,
  ): boolean;
  




  markLost(todoId: string, reason: DeliveryReason, nowMs?: number): boolean;
  
  markCancelled(todoId: string, nowMs?: number): boolean;
  



  recordDeliveryEvent(
    event: Omit<DeliveryEvent, "atMs">,
    nowMs?: number,
  ): DeliveryEvent;
  
  listDeliveryEvents(): readonly DeliveryEvent[];
  
  prune(todoId: string): boolean;
  
  apply(mutations: readonly TodoMutation[], nowMs?: number): void;
}

export function createTodoLedger(options?: {
  now?: () => number;
}): TodoLedger {
  const now = options?.now ?? (() => Date.now());
  const items = new Map<string, TodoItem>();
  const deliveryEvents: DeliveryEvent[] = [];
  let nextId = 1;

  function logEvent(
    todoId: string,
    workerId: string | null,
    disposition: DeliveryDisposition,
    reason: DeliveryReason,
    atMs: number,
  ): DeliveryEvent {
    const event: DeliveryEvent = {
      todoId,
      workerId,
      disposition,
      reason,
      atMs,
    };
    deliveryEvents.push(event);
    return event;
  }

  function replace(todo: TodoItem): TodoItem {
    items.set(todo.id, todo);
    return todo;
  }

  





  function reserveId(todoId: string): void {
    const generated = /^todo-(\d+)$/.exec(todoId);
    if (generated !== null) {
      nextId = Math.max(nextId, Number(generated[1]) + 1);
    }
  }

  return {
    create(input: CreateTodoInput): TodoItem {
      const at = input.nowMs ?? now();
      
      
      
      
      
      if (input.id !== undefined) reserveId(input.id);
      const id = input.id ?? `todo-${nextId++}`;
      if (items.has(id)) {
        throw new Error(`todo already exists: ${id}`);
      }
      return replace({
        id,
        sessionId: input.sessionId,
        title: input.title,
        status: input.status ?? "pending",
        streamKey: input.streamKey ?? null,
        workerId: null,
        delivered: false,
        redriveAttempts: input.redriveAttempts ?? 0,
        disposition: null,
        dispositionReason: null,
        external: input.external ?? null,
        createdAtMs: at,
        updatedAtMs: at,
      });
    },

    reserveId,

    get(todoId: string): TodoItem | undefined {
      return items.get(todoId);
    },

    list(sessionId: string): TodoItem[] {
      return [...items.values()].filter((t) => t.sessionId === sessionId);
    },

    linkWorker(
      todoId: string,
      workerId: string,
      streamKey: string,
      nowMs?: number,
    ): boolean {
      const todo = items.get(todoId);
      if (todo === undefined) return false;
      replace({
        ...todo,
        workerId,
        streamKey: todo.streamKey ?? streamKey,
        updatedAtMs: nowMs ?? now(),
      });
      return true;
    },

    markInProgress(todoId: string, nowMs?: number): boolean {
      const todo = items.get(todoId);
      if (todo === undefined || todo.status !== "pending") return false;
      replace({ ...todo, status: "in_progress", updatedAtMs: nowMs ?? now() });
      return true;
    },

    markDelivered(todoId: string, nowMs?: number): boolean {
      const todo = items.get(todoId);
      if (todo === undefined || todo.status === "cancelled") return false;
      const at = nowMs ?? now();
      replace({
        ...todo,
        delivered: true,
        status: "completed",
        disposition: "delivered",
        dispositionReason: "delivered-to-user",
        updatedAtMs: at,
      });
      logEvent(todoId, todo.workerId, "delivered", "delivered-to-user", at);
      return true;
    },

    recordRedrive(todoId: string, nowMs?: number): number {
      const todo = items.get(todoId);
      if (todo === undefined || todo.delivered || todo.status === "cancelled") {
        return -1;
      }
      const attempts = todo.redriveAttempts + 1;
      replace({ ...todo, redriveAttempts: attempts, updatedAtMs: nowMs ?? now() });
      return attempts;
    },

    recordDisposition(
      todoId: string,
      disposition: DeliveryDisposition,
      reason: DeliveryReason,
      nowMs?: number,
    ): boolean {
      const todo = items.get(todoId);
      if (todo === undefined) return false;
      const at = nowMs ?? now();
      
      
      logEvent(todoId, todo.workerId, disposition, reason, at);
      
      
      if (todo.disposition !== null) return false;
      replace({
        ...todo,
        disposition,
        dispositionReason: reason,
        updatedAtMs: at,
      });
      return true;
    },

    markLost(todoId: string, reason: DeliveryReason, nowMs?: number): boolean {
      const todo = items.get(todoId);
      if (todo === undefined || todo.status === "cancelled") return false;
      if (todo.status === "lost") return false;
      const at = nowMs ?? now();
      replace({
        ...todo,
        status: "lost",
        disposition: todo.disposition ?? "dropped",
        dispositionReason: todo.dispositionReason ?? reason,
        updatedAtMs: at,
      });
      logEvent(todoId, todo.workerId, "dropped", reason, at);
      return true;
    },

    markCancelled(todoId: string, nowMs?: number): boolean {
      const todo = items.get(todoId);
      if (todo === undefined || todo.status === "cancelled") return false;
      const at = nowMs ?? now();
      
      
      
      replace({
        ...todo,
        status: "cancelled",
        disposition: todo.disposition ?? "dropped",
        dispositionReason: todo.dispositionReason ?? "worker-aborted",
        updatedAtMs: at,
      });
      logEvent(todoId, todo.workerId, "dropped", "worker-aborted", at);
      return true;
    },

    recordDeliveryEvent(
      event: Omit<DeliveryEvent, "atMs">,
      nowMs?: number,
    ): DeliveryEvent {
      return logEvent(
        event.todoId ?? "",
        event.workerId,
        event.disposition,
        event.reason,
        nowMs ?? now(),
      );
    },

    listDeliveryEvents(): readonly DeliveryEvent[] {
      return [...deliveryEvents];
    },

    prune(todoId: string): boolean {
      return items.delete(todoId);
    },

    apply(mutations: readonly TodoMutation[], nowMs?: number): void {
      const at = nowMs ?? now();
      for (const mutation of mutations) {
        switch (mutation.type) {
          case "set-status": {
            const todo = items.get(mutation.todoId);
            if (todo === undefined) break;
            if (mutation.status === "cancelled") {
              replace({ ...todo, status: "cancelled", updatedAtMs: at });
            } else {
              replace({ ...todo, status: mutation.status, updatedAtMs: at });
            }
            break;
          }
          case "link-worker": {
            const todo = items.get(mutation.todoId);
            if (todo === undefined) break;
            replace({
              ...todo,
              workerId: mutation.workerId,
              streamKey: todo.streamKey ?? mutation.streamKey,
              updatedAtMs: at,
            });
            break;
          }
          case "mark-delivered": {
            const todo = items.get(mutation.todoId);
            if (todo === undefined) break;
            replace({
              ...todo,
              delivered: true,
              status: "completed",
              disposition: todo.disposition ?? "delivered",
              dispositionReason: todo.dispositionReason ?? "delivered-to-user",
              updatedAtMs: at,
            });
            logEvent(
              todo.id,
              todo.workerId,
              "delivered",
              "delivered-to-user",
              at,
            );
            break;
          }
          case "record-redrive": {
            const todo = items.get(mutation.todoId);
            if (todo === undefined) break;
            replace({
              ...todo,
              redriveAttempts: mutation.attempts,
              updatedAtMs: at,
            });
            break;
          }
          case "record-disposition": {
            const todo = items.get(mutation.todoId);
            if (todo === undefined) break;
            logEvent(
              todo.id,
              todo.workerId,
              mutation.disposition,
              mutation.reason,
              at,
            );
            
            if (todo.disposition !== null) break;
            replace({
              ...todo,
              disposition: mutation.disposition,
              dispositionReason: mutation.reason,
              updatedAtMs: at,
            });
            break;
          }
          case "record-delivery-event": {
            logEvent(
              mutation.todoId ?? "",
              mutation.workerId,
              mutation.disposition,
              mutation.reason,
              at,
            );
            break;
          }
          case "prune": {
            items.delete(mutation.todoId);
            break;
          }
        }
      }
    },
  };
}
