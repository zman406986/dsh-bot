







import { HOST_SPAWN_TOOL_CANDIDATES } from "../core/tools.js";






export const WORKER_DENIED_TOOL_CANDIDATES: readonly string[] = [
  
  "present",
  "ask_user_question",
  
  "send_message",
  "interrupt_agent",
  
  
  
  ...HOST_SPAWN_TOOL_CANDIDATES,
  
  "workflow",
  
  "job_list",
  "job_output",
  "job_kill",
  
  "todo_write",
  
  "spawn_worker",
  "check_workers",
  "steer_worker",
  "stop_worker",
  "deliver_result",
  
  
  "send_peer",
  
  
  
  "message_agent",
  
  
  
  
  "await_agent",
  
  
  
  "spawn_dispatcher",
  
  
  
  
  
  
  
  
  
  
  "spawn_teammate",
  "team_task_create",
  "team_task_get",
  "team_task_list",
  "team_task_update",
  "wait_agent",
  "list_agents",
  "request_access",
] as const;


export interface WorkerToolFilter {
  readonly deny: readonly string[];
}







export function buildWorkerToolFilter(
  knownGlobalToolNames: ReadonlySet<string>,
): WorkerToolFilter {
  const deny = WORKER_DENIED_TOOL_CANDIDATES.filter((name) =>
    knownGlobalToolNames.has(name),
  );
  return { deny };
}
