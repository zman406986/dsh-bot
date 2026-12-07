import type { Multitask } from "../core/multitask.js";
import { isTerminalStatus } from "../core/types.js";
import {
  assembleSessionPolicy,
  assembleTurnReminder,
  buildPeerRosterSnapshot,
} from "../core/policy/assembler.js";
import {
  blocksToText,
  textBlocks,
  type ContentBlock,
} from "./content-blocks.js";
import type { AdapterContext, AgentLike, CordisDshHost } from "./cordis-dsh-host.js";
import {
  noticeMessage,
  WAKE_SOURCE_KIND,
  wakeUserMessage,
} from "./wake-copy.js";
import { RESTART_NOTICE_SUMMARY } from "./restart-notice.js";
import {
  ACTIVATION_NOTICE_SUMMARY,
  DISPATCHER_START_SUCCESS,
} from "./activation-command.js";
import {
  AGENT_TEAMWORK_CONFLICT_NOTICE,
  AGENT_TEAMWORK_CONFLICT_SUMMARY,
  readDispatcherTeamworkState,
} from "./teamwork-guard.js";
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
    
    
    
    void Promise.resolve(agent.inject(pluginContextMessage(text))).catch(() => {
      
    });
  } catch {
    
  }
}


interface TranscriptEventLike {
  readonly type?: unknown;
  readonly seq?: unknown;
  readonly data?: unknown;
}






const COMMITTED_USER_MESSAGE_EVENT = "user/message";


interface SessionQueryLike {
  listEvents(sessionId: string): unknown;
}








function readSessionQuery(ctx: AdapterContext): SessionQueryLike | undefined {
  if (typeof ctx.get !== "function") return undefined;
  try {
    const service = ctx.get("sessionQuery");
    if (typeof service !== "object" || service === null) return undefined;
    const candidate = service as Partial<SessionQueryLike>;
    if (typeof candidate.listEvents !== "function") return undefined;
    return service as SessionQueryLike;
  } catch {
    return undefined;
  }
}


function messageText(content: unknown): string {
  if (!Array.isArray(content)) return "";
  return content
    .map((block) =>
      typeof block === "object" && block !== null
        ? (block as { readonly text?: unknown }).text
        : undefined,
    )
    .filter((part): part is string => typeof part === "string")
    .join("");
}


function isCommittedProducerMessage(event: TranscriptEventLike): boolean {
  if (event.type !== COMMITTED_USER_MESSAGE_EVENT) return false;
  const data = event.data;
  if (typeof data !== "object" || data === null) return false;
  const record = data as {
    readonly role?: unknown;
    readonly source?: { readonly kind?: unknown } | null;
  };
  if (record.role !== "user") return false;
  if (typeof record.source !== "object" || record.source === null) {
    return false;
  }
  return record.source.kind === WAKE_SOURCE_KIND;
}








export type TeamLeaderStopReason =
  | "completed"
  | "error"
  | "aborted"
  | "max-tokens"
  | "interrupted"
  | "blocked"
  | "forked";


const TEAM_LEADER_STOP_REASONS: ReadonlySet<string> = new Set([
  "completed",
  "error",
  "aborted",
  "max-tokens",
  "interrupted",
  "blocked",
  "forked",
]);







export interface TeamLeaderIdleSignal {
  readonly text: string;
  readonly stopReason: TeamLeaderStopReason | null;
  







  readonly stopSeq?: number;
  




  readonly obligationsOpen?: boolean;
}







function assistantMessageText(event: TranscriptEventLike): string {
  const data = event.data;
  if (typeof data !== "object" || data === null) return "";
  const message = (data as { readonly message?: unknown }).message;
  if (typeof message !== "object" || message === null) return "";
  const content = (message as { readonly content?: unknown }).content;
  if (!Array.isArray(content)) return "";
  return blocksToText(content as readonly ContentBlock[]);
}


function turnEndStopReason(
  event: TranscriptEventLike,
): TeamLeaderStopReason | null {
  const data = event.data;
  if (typeof data !== "object" || data === null) return null;
  const reason = (data as { readonly reason?: unknown }).reason;
  if (typeof reason !== "object" || reason === null) return null;
  const kind = (reason as { readonly kind?: unknown }).kind;
  if (typeof kind !== "string" || !TEAM_LEADER_STOP_REASONS.has(kind)) {
    return null;
  }
  return kind as TeamLeaderStopReason;
}













