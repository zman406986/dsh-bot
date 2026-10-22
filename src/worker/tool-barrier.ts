












export const WORKER_DENIED_TOOL_CANDIDATES: readonly string[] = [
  
  "present",
  "ask_user_question",
  
  "send_message",
  "interrupt_agent",
  
  "subagent",
  "list_subagent_models",
  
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
