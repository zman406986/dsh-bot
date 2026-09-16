import { isTerminalStatus, type WorkerSummary } from "./types.js";
import type { WakeEvent } from "./wake-bus.js";






export type TodoStatus = "pending" | "in_progress" | "completed" | "cancelled";






export interface TodoItem {
  readonly id: string;
  readonly sessionId: string;
  readonly title: string;
  readonly status: TodoStatus;
  readonly streamKey: string | null;
  readonly workerId: string | null;
  
  readonly delivered: boolean;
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
      readonly type: "prune";
      readonly todoId: string;
      readonly reason: string;
    };


export interface ReconcileReport {
  
  readonly running: readonly TodoItem[];
  
  readonly landedUndelivered: readonly TodoItem[];
  
  readonly nextToDispatch: readonly TodoItem[];
  readonly mutations: readonly TodoMutation[];
}


export interface ReconcileInput {
  readonly wake: WakeEvent;
  readonly todos: readonly TodoItem[];
  
  readonly workers: readonly WorkerSummary[];
  
  readonly nowMs?: number;
  
  readonly completedRetentionMs?: number;
  
  readonly stalePendingMs?: number;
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
  const mutations: TodoMutation[] = [];

  const workersById = new Map(input.workers.map((w) => [w.workerId, w]));

  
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
    const worker = workersById.get(todo.workerId);
    if (worker !== undefined && hasStarted(worker.status)) {
      setStatus(todo, "in_progress", "worker-started");
    }
  }

  
  for (const todo of [...working.values()]) {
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
      const worker =
        todo.workerId !== null ? workersById.get(todo.workerId) : undefined;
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
      const worker = workersById.get(todo.workerId);
      if (worker === undefined) {
        nextToDispatch.push(todo);
      } else {
        running.push(todo);
      }
    }
  }

  return { running, landedUndelivered, nextToDispatch, mutations };
}


export interface CreateTodoInput {
  readonly sessionId: string;
  readonly title: string;
  
  readonly id?: string;
  readonly streamKey?: string;
  
  readonly status?: "pending" | "in_progress";
  readonly nowMs?: number;
}





export interface TodoLedger {
  create(input: CreateTodoInput): TodoItem;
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
  
  markCancelled(todoId: string, nowMs?: number): boolean;
  
  prune(todoId: string): boolean;
  
  apply(mutations: readonly TodoMutation[], nowMs?: number): void;
}

export function createTodoLedger(options?: {
  now?: () => number;
}): TodoLedger {
  const now = options?.now ?? (() => Date.now());
  const items = new Map<string, TodoItem>();
  let nextId = 1;

  function replace(todo: TodoItem): TodoItem {
    items.set(todo.id, todo);
    return todo;
  }

  return {
    create(input: CreateTodoInput): TodoItem {
      const at = input.nowMs ?? now();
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
        createdAtMs: at,
        updatedAtMs: at,
      });
    },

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
      replace({
        ...todo,
        delivered: true,
        status: "completed",
        updatedAtMs: nowMs ?? now(),
      });
      return true;
    },

    markCancelled(todoId: string, nowMs?: number): boolean {
      const todo = items.get(todoId);
      if (todo === undefined || todo.status === "cancelled") return false;
      replace({ ...todo, status: "cancelled", updatedAtMs: nowMs ?? now() });
      return true;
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
              updatedAtMs: at,
            });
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
