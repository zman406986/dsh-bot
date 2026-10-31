import z from "@deepseek-ai/schemastery";
import { join, resolve } from "node:path";
import {
  createMultitask,
  type InboxJobResolution,
  type Multitask,
} from "./core/multitask.js";
import {
  assemblePeerWakeTurn,
  assembleTurnReminder,
  assembleWakeTurn,
  noticeFromSettled,
  type WakeNotice,
} from "./core/policy/assembler.js";
import type { PolicyLanguage } from "./core/policy/prompts.js";
import {
  accessExpiredNotice,
  assembleRestartNotice,
  bindDispatcherLifecycle,
  createAccessPromptPump,
  createCordisDshHost,
  createDispatchApprovalSeam,
  createStorageDomainDurability,
  isWildcardAccessTarget,
  readInboxJobDiskState,
  registerDispatcherResolveCommand,
  registerDispatcherStartCommand,
  registerDispatcherSteerCommand,
  registerDispatcherTools,
  registerSessionKindProjection,
  registerMicrocompact,
  resolveExecSessionId,
  resolveInboxJobText,
  resolveSessionProjections,
  RESTART_DEGRADED_NOTICE,
  secretStoredAccessNotice,
  sessionKindOf,
  startInboxWatcher,
  writeInboxCancelled,
  writeInboxFailed,
  writeInboxReply,
  type DispatchApprovalFn,
  type InboxJobCheckpoint,
  type InboxJobDiskState,
  type InboxJobState,
  type InboxQueueEntry,
  type AccessPromptPump,
  type AdapterContext,
  type CordisDshHost,
  type DispatcherSpawnOptions,
  type SessionProjectionChildLike,
  type DispatcherMarkProbe,
  type StorageDomainDurability,
  type TokenMeterLike,
} from "./adapter/index.js";
import { registerWorkerAccessTool, createPendingAskSettleWaiter } from "./adapter/worker-access-tool.js";
import { subagentLabelOf } from "./adapter/peer-label.js";
import type { WorkerActivityEntry } from "./adapter/cordis-dsh-host.js";
import {
  registerRacoonsMount,
  type RacoonsMountHandle,
} from "./adapter/racoons-mount.js";
import { clampActivity, clampReport } from "./core/report-clamp.js";
import { createWorkerLocalToolDefs } from "./core/tools.js";
import { createWorkerAgentDef } from "./worker/agent-def.js";
import { resolveHostPolicyLanguage } from "./adapter/locale-preference.js";