function policyNodeSurvives(
  positions: readonly { readonly event: TranscriptEventLike; readonly seq: number }[],
  seq: number,
): boolean {
  for (const { event, seq: eventSeq } of positions) {
    const data =
      typeof event.data === "object" && event.data !== null
        ? (event.data as Record<string, unknown>)
        : undefined;
    const type = typeof event.type === "string" ? event.type : "";
    if (type.startsWith("compaction/")) {
      
      
      if (eventSeq > seq) return false;
    }
    if (data === undefined) continue;
    const shadowedSeqs = data["shadowedSeqs"];
    if (
      Array.isArray(shadowedSeqs) &&
      shadowedSeqs.some((shadowed) => shadowed === seq)
    ) {
      return false;
    }
    const shadowedRange = data["shadowedRange"];
    if (typeof shadowedRange === "object" && shadowedRange !== null) {
      const range = shadowedRange as {
        readonly start?: unknown;
        readonly end?: unknown;
      };
      if (
        typeof range.start === "number" &&
        typeof range.end === "number" &&
        seq >= range.start &&
        seq <= range.end
      ) {
        return false;
      }
    }
    const surfaceOp = data["surfaceOp"];
    if (typeof surfaceOp === "object" && surfaceOp !== null) {
      const op = surfaceOp as {
        readonly op?: unknown;
        readonly startSeq?: unknown;
        readonly endSeq?: unknown;
      };
      if (
        op.op === "replace" &&
        typeof op.startSeq === "number" &&
        typeof op.endSeq === "number" &&
        seq >= op.startSeq &&
        seq <= op.endSeq &&
        eventSeq > seq
      ) {
        return false;
      }
    }
  }
  return true;
}

















function readTranscriptEvents(
  ctx: AdapterContext,
  agent: AgentLike,
): readonly unknown[] | undefined {
  const query = readSessionQuery(ctx);
  if (query !== undefined) {
    let listed: unknown;
    try {
      listed = query.listEvents(String(agent.session.id));
    } catch {
      return undefined;
    }
    if (
      listed !== null &&
      typeof listed === "object" &&
      typeof (listed as { then?: unknown }).then !== "function" &&
      Array.isArray(listed)
    ) {
      return listed;
    }
    return undefined;
  }
  const session = agent.session as unknown as {
    snapshotEvents?: () => unknown;
  };
  if (typeof session.snapshotEvents !== "function") return undefined;
  try {
    const listed = session.snapshotEvents();
    return Array.isArray(listed) ? listed : undefined;
  } catch {
    return undefined;
  }
}

































function transcriptCarriesPolicy(
  ctx: AdapterContext,
  agent: AgentLike,
  policy: string,
): boolean {
  const listed = readTranscriptEvents(ctx, agent);
  if (listed === undefined) return false;
  const events = listed.filter(
    (event): event is TranscriptEventLike =>
      typeof event === "object" && event !== null,
  );
  if (events.length === 0) return false;
  
  
  
  
  const allHaveSeq = events.every(
    (event) =>
      typeof event.seq === "number" && Number.isFinite(event.seq),
  );
  const positions = events.map((event, index) => ({
    event,
    seq: allHaveSeq ? (event.seq as number) : index,
  }));
  for (const { event, seq } of positions) {
    if (!isCommittedProducerMessage(event)) continue;
    const data = event.data as { readonly content?: unknown };
    if (!messageText(data.content).includes(policy)) continue;
    if (policyNodeSurvives(positions, seq)) return true;
  }
  return false;
}


interface SessionSurfaceLike {
  readonly nodes?: unknown;
}


interface SurfaceSessionLike {
  readonly surface?: SessionSurfaceLike | null;
  readonly eventAt?: (seq: never) => unknown;
}


type SurfacePolicyState = "present" | "absent" | "unknown";
























function policyOnLiveSurface(
  agent: AgentLike,
  policy: string,
): SurfacePolicyState {
  const session = agent.session as unknown as SurfaceSessionLike;
  const surface = session.surface;
  if (surface === undefined || surface === null) return "unknown";
  const nodes = surface.nodes;
  if (!Array.isArray(nodes)) return "unknown";
  if (typeof session.eventAt !== "function") return "unknown";
  for (const node of nodes) {
    let event: unknown;
    try {
      event = session.eventAt(node as never);
    } catch {
      return "unknown";
    }
    if (typeof event !== "object" || event === null) return "unknown";
    if (!isCommittedProducerMessage(event as TranscriptEventLike)) continue;
    const data = (event as TranscriptEventLike).data as {
      readonly content?: unknown;
    };
    
    
    if (messageText(data.content) === policy) return "present";
  }
  return "absent";
}
















type SurfaceHeadState = "system" | "empty" | "other" | "unknown";

