import type { Multitask } from "../core/multitask.js";
import {
  assembleSessionPolicy,
  assembleTurnReminder,
  buildPeerRosterSnapshot,
} from "../core/policy/assembler.js";
import { textBlocks } from "./content-blocks.js";
import type { AdapterContext, AgentLike, CordisDshHost } from "./cordis-dsh-host.js";
import { WAKE_SOURCE_KIND, wakeUserMessage } from "./wake-copy.js";
import type { DispatcherOrigin, PolicyLanguage } from "../core/policy/prompts.js";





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
    readonly kind: string;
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
      
      
      kind: WAKE_SOURCE_KIND,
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
      readonly reason: "not-top-level" | "already-active-here" | "unbound";
    };





export interface DispatcherActivationOptions {
  






  readonly origin?: DispatcherOrigin;
  





  readonly generation?: number;
  







  readonly title?: string;
}

export interface BindDispatcherLifecycleResult {
  
















  activate(
    agent: AgentLike,
    options?: DispatcherActivationOptions,
  ): ActivationOutcome;
  









  wakeNotice(sessionId: string, text: string): void;
  






  dispatcherSessionId(): string | null;
  
  isDispatcherSession(sessionId: string): boolean;
  








  activationGeneration(sessionId: string): number | null;
  









  dispatcherGeneration(sessionId: string): number | null;
  









  dispatcherOrigin(sessionId: string): DispatcherOrigin | null;
  
  dispatcherSessionIds(): readonly string[];
  













  deactivate(sessionId: string): void;
  
  unbind(): void;
}

export interface BindDispatcherLifecycleOptions {
  



  readonly policyEnabled?: boolean;
  




  readonly policyLanguage?: PolicyLanguage;
  



  readonly onActivated?: (sessionId: string) => void;
  





  readonly onDeactivated?: (sessionId: string) => void;
  

















  readonly peerLabelOf?: (session: unknown) => string | null;
}























