import type { Multitask } from "../core/multitask.js";
import {
  assembleSessionPolicy,
  assembleTurnReminder,
} from "../core/policy/assembler.js";
import { textBlocks } from "./content-blocks.js";
import type { AdapterContext, AgentLike, CordisDshHost } from "./cordis-dsh-host.js";
import { PLUGIN_NAME, wakeUserMessage } from "./wake-copy.js";





export function isTopLevel(agent: AgentLike): boolean {
  const header = agent.session?.header;
  if (header == null) return true;
  const parent = header.parentSession;
  const depth = header.delegationDepth ?? 0;
  return (parent === null || parent === undefined) && depth === 0;
}


export interface PluginContextMessage {
  readonly id: string;
  readonly role: "user";
  readonly content: ReturnType<typeof textBlocks>;
  readonly source: {
    readonly kind: "plugin";
    readonly plugin: string;
  };
}

let injectSeq = 0;

function pluginContextMessage(text: string): PluginContextMessage {
  injectSeq += 1;
  return {
    id: `multitask-policy-${Date.now()}-${injectSeq}`,
    role: "user",
    content: textBlocks(text),
    source: {
      kind: "plugin",
      plugin: PLUGIN_NAME,
    },
  };
}


function tryInject(agent: AgentLike, text: string): void {
  if (typeof agent.inject !== "function") return;
  if (text.length === 0) return;
  try {
    agent.inject(pluginContextMessage(text));
  } catch {
    
  }
}















function tryWake(agent: AgentLike, text: string): void {
  if (text.length === 0) return;
  try {
    agent.followup(wakeUserMessage(text));
  } catch {
    
  }
}






export type ActivationOutcome =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly reason:
        | "not-top-level"
        | "already-active-here"
        | "already-active-elsewhere"
        | "unbound";
    };

export interface BindDispatcherLifecycleResult {
  




  activate(agent: AgentLike): ActivationOutcome;
  









  wakeNotice(text: string): void;
  
  dispatcherSessionId(): string | null;
  
  unbind(): void;
}

export interface BindDispatcherLifecycleOptions {
  



  readonly policyEnabled?: boolean;
  



  readonly onActivated?: (sessionId: string) => void;
  




  readonly onDeactivated?: () => void;
}




















export function bindDispatcherLifecycle(
  ctx: AdapterContext,
  host: CordisDshHost,
  multitask: Multitask,
  options?: BindDispatcherLifecycleOptions,
): BindDispatcherLifecycleResult {
  const policyEnabled = options?.policyEnabled ?? true;
  const onActivated = options?.onActivated;
  const onDeactivated = options?.onDeactivated;
  let dispatcherSessionId: string | null = null;
  let parentAgentRef: AgentLike | null = null;
  let unbound = false;
  const disposers: Array<() => void> = [];

  function deactivate(): void {
    if (parentAgentRef === null && dispatcherSessionId === null) return;
    parentAgentRef = null;
    dispatcherSessionId = null;
    host.unbindParent();
    onDeactivated?.();
  }

  disposers.push(
    ctx.on("agent/disposed", (payload: never) => {
      const { agent } = payload as { agent: AgentLike };
      if (parentAgentRef === agent) {
        deactivate();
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
          
          if (policyEnabled && parentAgentRef !== null) {
            tryInject(
              parentAgentRef,
              assembleTurnReminder(multitask.listTodos(dispatcherSessionId)),
            );
          }
        }
        if (status === "idle") {
          
          
          
          
          
          
          if (policyEnabled) {
            multitask.redriveUndelivered(dispatcherSessionId);
          }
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
    activate(agent: AgentLike): ActivationOutcome {
      
      if (unbound) {
        return { ok: false, reason: "unbound" };
      }
      
      
      if (!isTopLevel(agent)) {
        return { ok: false, reason: "not-top-level" };
      }
      const sessionId = String(agent.session.id);
      if (parentAgentRef !== null) {
        return dispatcherSessionId === sessionId
          ? { ok: false, reason: "already-active-here" }
          : { ok: false, reason: "already-active-elsewhere" };
      }
      parentAgentRef = agent;
      dispatcherSessionId = sessionId;
      host.bindParent(agent, sessionId);
      
      if (policyEnabled) {
        tryInject(agent, assembleSessionPolicy(true));
      }
      onActivated?.(sessionId);
      return { ok: true };
    },

    wakeNotice(text: string): void {
      
      
      
      
      if (parentAgentRef === null) return;
      tryWake(parentAgentRef, text);
    },

    dispatcherSessionId(): string | null {
      return dispatcherSessionId;
    },

    unbind(): void {
      deactivate();
      unbound = true;
      for (const dispose of disposers) {
        dispose();
      }
      disposers.length = 0;
    },
  };
}
