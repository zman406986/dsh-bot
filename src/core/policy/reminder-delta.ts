















import type { TodoItem } from "../todo-reconciler.js";


export type ReminderDeltaSession = Map<string, string>;


export interface ReminderDeltaStore {
  readonly sessions: Map<string, ReminderDeltaSession>;
}


export function createReminderDeltaStore(): ReminderDeltaStore {
  return { sessions: new Map() };
}


export const sharedReminderDeltaStore = createReminderDeltaStore();






export function clearReminderDeltaSession(
  sessionId: string,
  store: ReminderDeltaStore = sharedReminderDeltaStore,
): void {
  store.sessions.delete(sessionId);
}





export function ledgerRowSignature(todo: TodoItem): string {
  return JSON.stringify([
    todo.status,
    todo.delivered,
    todo.redriveAttempts,
    todo.disposition,
    todo.dispositionReason,
    todo.title,
    todo.workerId,
  ]);
}


export function reminderSignaturesForSession(
  sessionId: string,
  store: ReminderDeltaStore = sharedReminderDeltaStore,
): ReadonlyMap<string, string> | undefined {
  return store.sessions.get(sessionId);
}


export function rememberReminderSignatures(
  todos: readonly TodoItem[],
  sessionId: string,
  store: ReminderDeltaStore = sharedReminderDeltaStore,
): void {
  const signatures = new Map<string, string>();
  for (const todo of todos) {
    signatures.set(todo.id, ledgerRowSignature(todo));
  }
  store.sessions.set(sessionId, signatures);
}