export function bindDispatcherLifecycle(
  ctx: AdapterContext,
  host: CordisDshHost,
  multitask: Multitask,
  options?: BindDispatcherLifecycleOptions,
): BindDispatcherLifecycleResult {
  const policyEnabled = options?.policyEnabled ?? true;
  const policyLanguage: PolicyLanguage = options?.policyLanguage ?? "en";
  const onActivated = options?.onActivated;
  const onDeactivated = options?.onDeactivated;
  const peerLabelOf = options?.peerLabelOf;
  




  const sessions = new Map<string, AgentLike>();
  






  const generations = new Map<string, number>();
  









  const spawnGenerations = new Map<string, number>();
  








  const spawnTitles = new Map<string, string>();
  













  const origins = new Map<string, DispatcherOrigin>();
  let activationSeq = 0;
  let unbound = false;
  const disposers: Array<() => void> = [];

  function deactivateSession(sessionId: string): void {
    if (!sessions.has(sessionId)) return;
    sessions.delete(sessionId);
    spawnTitles.delete(sessionId);
    origins.delete(sessionId);
    host.unbindParent(sessionId);
    onDeactivated?.(sessionId);
  }

  

















  function peerRosterFor(selfSessionId: string) {
    const candidates = [...sessions.entries()]
      .filter(([sessionId]) => sessionId !== selfSessionId)
      .map(([sessionId, peerAgent]) => {
        const tool = host.peerToolActivity(sessionId);
        return {
          sessionId,
          label: readPeerLabel(peerAgent.session) ?? spawnTitles.get(sessionId) ?? null,
          busy: multitask.wakeBus.isBusy(sessionId),
          queuedWake: multitask.wakeBus.peek(sessionId) !== undefined,
          currentTool: tool?.tool ?? null,
          currentTarget: tool?.target ?? null,
        };
      });
    return buildPeerRosterSnapshot(selfSessionId, candidates);
  }

  
  function readPeerLabel(session: unknown): string | null {
    if (peerLabelOf === undefined) return null;
    try {
      return peerLabelOf(session);
    } catch {
      
      return null;
    }
  }

  disposers.push(
    ctx.on("agent/disposed", (payload: never) => {
      const { agent } = payload as { agent: AgentLike };
      
      
      for (const [sessionId, bound] of sessions) {
        if (bound === agent) {
          deactivateSession(sessionId);
          return;
        }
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

      
      const boundAgent = sessions.get(agentSessionId);
      if (boundAgent !== undefined) {
        if (status === "running") {
          multitask.wakeBus.noteTurnStarted(agentSessionId);
          
          
          
          
          if (policyEnabled) {
            tryInject(
              boundAgent,
              assembleTurnReminder(
                multitask.listTodos(agentSessionId),
                peerRosterFor(agentSessionId),
                policyLanguage,
                
                
                
                
                origins.get(agentSessionId) ?? "user",
              ),
            );
          }
        }
        if (status === "idle") {
          
          
          
          
          
          
          if (policyEnabled) {
            multitask.redriveUndelivered(agentSessionId);
          }
          multitask.wakeBus.noteTurnEnded(agentSessionId);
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

  



















  function bindActivation(
    agent: AgentLike,
    sessionId: string,
    origin: DispatcherOrigin,
    generation: number,
    title?: string,
  ): void {
    
    
    sessions.set(sessionId, agent);
    
    origins.set(sessionId, origin);
    
    
    if (title !== undefined && title.length > 0) {
      spawnTitles.set(sessionId, title);
    }
    
    
    activationSeq += 1;
    generations.set(sessionId, activationSeq);
    
    spawnGenerations.set(sessionId, generation);
    host.bindParent(agent, sessionId);
    
    if (policyEnabled) {
      tryInject(
        agent,
        assembleSessionPolicy(true, origin, generation, policyLanguage),
      );
    }
    onActivated?.(sessionId);
  }

  




  function activateSession(
    agent: AgentLike,
    options?: DispatcherActivationOptions,
  ): ActivationOutcome {
    
    if (unbound) {
      return { ok: false, reason: "unbound" };
    }
    
    
    
    
    if (!isTopLevel(agent)) {
      return { ok: false, reason: "not-top-level" };
    }
    const sessionId = String(agent.session.id);
    if (sessions.has(sessionId)) {
      return { ok: false, reason: "already-active-here" };
    }
    
    
    
    
    
    const origin = options?.origin ?? "user";
    bindActivation(
      agent,
      sessionId,
      origin,
      options?.generation ?? 1,
      options?.title,
    );
    return { ok: true };
  }

  return {
    activate(
      agent: AgentLike,
      options?: DispatcherActivationOptions,
    ): ActivationOutcome {
      return activateSession(agent, options);
    },

    wakeNotice(sessionId: string, text: string): void {
      
      
      
      
      const agent = sessions.get(sessionId);
      if (agent === undefined) return;
      tryWake(agent, text);
    },

    dispatcherSessionId(): string | null {
      
      const ids = [...sessions.keys()];
      return ids.length === 0 ? null : (ids.at(-1) ?? null);
    },

    isDispatcherSession(sessionId: string): boolean {
      return sessions.has(sessionId);
    },

    activationGeneration(sessionId: string): number | null {
      if (!sessions.has(sessionId)) return null;
      return generations.get(sessionId) ?? null;
    },

    dispatcherGeneration(sessionId: string): number | null {
      
      
      if (!sessions.has(sessionId)) return null;
      return spawnGenerations.get(sessionId) ?? null;
    },

    dispatcherOrigin(sessionId: string): DispatcherOrigin | null {
      
      
      
      if (!sessions.has(sessionId)) return null;
      return origins.get(sessionId) ?? null;
    },

    dispatcherSessionIds(): readonly string[] {
      return [...sessions.keys()];
    },

    deactivate(sessionId: string): void {
      deactivateSession(sessionId);
    },

    unbind(): void {
      for (const sessionId of [...sessions.keys()]) {
        deactivateSession(sessionId);
      }
      unbound = true;
      for (const dispose of disposers) {
        dispose();
      }
      disposers.length = 0;
    },
  };
}