function surfaceHeadState(agent: AgentLike): SurfaceHeadState {
  const session = agent.session as unknown as SurfaceSessionLike;
  const surface = session.surface;
  if (surface === undefined || surface === null) return "unknown";
  const nodes = surface.nodes;
  if (!Array.isArray(nodes)) return "unknown";
  if (typeof session.eventAt !== "function") return "unknown";
  if (nodes.length === 0) return "empty";
  let event: unknown;
  try {
    event = session.eventAt(nodes[0] as never);
  } catch {
    return "unknown";
  }
  if (typeof event !== "object" || event === null) return "unknown";
  return (event as { readonly type?: unknown }).type === "system/message"
    ? "system"
    : "other";
}


function sessionIdOfRef(ref: unknown): string | null {
  if (typeof ref === "object" && ref !== null) {
    const id = (ref as { readonly id?: unknown }).id;
    if (id !== undefined && id !== null) return String(id);
  }
  if (typeof ref === "string" && ref.length > 0) return ref;
  return null;
}















function tryWake(agent: AgentLike, text: string): void {
  if (text.length === 0) return;
  try {
    
    
    
    void Promise.resolve(agent.followup(wakeUserMessage(text))).catch(() => {
      
    });
  } catch {
    
  }
}










interface PendingNotice {
  readonly text: string;
  readonly summary: string;
  readonly idPrefix: string;
  



  readonly requiredUserEpoch: number | null;
}


const pendingNotices = new WeakMap<AgentLike, PendingNotice[]>();


const realUserMessageEpoch = new WeakMap<AgentLike, number>();

function enqueueNotice(agent: AgentLike, notice: PendingNotice): void {
  const queue = pendingNotices.get(agent);
  if (queue === undefined) {
    pendingNotices.set(agent, [notice]);
  } else {
    queue.push(notice);
  }
  
  
  tryFlushNotices(agent, false);
}









function tryFlushNotices(agent: AgentLike, defer: boolean): void {
  const queue = pendingNotices.get(agent);
  if (queue === undefined || queue.length === 0) return;
  
  
  
  
  
  
  
  if (surfaceHeadState(agent) === "empty") return;
  const seen = realUserMessageEpoch.get(agent) ?? 0;
  while (queue.length > 0) {
    const next = queue[0];
    if (next === undefined) break;
    if (next.requiredUserEpoch !== null && seen < next.requiredUserEpoch) {
      break;
    }
    queue.shift();
    
    
    
    
    
    
    if (defer) {
      queueMicrotask(() => {
        appendNotice(agent, next);
      });
    } else {
      appendNotice(agent, next);
    }
  }
  if (queue.length === 0) pendingNotices.delete(agent);
}






function appendNotice(agent: AgentLike, notice: PendingNotice): void {
  const append = agent.session.append;
  if (typeof append !== "function") return;
  try {
    const event = append.call(
      agent.session,
      "user/message",
      noticeMessage(notice.idPrefix, notice.text, notice.summary),
      { surfaceOp: "append" },
    );
    
    
    void Promise.resolve(event).catch(() => {
      
    });
  } catch {
    
  }
}























function tryActivationNotice(agent: AgentLike): void {
  enqueueNotice(agent, {
    text: DISPATCHER_START_SUCCESS,
    summary: ACTIVATION_NOTICE_SUMMARY,
    idPrefix: "multitask-activation-notice",
    requiredUserEpoch: null,
  });
}

















