import z from "@deepseek-ai/schemastery";
import { createMultitask, type Multitask } from "./core/multitask.js";
import { projectRosterSnapshot } from "./core/roster-snapshot.js";
import {
  assemblePeerWakeTurn,
  assembleTurnReminder,
  assembleWakeTurn,
  noticeFromSettled,
  type WakeNotice,
} from "./core/policy/assembler.js";
import {
  accessExpiredNotice,
  assembleRestartNotice,
  bindDispatcherLifecycle,
  createAccessPromptPump,
  createCordisDshHost,
  createDispatchApprovalSeam,
  createSettingsRosterChannel,
  createStorageDomainDurability,
  installMultitaskSettingsSection,
  isWildcardAccessTarget,
  registerDispatcherResolveCommand,
  registerDispatcherStartCommand,
  registerDispatcherSteerCommand,
  registerDispatcherStopCommand,
  registerDispatcherTools,
  resolveExecSessionId,
  RESTART_DEGRADED_NOTICE,
  type DispatchApprovalFn,
  secretStoredAccessNotice,
  type AccessPromptPump,
  type AdapterContext,
  type CordisDshHost,
  type SettingsInjectContext,
  type StorageDomainDurability,
} from "./adapter/index.js";
import { registerWorkerAccessTool, createPendingAskSettleWaiter } from "./adapter/worker-access-tool.js";
import { createWorkerAgentDef } from "./worker/agent-def.js";











export const Config = z.object({
  




  enabled: z.boolean().default(true),
  



  accessRequestTimeoutMs: z.number().default(120_000),
});

export const name = "multitask-dispatcher";


















export const inject: string[] = [
  "subagents",
  "agents",
  "jobs",
  "storageDomain",
  "tools",
  "commands",
  "userQuestions",
  "approval",
];

export interface PluginConfig {
  enabled: boolean;
  accessRequestTimeoutMs?: number;
}











type CordisContext = AdapterContext &
  SettingsInjectContext & {
    effect: (execute: () => unknown, label?: string) => unknown;
  };

























export function dispatchApprovalSeamFor(
  ctx: Pick<AdapterContext, "approval">,
  host: Pick<CordisDshHost, "parentAgentOf">,
  sessionId: string,
): DispatchApprovalFn {
  return createDispatchApprovalSeam({
    getApproval: () => ctx.approval,
    getAgent: () => host.parentAgentOf(sessionId),
  });
}










function composeWakeText(
  multitask: Multitask,
  sessionId: string,
  suppressPromptedAccessAsk?: (requestId: string) => boolean,
): string | null {
  const drained = multitask.drainWake(sessionId);
  if (drained === undefined) return null;

  
  if (
    drained.wake.source === "peer" &&
    (drained.wake.peerMessages ?? []).length > 0
  ) {
    return assemblePeerWakeTurn(drained.wake.peerMessages ?? []);
  }

  const roster = multitask.listWorkers(sessionId);
  const byId = new Map(roster.map((row) => [row.workerId, row]));

  const notices: WakeNotice[] = drained.wake.settledWorkers.map((settled) => {
    const summary = byId.get(settled.workerId);
    const transcriptRef = summary?.transcriptRef ?? settled.workerId;
    
    
    return noticeFromSettled(settled, transcriptRef);
  });

  
  
  const seen = new Set(notices.map((n) => n.workerId));
  for (const todo of drained.reconcile.landedUndelivered) {
    if (todo.workerId === null || seen.has(todo.workerId)) continue;
    const summary = byId.get(todo.workerId);
    if (summary === undefined) continue;
    if (summary.status !== "completed" && summary.status !== "error") continue;
    notices.push({
      workerId: todo.workerId,
      title: summary.title,
      status: summary.status,
      report: "",
      transcriptRef: summary.transcriptRef ?? todo.workerId,
    });
    seen.add(todo.workerId);
  }

  
  
  
  const accessRequests = (drained.wake.accessRequests ?? []).filter(
    (request) => suppressPromptedAccessAsk?.(request.requestId) !== true,
  );

  if (
    notices.length === 0 &&
    accessRequests.length === 0 &&
    (drained.wake.accessNotices ?? []).length === 0
  ) {
    return null;
  }

  const reminder = assembleTurnReminder(multitask.listTodos(sessionId));
  const wake = assembleWakeTurn(notices, {
    requests: accessRequests,
    resolved: drained.wake.accessNotices ?? [],
  });
  return `${reminder}\n\n${wake}`;
}

















