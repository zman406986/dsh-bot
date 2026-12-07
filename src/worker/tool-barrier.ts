







import { HOST_SPAWN_TOOL_CANDIDATES } from "../core/tools.js";






export const WORKER_DENIED_TOOL_CANDIDATES: readonly string[] = [
  
  "present",
  "ask_user_question",
  
  
  
  
  "interrupt_agent",
  "list_agents",
  "message_agent",
  "deliver_result",
  "spawn_dispatcher",
  
  
  "model_choice",
  
  
  
  
  ...HOST_SPAWN_TOOL_CANDIDATES,
  
  "workflow",
  
  "job_list",
  "job_output",
  "job_kill",
  
  "todo_write",
  
  
  "send_peer",
  
  
  
  
  
  
  
  
  
  
  "spawn_teammate",
  "team_task_create",
  "team_task_get",
  "team_task_list",
  "team_task_update",
  "wait_agent",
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
