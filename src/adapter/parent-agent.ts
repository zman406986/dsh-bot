import type { Multitask } from "../core/multitask.js";
import type { AdapterContext, AgentLike, CordisDshHost } from "./cordis-dsh-host.js";





export function isTopLevel(agent: AgentLike): boolean {
  const header = agent.session?.header;
  if (header == null) return true;
  const parent = header.parentSession;
  const depth = header.delegationDepth ?? 0;
  return (parent === null || parent === undefined) && depth === 0;
}

export interface BindDispatcherLifecycleResult {
  
  dispatcherSessionId(): string | null;
  
  unbind(): void;
}














export function bindDispatcherLifecycle(
  ctx: AdapterContext,
  host: CordisDshHost,
  multitask: Multitask,
): BindDispatcherLifecycleResult {
  let dispatcherSessionId: string | null = null;
  let parentAgentRef: AgentLike | null = null;
  const disposers: Array<() => void> = [];

  disposers.push(
    ctx.on("agent/session-start", (payload: never) => {
      const { agent } = payload as { agent: AgentLike };
      if (!isTopLevel(agent)) return;
      if (parentAgentRef !== null) {
        
        return;
      }
      const sessionId = String(agent.session.id);
      parentAgentRef = agent;
      dispatcherSessionId = sessionId;
      host.bindParent(agent, sessionId);
    }),
  );

  disposers.push(
    ctx.on("agent/disposed", (payload: never) => {
      const { agent } = payload as { agent: AgentLike };
      if (parentAgentRef === agent) {
        parentAgentRef = null;
        dispatcherSessionId = null;
        host.unbindParent();
      }
    }),
  );

  disposers.push(
    ctx.on("agent/status", (payload: never) => {
      const { agent, status } = payload as {
        agent: AgentLike;
        status: "idle" | "running";
      };
      const agentSessionId = String(agent.session.id);

      
      if (dispatcherSessionId !== null && agentSessionId === dispatcherSessionId) {
        if (status === "running") {
          multitask.wakeBus.noteTurnStarted(dispatcherSessionId);
        }
        if (status === "idle") {
          multitask.wakeBus.noteTurnEnded(dispatcherSessionId);
        }
        return;
      }

      
      const workerId = host.workerIdOf(agentSessionId);
      if (workerId === undefined) return;
      if (status === "running") {
        
        multitask.noteTurnStarted(workerId);
      }
      if (status === "idle") {
        
        host.emitStepBoundary(workerId);
      }
    }),
  );

  return {
    dispatcherSessionId(): string | null {
      return dispatcherSessionId;
    },
    unbind(): void {
      for (const dispose of disposers) {
        dispose();
      }
      disposers.length = 0;
      parentAgentRef = null;
      dispatcherSessionId = null;
    },
  };
}