export const Config = z.object({
  




  enabled: z.boolean().default(true).volatile(),
  



  accessRequestTimeoutMs: z.number().default(120_000).volatile(),
  






  wakeCoalesceWindowMs: z.number().min(0).default(0).volatile(),
  










  inboxEnabled: z.boolean().default(false).volatile(),
  









  racoonsRecordOnly: z.boolean().default(false).volatile(),
  





  racoonsStorageRoot: z.string().default("").volatile(),
  




  racoonsContextWindowTokens: z.number().min(0).default(0).volatile(),
  
  inboxDir: z.string().default("").volatile(),
  



  inboxRescanIntervalMs: z.number().min(1000).default(5000).volatile(),
  











  microcompactEnabled: z.boolean().default(false).volatile(),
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
  




  enabled: { get(): boolean };
  accessRequestTimeoutMs?: { get(): number | undefined };
  
  racoonsRecordOnly?: { get(): boolean | undefined };
  
  racoonsStorageRoot?: { get(): string | undefined };
  
  racoonsContextWindowTokens?: { get(): number | undefined };
  
  wakeCoalesceWindowMs?: { get(): number | undefined };
  
  inboxEnabled?: { get(): boolean | undefined };
  
  inboxDir?: { get(): string | undefined };
  
  inboxRescanIntervalMs?: { get(): number | undefined };
  
  microcompactEnabled?: { get(): boolean | undefined };
}










type CordisContext = AdapterContext & {
  effect: (execute: () => unknown, label?: string) => unknown;
  





  inject?: (
    services: readonly string[],
    callback: (child: SessionProjectionChildLike) => void,
  ) => unknown;
  





  get?: (name: string) => unknown;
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






type WakeActivitySource = (
  workerId: string,
  n: number,
) => readonly WorkerActivityEntry[];


export const WAKE_DIGEST_ACTIVITY_COUNT = 3;


export const WAKE_ACTIVITY_DIGEST_HEADING = "## Recent worker activity";


export const INBOX_JOBS_HEADING = "## Inbox jobs";















export function assembleActivityDigest(
  notices: readonly WakeNotice[],
  recentActivities: WakeActivitySource,
): string {
  const lines: string[] = [];
  for (const notice of notices) {
    const entries = recentActivities(
      notice.workerId,
      WAKE_DIGEST_ACTIVITY_COUNT,
    );
    for (const entry of entries) {
      const phrase = clampActivity(entry.phrase);
      if (phrase !== null) {
        lines.push(`- ${notice.workerId} · ${phrase}`);
      }
    }
  }
  if (lines.length === 0) return "";
  return [WAKE_ACTIVITY_DIGEST_HEADING, "", ...lines].join("\n");
}




















export function composeWakeText(
  multitask: Multitask,
  sessionId: string,
  suppressPromptedAccessAsk?: (requestId: string) => boolean,
  recentActivities?: WakeActivitySource,
  language: PolicyLanguage = "en",
): string | null {
  const drained = multitask.drainWake(sessionId);
  if (drained === undefined) return null;

  
  if (
    drained.wake.source === "peer" &&
    (drained.wake.peerMessages ?? []).length > 0
  ) {
    return assemblePeerWakeTurn(drained.wake.peerMessages ?? [], language);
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

  
  
  
  
  
  const externalJobs = drained.wake.externalJobs ?? [];

  if (
    notices.length === 0 &&
    accessRequests.length === 0 &&
    (drained.wake.accessNotices ?? []).length === 0 &&
    externalJobs.length === 0
  ) {
    return null;
  }

  const reminder = assembleTurnReminder(
    multitask.listTodos(sessionId),
    null,
    language,
  );
  const wake = assembleWakeTurn(
    notices,
    {
      requests: accessRequests,
      resolved: drained.wake.accessNotices ?? [],
    },
    language,
  );
  const inboxSection =
    externalJobs.length > 0
      ? [
          INBOX_JOBS_HEADING,
          "",
          ...externalJobs.map(
            (job) =>
              `### Inbox job ${job.jobId}\n${clampReport(job.promptText)}`,
          ),
        ].join("\n")
      : "";
  const body = inboxSection.length > 0
    ? `${reminder}\n\n${wake}\n\n${inboxSection}`
    : `${reminder}\n\n${wake}`;
  
  
  
  const digest =
    recentActivities !== undefined
      ? assembleActivityDigest(notices, recentActivities)
      : "";
  return digest.length > 0 ? `${body}\n\n${digest}` : body;
}




















export function apply(ctx: CordisContext, config: PluginConfig): void {
  
  
  const enabled: boolean = Boolean(config.enabled.get());

  if (!enabled) {
    
    
    return;
  }

  
  
  
  
  
  
  
  
  const language: PolicyLanguage = resolveHostPolicyLanguage(
    typeof ctx.get === "function" ? (name: string) => ctx.get?.(name) : undefined,
  );

  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  let dispatcherMarkProbe: DispatcherMarkProbe | null = null;
  registerSessionKindProjection(ctx, () => dispatcherMarkProbe ?? undefined);

  const markers: StorageDomainDurability = createStorageDomainDurability(
    ctx.storageDomain,
  );

  
  
  
  
  const inboxEnabled = config.inboxEnabled?.get() === true;
  const rawInboxDir = config.inboxDir?.get();
  const inboxRoot =
    typeof rawInboxDir === "string" && rawInboxDir.trim().length > 0
      ? resolve(rawInboxDir.trim())
      : "";
  
  const rawRescan = config.inboxRescanIntervalMs?.get();
  const inboxRescanIntervalMs =
    typeof rawRescan === "number" && Number.isFinite(rawRescan)
      ? Math.max(1000, rawRescan)
      : 5000;

  
  
  
  
  
  
  
  
  const racoonsEnforcement = config.racoonsRecordOnly?.get() === true
    ? "record-only" as const
    : "apply" as const;
  const rawRacoonsRoot = config.racoonsStorageRoot?.get();
  const racoonsStorageRoot =
    typeof rawRacoonsRoot === "string" && rawRacoonsRoot.trim().length > 0
      ? resolve(rawRacoonsRoot.trim())
      : undefined;
  const rawWindowTokens = config.racoonsContextWindowTokens?.get();
  
  
  
  const wholeWindowTokens =
    typeof rawWindowTokens === "number" && Number.isFinite(rawWindowTokens)
      ? Math.floor(rawWindowTokens)
      : 0;
  const racoonsContextWindowTokens = wholeWindowTokens >= 1 ? wholeWindowTokens : null;

  





  const inboxError = (error: unknown, context: string): void => {
    try {
      console.warn(`[multitask-dispatcher] inbox ${context}:`, error);
    } catch {
      
    }
  };

  
















  const writeInboxResolution = (resolution: InboxJobResolution): void => {
    void (async () => {
      const checkpoint: InboxJobCheckpoint | undefined = await markers.inbox
        .get(resolution.jobId)
        .catch(() => undefined);
      const startedAtMs =
        checkpoint?.presentedAtMs ?? checkpoint?.claimedAtMs ?? null;
      const dir =
        resolution.jobDir.length > 0
          ? resolution.jobDir
          : join(inboxRoot, resolution.jobId);
      const write = async (): Promise<void> => {
        const nowMs = Date.now();
        if (resolution.kind === "replied") {
          await writeInboxReply(
            dir,
            resolution.jobId,
            resolution.replyText,
            startedAtMs,
            nowMs,
          );
        } else if (resolution.kind === "failed") {
          await writeInboxFailed(
            dir,
            resolution.jobId,
            resolution.error,
            startedAtMs,
            nowMs,
          );
        } else {
          await writeInboxCancelled(
            dir,
            resolution.jobId,
            resolution.reason,
            startedAtMs,
            nowMs,
          );
        }
      };
      try {
        await write();
      } catch (first) {
        try {
          await write();
        } catch (second) {
          inboxError(
            [first, second],
            `reply write ${resolution.jobId} (${resolution.kind}); the boot rescan will retry`,
          );
          return;
        }
      }
      await markers.inbox
        .record({
          jobId: resolution.jobId,
          state: resolution.kind,
          jobDir: dir,
          sessionId: resolution.sessionId,
          todoId: resolution.todoId,
          claimedAtMs: checkpoint?.claimedAtMs ?? startedAtMs ?? Date.now(),
          presentedAtMs: checkpoint?.presentedAtMs ?? startedAtMs,
          endedAtMs: Date.now(),
          presentAttempts: checkpoint?.presentAttempts ?? 1,
        })
        .catch((error) =>
          inboxError(error, `checkpoint terminal ${resolution.jobId}`),
        );
    })().catch((error) => inboxError(error, `resolution ${resolution.jobId}`));
  };

  
  let multitaskRef: Multitask | null = null;
  





  let racoonsMount: RacoonsMountHandle | null = null;
  


















  const spawnTitlesInFlight: Array<{ readonly title: string }> = [];
  const host: CordisDshHost = createCordisDshHost(ctx, {
    markers,
    
    
    workerAgentDef: createWorkerAgentDef(language),
    language,
    composeWakeText: (sessionId) => {
      if (multitaskRef === null) return null;
      
      
      
      
      
      
      return composeWakeText(
        multitaskRef,
        sessionId,
        (requestId) =>
          pumpFor(sessionId).suppressesConversational(requestId),
        (workerId, n) => host.recentActivities(workerId, n),
        language,
      );
    },
    
    
    
    workerLocalTools: (workerSessionId) => {
      if (multitaskRef === null) return [];
      const tools = createWorkerLocalToolDefs({
        multitask: multitaskRef,
        
        
        
        resolveWorkerId: (exec) => {
          const sessionId = resolveExecSessionId(exec);
          if (sessionId === null) return null;
          return host.owns(sessionId) ? sessionId : null;
        },
      });
      
      
      
      
      
      
      if (racoonsMount === null) return tools;
      const sessionId = typeof workerSessionId === "string" ? workerSessionId : "";
      if (sessionId === "") return tools;
      return [...tools, ...racoonsMount.recallToolDefs(sessionId)];
    },
    
    
    
    
    
    
    
    
    
    
    
    
    
    onDispatcherSpawned: (agent, sessionId, generation) => {
      const pending = spawnTitlesInFlight.shift();
      lifecycle.activate(agent, {
        generation,
        ...(pending === undefined ? {} : { title: pending.title }),
      });
    },
    
    
    
    
    dispatcherGenerationOf: (sessionId) =>
      lifecycle.dispatcherGeneration(sessionId),
    
    
    
    
    
    
    
    
    
    sessionKindOf: (session) =>
      sessionKindOf(resolveSessionProjections(ctx), session),
    onUserDispatcherResumed: (agent) => {
      const outcome = lifecycle.activate(agent);
      if (outcome.ok) return;
      
      
      
      if (outcome.reason === "already-active-here") return;
      try {
        console.warn(
          `[multitask-dispatcher] resumed dispatcher ${String(agent.session.id)} was not re-activated: ${outcome.reason}`,
        );
      } catch {
        
      }
    },
    
    
    
    
    onWorkerReattached: (workerId, parentSessionId) => {
      multitaskRef?.reclaimWorker(workerId, parentSessionId);
    },
  });
  
  
  
  dispatcherMarkProbe = (sessionId) => host.dispatcherMarkAnswer(sessionId);
  const accessTimeoutMs = config.accessRequestTimeoutMs?.get();
  
  
  const rawWakeCoalesce = config.wakeCoalesceWindowMs?.get();
  const wakeCoalesceWindowMs =
    typeof rawWakeCoalesce === "number" && Number.isFinite(rawWakeCoalesce)
      ? Math.max(0, rawWakeCoalesce)
      : 0;
  const multitask: Multitask = createMultitask(host, {
    durability: markers,
    ...(accessTimeoutMs !== undefined
      ? { access: { timeoutMs: accessTimeoutMs } }
      : {}),
    
    
    ...(wakeCoalesceWindowMs > 0
      ? { wake: { coalesceWindowMs: wakeCoalesceWindowMs } }
      : {}),
    
    
    
    
    
    isLiveDispatcherSession: (sessionId) =>
      lifecycle.isDispatcherSession(sessionId),
    
    
    
    
    
    
    
    
    
    
    isDurablyMarkedDispatcher: (sessionId) =>
      host.isDurablyMarkedDispatcher(sessionId),
    
    
    
    
    
    
    findDurableWorker: (workerId) => host.workerSessionMark(workerId),
    
    
    
    
    
    isAgentAlive: (workerId) => ctx.agents.get(workerId) !== undefined,
    
    
    onInboxJobResolved: writeInboxResolution,
  });
  multitaskRef = multitask;

  
  
  
  
  
  host.onWorkerToolCall((workerId) => multitask.noteToolCall(workerId));

  
  
  
  
  
  
  
  
  
  
  host.onDispatcherUserMessage((sessionId) => {
    multitask.releaseWaits(sessionId, "user-message");
  });

  
  
  
  
  
  
  
  
  
  
  
  const accessPumps = new Map<string, AccessPromptPump>();
  const pumpFor = (sessionId: string): AccessPromptPump => {
    let pump = accessPumps.get(sessionId);
    if (pump === undefined) {
      pump = createAccessPromptPump({
        ...(ctx.userQuestions !== undefined
          ? { userQuestions: ctx.userQuestions }
          : {}),
        
        language,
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
  








  const accessToolHoldersBySession = new Set<string>();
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

  





  const releaseGlobalAccessToolForSession = (sessionId: string): void => {
    if (!accessToolHoldersBySession.delete(sessionId)) return;
    releaseGlobalAccessTool();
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
      
      
      
      
      
      
      
      
      
      
      
      spawnDispatcher: async (opts: DispatcherSpawnOptions) => {
        const pendingTitle = { title: opts.title };
        spawnTitlesInFlight.push(pendingTitle);
        try {
          return await host.spawnDispatcher(opts);
        } finally {
          const index = spawnTitlesInFlight.indexOf(pendingTitle);
          if (index >= 0) spawnTitlesInFlight.splice(index, 1);
        }
      },
      
      language,
    };
    
    
    
    
    
    const scopedTools = agent?.ctx?.tools;
    const disposers =
      scopedTools !== undefined && typeof scopedTools.register === "function"
        ? registerDispatcherTools({ ctx: { tools: scopedTools }, ...toolDeps })
        : registerDispatcherTools({ ctx, ...toolDeps });
    
    
    
    
    
    if (racoonsMount !== null) {
      disposers.push(
        racoonsMount.recallTools(
          scopedTools !== undefined && typeof scopedTools.register === "function"
            ? scopedTools
            : ctx.tools,
          sessionId,
        ),
      );
    }
    acquireGlobalAccessTool();
    accessToolHoldersBySession.add(sessionId);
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
    releaseGlobalAccessToolForSession(sessionId);
  };

  const deactivateAllToolSurfaces = (): void => {
    for (const sessionId of [...sessionToolDisposers.keys()]) {
      deactivateToolSurface(sessionId);
    }
  };

  
  
  
  
  
  
  
  
  
  
  const rebuildAndNotice = async (sessionId: string): Promise<void> => {
    
    
    const activation = lifecycle.activationGeneration(sessionId);
    let notice: string | null = null;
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
    
    pumpFor(sessionId).sync();
    
    
    
    
    
    
    
    
    
    void host.refreshDispatcherMarks();
    
    
    
    
    void host.refreshWorkerSessionMarks();
    if (notice !== null) {
      
      
      
      
      
      
      
      lifecycle.wakeNotice(sessionId, notice);
    }
    
    
    
    
    
    
    multitask.redriveUndelivered(sessionId);
    
    
    
    
    
    if (inboxEnabled && inboxRoot.length > 0) {
      await rescanInboxCheckpoints().catch((error) =>
        inboxError(error, "boot rescan"),
      );
    }
  };

  const lifecycle = bindDispatcherLifecycle(ctx, host, multitask, {
    policyEnabled: enabled,
    
    
    policyLanguage: language,
    
    
    
    
    
    peerLabelOf: (session) => {
      try {
        return subagentLabelOf(resolveSessionProjections(ctx), session);
      } catch {
        return null;
      }
    },
    onActivated: (sessionId) => {
      activateToolSurface(sessionId);
      
      
      void rebuildAndNotice(sessionId);
    },
    
    
    onDeactivated: (sessionId) => {
      deactivateToolSurface(sessionId);
      
      
      
      multitask.clearSessionAccessPolicy(sessionId);
      
      
      
      
      
      multitask.cancelWaits(sessionId);
      
      
      
      accessPumps.get(sessionId)?.reset();
    },
  });

  
  
  
  
  
  
  
  const microcompactEnabled = config.microcompactEnabled?.get() === true;
  if (microcompactEnabled) {
    ctx.effect(
      function* () {
        yield registerMicrocompact(
          ctx,
          {
            enabled: true,
            shouldHandle: (sessionId) =>
              lifecycle.isDispatcherSession(sessionId),
            onOutcome: (outcome) => {
              
              
              
              if (!outcome.compacted) return;
              const boundary = outcome.boundary;
              try {
                console.info(
                  `[multitask-dispatcher] microcompact ${boundary?.sessionId ?? "?"} #${boundary?.passSeq ?? "?"}: cleared ${outcome.clearedCount} tool results, ${boundary?.clearedBytes ?? 0} bytes, freed ${outcome.freedTokens} tokens`,
                );
              } catch {
                
              }
            },
          },
          markers,
          () => {
            
            
            
            try {
              return (ctx.get?.("tokenMeter") ?? undefined) as
                | TokenMeterLike
                | undefined;
            } catch {
              return undefined;
            }
          },
        );
      },
      "multitask-dispatcher: microcompact",
    );
  }

  

  








  const presentInboxJob = async (
    jobId: string,
    jobDir: string,
    promptText: string,
  ): Promise<void> => {
    const sessionId = lifecycle.dispatcherSessionIds()[0];
    if (sessionId === undefined) return;
    const checkpoint: InboxJobCheckpoint | undefined = await markers.inbox
      .get(jobId)
      .catch(() => undefined);
    if (
      checkpoint !== undefined &&
      checkpoint.sessionId !== null &&
      lifecycle.isDispatcherSession(checkpoint.sessionId)
    ) {
      
      
      
      
      const ownerTodo = multitask
        .listTodos(checkpoint.sessionId)
        .find(
          (todo) =>
            todo.external?.kind === "inbox" && todo.external.jobId === jobId,
        );
      if (ownerTodo !== undefined) return;
    }
    const result = multitask.enqueueExternalJob({
      sessionId,
      jobId,
      jobDir,
      promptText,
    });
    const nowMs = Date.now();
    await markers.inbox
      .record({
        jobId,
        state: "presented",
        jobDir,
        sessionId,
        todoId: result.ok ? result.todoId : (checkpoint?.todoId ?? null),
        claimedAtMs: checkpoint?.claimedAtMs ?? nowMs,
        presentedAtMs: checkpoint?.presentedAtMs ?? nowMs,
        endedAtMs: null,
        presentAttempts: (checkpoint?.presentAttempts ?? 0) + 1,
      })
      .catch((error) => inboxError(error, `checkpoint presented ${jobId}`));
  };

  




  const onInboxJobClaimed = async (entry: InboxQueueEntry): Promise<void> => {
    await markers.inbox
      .record({
        jobId: entry.jobId,
        state: "claimed",
        jobDir: entry.dir,
        sessionId: null,
        todoId: null,
        claimedAtMs: Date.now(),
        presentedAtMs: null,
        endedAtMs: null,
        presentAttempts: 0,
      })
      .catch((error) => inboxError(error, `checkpoint claimed ${entry.jobId}`));
    await presentInboxJob(entry.jobId, entry.dir, entry.text).catch((error) =>
      inboxError(error, `present ${entry.jobId}`),
    );
  };

  








  const rescanInboxCheckpoints = async (): Promise<void> => {
    let checkpoints: readonly InboxJobCheckpoint[];
    try {
      checkpoints = await markers.inbox.list();
    } catch (error) {
      inboxError(error, "boot rescan list");
      return;
    }
    for (const checkpoint of checkpoints) {
      
      
      if (
        checkpoint === null ||
        typeof checkpoint !== "object" ||
        typeof (checkpoint as InboxJobCheckpoint).jobId !== "string" ||
        typeof (checkpoint as InboxJobCheckpoint).jobDir !== "string" ||
        typeof (checkpoint as InboxJobCheckpoint).state !== "string"
      ) {
        continue;
      }
      if (
        checkpoint.state === "replied" ||
        checkpoint.state === "failed" ||
        checkpoint.state === "cancelled"
      ) {
        continue;
      }
      const dir =
        checkpoint.jobDir.length > 0
          ? checkpoint.jobDir
          : join(inboxRoot, checkpoint.jobId);
      const disk: InboxJobDiskState | null = await readInboxJobDiskState(
        dir,
      ).catch(() => null);
      const diskOutcome: InboxJobState | null = disk?.replyPresent
        ? "replied"
        : disk !== null &&
            (disk.status === "replied" ||
              disk.status === "failed" ||
              disk.status === "cancelled")
          ? disk.status
          : null;
      if (diskOutcome !== null) {
        await markers.inbox
          .record({
            ...checkpoint,
            state: diskOutcome,
            endedAtMs: checkpoint.endedAtMs ?? Date.now(),
          })
          .catch((error) =>
            inboxError(error, `checkpoint adopt ${checkpoint.jobId}`),
          );
        continue;
      }
      const text = await resolveInboxJobText(inboxRoot, dir, checkpoint.jobId);
      if (text === null) {
        inboxError(
          new Error(
            `no resolvable prompt for job ${checkpoint.jobId}; keeping ${checkpoint.state}`,
          ),
          "boot rescan",
        );
        continue;
      }
      await presentInboxJob(checkpoint.jobId, dir, text).catch((error) =>
        inboxError(error, `boot re-present ${checkpoint.jobId}`),
      );
    }
  };

  
  
  
  
  if (inboxEnabled && inboxRoot.length > 0) {
    const inboxWatcher = startInboxWatcher({
      root: inboxRoot,
      rescanIntervalMs: inboxRescanIntervalMs,
      onJob: (entry) => {
        void onInboxJobClaimed(entry);
      },
      onError: (error, context) => inboxError(error, context),
    });
    ctx.effect(
      () => () => {
        inboxWatcher.stop();
      },
      "multitask-dispatcher: inbox watcher",
    );
  }

  
  
  
  
  
  
  
  ctx.effect(
    () => {
      const mount = registerRacoonsMount(ctx, {
        enforcement: racoonsEnforcement,
        ...(racoonsStorageRoot === undefined
          ? {}
          : { racoonsStorageRoot }),
        contextWindowTokens: racoonsContextWindowTokens,
      });
      racoonsMount = mount;
      return () => {
        racoonsMount = null;
        void mount.dispose();
      };
    },
    "multitask-dispatcher: racoons",
  );

  
  
  
  
  
  ctx.effect(function* () {
    yield registerDispatcherStartCommand({
      ctx,
      activeSessionId: () => lifecycle.dispatcherSessionId(),
      activate: (agent) => lifecycle.activate(agent),
    });
  }, "multitask-dispatcher: dsh-bot command");

  
  
  
  
  
  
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
      
      
      
      
      
      
      
      multitask.dispose();
      host.dispose();
      void markers.dispose();
    },
    "multitask-dispatcher: plugin teardown",
  );
}