function tryTeamworkConflictNotice(agent: AgentLike, ctx: AdapterContext): void {
  const state = readDispatcherTeamworkState(ctx, agent);
  if (state === "on") {
    enqueueNotice(agent, {
      text: AGENT_TEAMWORK_CONFLICT_NOTICE,
      summary: AGENT_TEAMWORK_CONFLICT_SUMMARY,
      idPrefix: "multitask-teamwork-conflict",
      requiredUserEpoch: null,
    });
    return;
  }
  if (state === "unknown") {
    try {
      console.warn(
        "[multitask-dispatcher] could not read this dispatcher's Agent teamwork state; the coexistence guard could not run",
      );
    } catch {
      
    }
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
  








  queueNotice(sessionId: string, text: string, summary?: string): void;
  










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
  












  readonly onTeamLeaderIdle?: (
    sessionId: string,
    signal: TeamLeaderIdleSignal,
  ) => void;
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
  const onTeamLeaderIdle = options?.onTeamLeaderIdle;
  




  const sessions = new Map<string, AgentLike>();
  





  const activationUserMessageEpoch = new Map<string, number>();
  






  const generations = new Map<string, number>();
  









  const spawnGenerations = new Map<string, number>();
  








  const spawnTitles = new Map<string, string>();
  













  const origins = new Map<string, DispatcherOrigin>();
  












  const leaderLastText = new Map<string, string>();
  const leaderStopReasons = new Map<string, TeamLeaderStopReason>();
  





  const leaderStopSeqs = new Map<string, number>();
  let activationSeq = 0;
  let unbound = false;
  const disposers: Array<() => void> = [];
  







  const policyInjectInFlight = new Set<string>();

  







  function policyBytes(sessionId: string): string {
    return assembleSessionPolicy(
      true,
      origins.get(sessionId) ?? "user",
      spawnGenerations.get(sessionId) ?? 1,
      policyLanguage,
    );
  }

  function deactivateSession(sessionId: string): void {
    if (!sessions.has(sessionId)) return;
    const boundAgent = sessions.get(sessionId);
    sessions.delete(sessionId);
    policyInjectInFlight.delete(sessionId);
    activationUserMessageEpoch.delete(sessionId);
    
    
    if (boundAgent !== undefined) {
      pendingNotices.delete(boundAgent);
      realUserMessageEpoch.delete(boundAgent);
    }
    
    
    
    
    origins.delete(sessionId);
    leaderLastText.delete(sessionId);
    leaderStopReasons.delete(sessionId);
    leaderStopSeqs.delete(sessionId);
    
    
    
    
    
    multitask.wakeBus.cancelTurn(sessionId);
    host.unbindParent(sessionId);
    onDeactivated?.(sessionId);
  }

  






















  function peerRosterFor(selfSessionId: string) {
    const candidates = [...sessions.entries()]
      .filter(([sessionId]) =>
        multitask.canSeePeer(selfSessionId, sessionId),
      )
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

  









  function notifyTeamLeaderIdle(sessionId: string): void {
    if (onTeamLeaderIdle === undefined) return;
    if (origins.get(sessionId) !== "spawned") return;
    const liveWorker = multitask
      .listWorkers(sessionId)
      .some((worker) => !isTerminalStatus(worker.status));
    if (liveWorker) return;
    if (multitask.wakeBus.isBusy(sessionId)) return;
    if (multitask.wakeBus.peek(sessionId) !== undefined) return;
    const text = leaderLastText.get(sessionId);
    if (text === undefined || text.length === 0) return;
    
    
    
    const obligationsOpen = multitask
      .listTodos(sessionId)
      .some(
        (todo) =>
          !todo.delivered &&
          (todo.status === "pending" || todo.status === "in_progress"),
      );
    onTeamLeaderIdle(sessionId, {
      text,
      stopReason: leaderStopReasons.get(sessionId) ?? null,
      stopSeq: leaderStopSeqs.get(sessionId) ?? 0,
      obligationsOpen,
    });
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
            const policy = policyBytes(agentSessionId);
            const state = policyOnLiveSurface(boundAgent, policy);
            if (state === "present") {
              
              
              policyInjectInFlight.delete(agentSessionId);
            } else if (state === "absent") {
              
              
              
              
              
              if (!policyInjectInFlight.has(agentSessionId)) {
                tryInject(boundAgent, policy);
                policyInjectInFlight.add(agentSessionId);
              }
            }
          }
          
          
          
          
          if (policyEnabled) {
            tryInject(
              boundAgent,
              assembleTurnReminder(
                multitask.listTodos(agentSessionId),
                peerRosterFor(agentSessionId),
                policyLanguage,
                
                
                
                
                origins.get(agentSessionId) ?? "user",
                agentSessionId,
              ),
            );
          }
        }
        if (status === "idle") {
          
          
          
          
          
          
          
          
          
          
          
          
          
          
          
          
          if (policyEnabled && multitask.wakeBus.isBusy(agentSessionId)) {
            multitask.redriveUndelivered(agentSessionId);
          }
          
          
          policyInjectInFlight.delete(agentSessionId);
          multitask.wakeBus.noteTurnEnded(agentSessionId);
          
          
          
          
          
          
          
          
          notifyTeamLeaderIdle(agentSessionId);
        }
        return;
      }

      
      const workerId = host.workerIdOf(agentSessionId, agent);
      if (workerId === undefined) return;
      if (status === "running") {
        
        multitask.noteTurnStarted(workerId);
      }
      if (status === "idle") {
        
        host.emitStepBoundary(workerId);
      }
    }),
  );

  
  
  
  
  
  
  
  disposers.push(
    ctx.on("session/event", (...args: never[]) => {
      const [sessionRef, rawEvent] = args as unknown as [unknown, unknown];
      if (typeof rawEvent !== "object" || rawEvent === null) return;
      const type = (rawEvent as { readonly type?: unknown }).type;
      
      
      
      
      if (type === "system/message") {
        const headSessionId = sessionIdOfRef(sessionRef);
        if (headSessionId === null) return;
        const waiting = sessions.get(headSessionId);
        if (waiting === undefined) return;
        
        
        if (surfaceHeadState(waiting) !== "system") return;
        tryFlushNotices(waiting, true);
        return;
      }
      if (type === "user/message") {
        
        
        
        const source = (
          rawEvent as {
            readonly data?: {
              readonly source?: { readonly kind?: unknown };
            };
          }
        ).data?.source;
        if (source?.kind !== "user") return;
        const promptSessionId = sessionIdOfRef(sessionRef);
        if (promptSessionId === null) return;
        const waiting = sessions.get(promptSessionId);
        if (waiting === undefined) return;
        realUserMessageEpoch.set(
          waiting,
          (realUserMessageEpoch.get(waiting) ?? 0) + 1,
        );
        tryFlushNotices(waiting, true);
        return;
      }
      
      
      
      
      
      
      if (type === "assistant/message") {
        const textSessionId = sessionIdOfRef(sessionRef);
        if (textSessionId === null || !sessions.has(textSessionId)) return;
        const text = assistantMessageText(
          rawEvent as TranscriptEventLike,
        ).trim();
        if (text.length === 0) return;
        leaderLastText.set(textSessionId, text);
        return;
      }
      
      
      
      
      if (type === "turn/end") {
        const stopSessionId = sessionIdOfRef(sessionRef);
        if (stopSessionId === null || !sessions.has(stopSessionId)) return;
        const stopEvent = rawEvent as TranscriptEventLike;
        const stopReason = turnEndStopReason(stopEvent);
        if (stopReason !== null) {
          leaderStopReasons.set(stopSessionId, stopReason);
        }
        
        
        
        const observedSeq = stopEvent.seq;
        const previousSeq = leaderStopSeqs.get(stopSessionId) ?? 0;
        leaderStopSeqs.set(
          stopSessionId,
          typeof observedSeq === "number" && Number.isFinite(observedSeq)
            ? observedSeq
            : previousSeq + 1,
        );
        return;
      }
      if (type !== "compaction/end") {
        return;
      }
      if (!policyEnabled) return;
      const sessionId = sessionIdOfRef(sessionRef);
      if (sessionId === null) return;
      const agent = sessions.get(sessionId);
      if (agent === undefined) return;
      const policy = policyBytes(sessionId);
      
      
      if (policyOnLiveSurface(agent, policy) === "present") {
        policyInjectInFlight.delete(sessionId);
        return;
      }
      
      
      if (policyInjectInFlight.has(sessionId)) return;
      policyInjectInFlight.add(sessionId);
      tryInject(agent, policy);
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
    
    
    activationUserMessageEpoch.set(
      sessionId,
      realUserMessageEpoch.get(agent) ?? 0,
    );
    
    origins.set(sessionId, origin);
    
    
    if (title !== undefined && title.length > 0) {
      spawnTitles.set(sessionId, title);
    }
    
    
    activationSeq += 1;
    generations.set(sessionId, activationSeq);
    
    spawnGenerations.set(sessionId, generation);
    host.bindParent(agent, sessionId);
    
    
    
    
    
    
    if (policyEnabled) {
      const policy = assembleSessionPolicy(
        true,
        origin,
        generation,
        policyLanguage,
      );
      
      
      
      
      const state = policyOnLiveSurface(agent, policy);
      if (
        state === "absent" ||
        (state === "unknown" && !transcriptCarriesPolicy(ctx, agent, policy))
      ) {
        tryInject(agent, policy);
        
        
        
        policyInjectInFlight.add(sessionId);
      }
    }
    
    
    
    
    
    tryTeamworkConflictNotice(agent, ctx);
    tryActivationNotice(agent);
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

    queueNotice(sessionId: string, text: string, summary?: string): void {
      const agent = sessions.get(sessionId);
      if (agent === undefined) return;
      
      
      
      
      const activationEpoch =
        activationUserMessageEpoch.get(sessionId) ??
        (realUserMessageEpoch.get(agent) ?? 0);
      enqueueNotice(agent, {
        text,
        summary: summary ?? RESTART_NOTICE_SUMMARY,
        idPrefix: "multitask-restart-notice",
        requiredUserEpoch: activationEpoch + 1,
      });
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