export function apply(ctx: CordisContext, config: PluginConfig): void {
  
  
  const enabled: boolean = Boolean(config.enabled);

  
  
  
  
  
  
  
  
  const rosterChannel = createSettingsRosterChannel();
  installMultitaskSettingsSection(ctx, Config, config, {
    onScope: (scope) => rosterChannel.attach(scope),
  });

  if (!enabled) {
    
    
    return;
  }

  const markers: StorageDomainDurability = createStorageDomainDurability(
    ctx.storageDomain,
  );
  
















  const rebuildsInFlight = new Map<string, number>();
  
  let multitaskRef: Multitask | null = null;
  const host: CordisDshHost = createCordisDshHost(ctx, {
    markers,
    workerAgentDef: createWorkerAgentDef(),
    composeWakeText: (sessionId) => {
      if (multitaskRef === null) return null;
      
      
      return composeWakeText(multitaskRef, sessionId, (requestId) =>
        pumpFor(sessionId).suppressesConversational(requestId),
      );
    },
  });
  const accessTimeoutMs =
    typeof config.accessRequestTimeoutMs === "number"
      ? config.accessRequestTimeoutMs
      : undefined;
  const multitask: Multitask = createMultitask(host, {
    durability: markers,
    ...(accessTimeoutMs !== undefined
      ? { access: { timeoutMs: accessTimeoutMs } }
      : {}),
    
    
    
    
    
    isLiveDispatcherSession: (sessionId) =>
      lifecycle.isDispatcherSession(sessionId),
    
    
    
    
    
    
    
    
    
    
    onRosterChanged: (sessionId) => {
      if (!lifecycle.isDispatcherSession(sessionId)) return;
      if (rebuildsInFlight.has(sessionId)) return;
      publishRosterSnapshot(sessionId);
    },
  });
  multitaskRef = multitask;

  
  
  
  
  
  host.onWorkerToolCall((workerId) => multitask.noteToolCall(workerId));

  
  
  
  
  
  
  
  
  
  
  
  
  
  const publishRosterSnapshot = (sessionId: string): void => {
    rosterChannel.publish(
      projectRosterSnapshot(sessionId, multitask.listWorkers(sessionId), Date.now(), {
        pendingAccess: multitask.listPendingAccess(sessionId),
        todos: multitask.listTodos(sessionId),
        recentResultOf: (workerId) => host.recentResult(workerId),
      }),
    );
  };

  
  
  
  
  
  
  
  
  
  
  
  const accessPumps = new Map<string, AccessPromptPump>();
  const pumpFor = (sessionId: string): AccessPromptPump => {
    let pump = accessPumps.get(sessionId);
    if (pump === undefined) {
      pump = createAccessPromptPump({
        ...(ctx.userQuestions !== undefined
          ? { userQuestions: ctx.userQuestions }
          : {}),
        isActive: () => lifecycle.isDispatcherSession(sessionId),
        getAgent: () => host.parentAgentOf(sessionId),
        listPending: () => multitask.listPendingAccess(sessionId),
        resolve: (workerId, decision) =>
          multitask.resolveAccess(workerId, decision),
        
        
        
        
        
        
        
        
        
        
        
        
        alwaysAllow: (ticket) => {
          if (isWildcardAccessTarget(ticket.body.target)) return;
          multitask.accessPolicy.set({
            class: ticket.body.class,
            targetPattern: ticket.body.target,
            decision: "allow",
            scope: "session",
            session: ticket.parentSessionId,
          });
        },
        
        
        
        notifyExpired: (ticket) => {
          multitask.wakeBus.enqueueAccessNotice({
            parentSessionId: ticket.parentSessionId,
            notice: accessExpiredNotice(
              ticket,
              multitask.getWorker(ticket.workerId)?.title ?? ticket.workerId,
            ),
          });
        },
        
        
        notifySecretStored: (ticket) => {
          multitask.wakeBus.enqueueAccessNotice({
            parentSessionId: ticket.parentSessionId,
            notice: secretStoredAccessNotice(
              ticket,
              multitask.getWorker(ticket.workerId)?.title ?? ticket.workerId,
            ),
          });
        },
        requeueConversational: (ticket) => {
          
          
          multitask.wakeBus.enqueueAccessRequest({
            parentSessionId: ticket.parentSessionId,
            workerId: ticket.workerId,
            requestId: ticket.requestId,
            title:
              multitask.getWorker(ticket.workerId)?.title ?? ticket.workerId,
            body: ticket.body,
          });
        },
      });
      accessPumps.set(sessionId, pump);
    }
    return pump;
  };

  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  const sessionToolDisposers = new Map<string, Array<() => void>>();
  let globalAccessDisposer: (() => void) | null = null;
  let accessToolHolders = 0;

  const acquireGlobalAccessTool = (): void => {
    accessToolHolders += 1;
    if (globalAccessDisposer !== null) return;
    
    
    const pendingAskOf = (workerId: string): boolean =>
      multitask.listPendingAccess().some((t) => t.workerId === workerId);
    
    
    
    globalAccessDisposer = registerWorkerAccessTool({
      ctx,
      deps: {
        resolveWorkerId: (exec) => {
          
          const sessionId = resolveExecSessionId(exec);
          if (sessionId === null) return null;
          return host.owns(sessionId) ? sessionId : null;
        },
        hasPendingAsk: pendingAskOf,
        emit: (event) => {
          host.emitAccessRequest(event);
        },
        
        
        
        
        
        
        
        
        
        awaitSettled: createPendingAskSettleWaiter({
          isPending: pendingAskOf,
        }),
      },
    });
  };

  const releaseGlobalAccessTool = (): void => {
    if (accessToolHolders > 0) accessToolHolders -= 1;
    if (accessToolHolders > 0 || globalAccessDisposer === null) return;
    globalAccessDisposer();
    globalAccessDisposer = null;
  };

  const activateToolSurface = (sessionId: string): void => {
    if (sessionToolDisposers.has(sessionId)) return;
    const agent = host.parentAgentOf(sessionId);
    
    
    
    const toolDeps = {
      multitask,
      getSessionId: () => sessionId,
      
      
      recentActivity: (workerId: string) => host.recentActivity(workerId),
      
      
      
      lastActivityAtMs: (workerId: string) => host.lastActivityAtMs(workerId),
      
      
      
      
      requestDispatchApproval: dispatchApprovalSeamFor(ctx, host, sessionId),
    };
    
    
    
    
    
    const scopedTools = agent?.ctx?.tools;
    const disposers =
      scopedTools !== undefined && typeof scopedTools.register === "function"
        ? registerDispatcherTools({ ctx: { tools: scopedTools }, ...toolDeps })
        : registerDispatcherTools({ ctx, ...toolDeps });
    acquireGlobalAccessTool();
    sessionToolDisposers.set(sessionId, disposers);
  };

  const deactivateToolSurface = (sessionId: string): void => {
    const disposers = sessionToolDisposers.get(sessionId);
    if (disposers !== undefined) {
      
      
      for (const dispose of disposers) {
        dispose();
      }
      sessionToolDisposers.delete(sessionId);
    }
    releaseGlobalAccessTool();
  };

  const deactivateAllToolSurfaces = (): void => {
    for (const sessionId of [...sessionToolDisposers.keys()]) {
      deactivateToolSurface(sessionId);
    }
  };

  
  
  
  
  
  
  
  
  
  
  
  const rebuildAndNotice = async (sessionId: string): Promise<void> => {
    
    
    const activation = lifecycle.activationGeneration(sessionId);
    
    
    if (activation !== null) rebuildsInFlight.set(sessionId, activation);
    let notice: string | null = null;
    try {
      try {
        notice = assembleRestartNotice(
          await multitask.rebuildFromDurability(sessionId),
        );
      } catch {
        
        
        notice = RESTART_DEGRADED_NOTICE;
      }
      
      
      
      
      
      
      
      
      
      
      if (
        activation === null ||
        lifecycle.activationGeneration(sessionId) !== activation
      ) {
        return;
      }
      publishRosterSnapshot(sessionId);
      
      
      pumpFor(sessionId).sync();
      if (notice !== null) {
        
        
        
        
        
        
        
        lifecycle.wakeNotice(sessionId, notice);
      }
      
      
      
      
      
      
      multitask.redriveUndelivered(sessionId);
    } finally {
      
      
      if (
        activation !== null &&
        rebuildsInFlight.get(sessionId) === activation
      ) {
        rebuildsInFlight.delete(sessionId);
      }
    }
  };

  const lifecycle = bindDispatcherLifecycle(ctx, host, multitask, {
    policyEnabled: enabled,
    onActivated: (sessionId) => {
      activateToolSurface(sessionId);
      
      
      
      
      void rebuildAndNotice(sessionId);
    },
    
    
    onDeactivated: (sessionId) => {
      deactivateToolSurface(sessionId);
      
      
      
      multitask.clearSessionAccessPolicy(sessionId);
      
      
      
      accessPumps.get(sessionId)?.reset();
      
      
      
      rosterChannel.clearSession(sessionId);
    },
  });

  
  
  
  
  
  ctx.effect(function* () {
    yield registerDispatcherStartCommand({
      ctx,
      activeSessionId: () => lifecycle.dispatcherSessionId(),
      activate: (agent) => lifecycle.activate(agent),
    });
  }, "multitask-dispatcher: dispatcher-start command");

  
  
  
  
  
  
  ctx.effect(function* () {
    yield registerDispatcherSteerCommand({
      ctx,
      activeSessionIds: () => lifecycle.dispatcherSessionIds(),
      steer: (workerId, message) => multitask.steerWorker(workerId, message),
    });
  }, "multitask-dispatcher: dispatcher-steer command");

  
  
  
  
  
  
  
  
  ctx.effect(function* () {
    yield registerDispatcherResolveCommand({
      ctx,
      activeSessionIds: () => lifecycle.dispatcherSessionIds(),
      findPending: (workerId, parentSessionId) =>
        multitask
          .listPendingAccess(parentSessionId)
          .find((t) => t.workerId === workerId),
      resolve: (workerId, decision) =>
        multitask.resolveAccess(workerId, decision),
      alwaysAllow: (ticket) => {
        if (isWildcardAccessTarget(ticket.body.target)) return;
        multitask.accessPolicy.set({
          class: ticket.body.class,
          targetPattern: ticket.body.target,
          decision: "allow",
          scope: "session",
          session: ticket.parentSessionId,
        });
      },
      isWildcardTarget: isWildcardAccessTarget,
    });
  }, "multitask-dispatcher: dispatcher-resolve command");

  
  
  
  
  
  
  
  
  
  
  
  
  ctx.effect(function* () {
    yield registerDispatcherStopCommand({
      ctx,
      activeSessionIds: () => lifecycle.dispatcherSessionIds(),
      deactivate: (sessionId) => lifecycle.deactivate(sessionId),
    });
  }, "multitask-dispatcher: dispatcher-stop command");

  
  
  
  
  
  
  host.onAccessRequest(() => {
    for (const sessionId of lifecycle.dispatcherSessionIds()) {
      pumpFor(sessionId).sync();
    }
  });

  
  
  
  
  
  
  
  
  
  
  ctx.effect(
    () => () => {
      lifecycle.unbind();
      deactivateAllToolSurfaces();
      
      
      multitask.clearSessionAccessPolicy();
      
      
      for (const pump of accessPumps.values()) {
        pump.reset();
      }
      
      
      
      rosterChannel.clearAllSessions();
      host.dispose();
      void markers.dispose();
    },
    "multitask-dispatcher: plugin teardown",
  );
}
