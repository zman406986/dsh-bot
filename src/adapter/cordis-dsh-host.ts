import type { DshHost } from "../core/dsh-host.js";
import type {
  DurableDispatcherMark,
  DurableDispatcherMarkAnswer,
  DurabilityPort,
} from "../core/durability.js";
import type { AgentMessageWakeOrigin } from "../core/peer-types.js";
import { randomUUID } from "node:crypto";
import { clampActivity, clampRecentResultExcerpt } from "../core/report-clamp.js";
import { readScopedToolList } from "../core/tools.js";
import {
  inheritSummonModelDefaults,
  isEmptySummonModelDefaults,
  normalizeSummonModelDefaults,
  type SummonModelDefaults,
} from "../core/session-model-defaults.js";
import {
  isTerminalStatus,
  type SettledEvent,
  type SpawnOptions,
  type TerminalWorkerStatus,
} from "../core/types.js";
import type {
  DispatcherSpawnOptions,
  DispatcherSpawnResult,
  ModelOptionPurpose,
  ModelOptionResolution,
  ModelRoute,
} from "../core/types.js";
import type { RosterRecentResultSource } from "../core/roster-snapshot.js";
import {
  NO_MODEL_ROUTE_GATE,
  resolveModelRoute,
  usableModelRoute,
  type ModelRouteGateSettings,
  type ModelRouteRole,
} from "../core/model-route-gate.js";
import {
  normalizeWorkerErrorReport,
  normalizeWorkerReport as normalizeWorkerTextReport,
} from "../worker/report.js";
import {
  WORKER_MAX_DEPTH,
  workerSpawnMaxDepth,
  type WorkerAgentDef,
} from "../worker/agent-def.js";
import { applyWorkerComposition } from "../worker/preset.js";
import { blocksToText, textBlocks, type ContentBlock } from "./content-blocks.js";
import type { StorageDomainLike } from "./durable-marker.js";
import {
  checkModelRouteInCatalog,
  formatModelOptionWarning,
  resolveModelOption as resolveModelOptionInCatalog,
  type ModelCatalogLike,
} from "./model-option.js";
import {
  WAKE_SOURCE_KIND,
  resumeWakeCueFor,
  wakeCueFor,
  wakeUserMessage,
} from "./wake-copy.js";
import {
  formatSummoningDispatcherHandoffLine,
  type DispatcherOrigin,
  type PolicyLanguage,
} from "../core/policy/prompts.js";

export type { WorkerAgentDef };





export interface AgentLike {
  readonly session: {
    readonly id: unknown;
    readonly header?: {
      readonly parentSession?: unknown;
      readonly delegationDepth?: number;
      




      readonly origin?: unknown;
      







      readonly cwd?: unknown;
    };
    





    requestHeader?(): unknown;
    








    append?(
      type: string,
      data: unknown,
      options?: { readonly surfaceOp?: "append" },
    ): unknown;
  };
  





  readonly status?: string;
  





  readonly model?: {
    current(): unknown;
  };
  





  readonly options?: AgentOptionsLike;
  followup(message: unknown): void;
  
  inject?(message: unknown): void;
  




  cancel?(
    cause: { readonly kind: "disposed" },
    options?: { readonly keepInbox?: boolean },
  ): void;
  








  readonly ctx?: {
    readonly tools?: ToolsLike;
    readonly systemPrompt?: SystemPromptLike;
  };
}


export interface SystemPromptLike {
  section(section: {
    readonly name: string;
    readonly order: number;
    readonly text: string;
    readonly interpolate?: boolean;
  }): () => void;
  getSectionOrder(name: string): number;
}

export interface ActivationLike {
  readonly childId: unknown;
  readonly messageId?: unknown;
  readonly result?: Promise<unknown>;
  
  dispose(): Promise<void>;
}





export interface AgentOptionsLike {
  readonly provider?: string;
  readonly model?: string;
  





  readonly reasoningEffort?: string | number;
  readonly maxTokens?: number;
  readonly [key: string]: unknown;
}










export interface TopLevelSessionMetaLike {
  readonly cwd?: string;
  














  readonly agentPreset?: string;
}


export interface CreateAgentOptionsLike {
  readonly sessionId: string;
  readonly meta?: TopLevelSessionMetaLike;
  readonly agentOptions?: AgentOptionsLike;
  







  readonly setup?: (
    agentCtx: unknown,
    agent: AgentLike,
  ) => void | Promise<void>;
  


  readonly signal?: AbortSignal;
}


export interface AgentHandleLike {
  readonly agent: AgentLike;
  dispose(): Promise<void>;
}

export interface ActivationSpecLike {
  readonly provider: string;
  readonly label: string;
  








  readonly childId?: unknown;
  readonly request: {
    readonly prompt: ContentBlock[];
    readonly parent: AgentLike;
    









    readonly maxDepth?: number;
    













    readonly agentOptions?: {
      readonly provider: string;
      readonly model: string;
      




      readonly reasoningEffort?: string;
    };
    
    readonly cwd?: string;
  };
  



  readonly signal: AbortSignal;
  
  readonly delivery: "parent" | "caller";
}

export interface JobSnapshotLike {
  readonly id: unknown;
  readonly kind: string;
  readonly label: string;
  readonly status: string;
  readonly startedAt: number;
  readonly finishedAt?: number;
  readonly owner?: unknown;
  readonly detail?: string;
}










export interface ToolsLike {
  
  get?(name: string, scope?: unknown): any;
  executable?(name: string, scope?: unknown): any;
  
  getAll?(scope?: unknown): ReadonlyArray<{ readonly name: string }>;
  
  schemas?(scope?: unknown): ReadonlyArray<{ readonly name: string }>;
  
  register?(definition: unknown): () => void;
}















export interface SubagentListEntryLike {
  readonly id: string;
  
  readonly name?: string;
  
  readonly path?: string;
  readonly label?: string;
  readonly mode?: string;
  readonly kind?: "diagnostic";
  readonly reason?: string;
  readonly parentId?: string;
  readonly depth?: number;
}





export interface CommandInvocationLike {
  readonly commandId: string;
  
  readonly agent: AgentLike;
  readonly rawInput?: string;
}


export interface CommandResultLike {
  readonly kind: "success" | "error";
  readonly text?: string;
}


export interface CommandDefinitionLike {
  
  readonly name: string;
  readonly description: string;
  



  readonly input?: {
    readonly hint: string;
    readonly attachments?: boolean;
  };
  readonly handler: (
    invocation: CommandInvocationLike,
  ) => CommandResultLike | Promise<CommandResultLike>;
}





export interface CommandsLike {
  register(definition: CommandDefinitionLike): () => void;
  execute?(
    agent: AgentLike,
    line: string,
    attachments: readonly unknown[],
    signal: AbortSignal,
  ): Promise<{ readonly result: CommandResultLike } | undefined>;
}





export interface AdapterContext {
  



  tools?: ToolsLike;
  



  commands?: CommandsLike;
  subagents: {
    startActivation(spec: ActivationSpecLike): Promise<ActivationLike>;
    interrupt(targetSessionId: unknown, authority: unknown): void;
    sendMessage(
      sender: AgentLike,
      targetId: unknown,
      content: ContentBlock[],
      options: { signal: AbortSignal },
    ): Promise<unknown>;
    








    listChildren?(
      parentSessionId: string,
      signal?: AbortSignal,
    ): Promise<readonly SubagentListEntryLike[]>;
    









    listDescendants?(
      rootSessionId: string,
      signal?: AbortSignal,
    ): Promise<readonly SubagentListEntryLike[]>;
    





    rootOf?(caller: AgentLike): AgentLike;
    






    capacityOf?(caller: AgentLike): {
      readonly running: number;
      readonly limit: number;
    };
  };
  agents: {
    get(id: unknown): AgentLike | undefined;
    


















    create?(options: CreateAgentOptionsLike): Promise<AgentHandleLike>;
  };
  












  sessionController?: {
    resolveAgent(
      sessionId: string,
    ): Promise<{ readonly agent: AgentLike } | { readonly error: unknown }>;
  };
  












  get?: (name: string) => unknown;
  jobs: {
    
    list(callerSessionId?: unknown): readonly JobSnapshotLike[];
  };
  storageDomain: StorageDomainLike;
  





  on(
    name: string,
    cb: (...args: never[]) => void,
    options?: { readonly prepend?: boolean },
  ): () => void;
}

export interface CordisDshHostOptions {
  
  markers?: DurabilityPort;
  







  isSummonRouteAllowed?: (route: ModelRoute) => boolean;
  
  workerAgentDef?: WorkerAgentDef;
  







  bookkeepingTimeoutMs?: number;
  




  language?: PolicyLanguage;
  







  modelRouteGate?: () => ModelRouteGateSettings;
  




  composeWakeText?: (sessionId: string) => string | null;
  




  workerLocalTools?: (workerSessionId: unknown) => readonly unknown[];
  





































  onDispatcherSpawned?: (
    agent: AgentLike,
    sessionId: string,
    generation: number,
    title?: string,
  ) => void;
  








  dispatcherGenerationOf?: (sessionId: string) => number | null;
  





















  onUserDispatcherResumed?: (
    agent: AgentLike,
    sessionId: string,
    origin: DispatcherOrigin,
  ) => void;
  












  sessionKindOf?: (session: unknown) => "dispatcher" | null;
  













  dispatcherClassOf?: (session: unknown) => DispatcherOrigin | null;
  










  onWorkerReattached?: (workerId: string, parentSessionId: string) => void;
  





















  onStockWorkerAdopted?: (
    workerId: string,
    parentSessionId: string,
    childSession: unknown,
    runId?: string,
  ) => void;
}




export interface CordisDshHost extends DshHost {
  

  bindParent(agent: AgentLike, sessionId: string): void;
  




  unbindParent(sessionId?: string): void;
  
  hasParent(): boolean;
  




  parentAgentOf(sessionId: string): AgentLike | undefined;
  





  currentRouteFor(sessionId: string): ModelRoute | undefined;
  





  sessionRouteFor(sessionId: string): ModelRoute | undefined;
  





  summonRouteDefaults(sessionId: string): Promise<SummonModelDefaults>;
  
  workerModelDefaultFor(agent: AgentLike): Promise<ModelRoute | undefined>;
  setWorkerModelDefault(
    sessionId: string,
    route: ModelRoute | undefined,
  ): Promise<void>;
  







  spawnWorkerDirect(
    agent: AgentLike,
    args: Record<string, unknown>,
    signal: AbortSignal,
  ): Promise<{ kind: "activation"; subagentId: string }>;
  
















  spawnDispatcher(opts: DispatcherSpawnOptions): Promise<DispatcherSpawnResult>;
  












  resolveModelOption(
    raw: string,
    sessionId: string,
    purpose: ModelOptionPurpose,
  ): Promise<ModelOptionResolution>;
  











  recordDispatcherClass(sessionId: string, origin: DispatcherOrigin): void;
  
  listLiveJobs(callerSessionId?: string): readonly JobSnapshotLike[];
  
  readonly markers: DurabilityPort | undefined;
  










  isDurablyMarkedDispatcher(sessionId: string): boolean;
  


















  dispatcherParentOf(sessionId: string): string | undefined;
  









  dispatcherCwdOf(sessionId: string): string | undefined;
  













  dispatcherMarkAnswer(
    sessionId: string,
  ): "dispatcher" | "not-dispatcher" | "unknown";
  







  refreshDispatcherMarks(): Promise<void>;
  









  workerSessionMark(
    workerId: string,
  ): { readonly parentSessionId: string } | undefined;
  






  refreshWorkerSessionMarks(): Promise<void>;
  
  workerIdOf(agentSessionId: string, agent?: AgentLike): string | undefined;
  
  owns(workerId: string): boolean;
  





  recentActivity(workerId: string): string | null;
  





  lastActivityAtMs(workerId: string): number | null;
  











  peerToolActivity(sessionId: string): PeerToolActivity | null;
  










  recentActivities(workerId: string, n: number): readonly WorkerActivityEntry[];
  







  onWorkerToolCall(cb: (workerId: string) => void): void;
  





















  onDispatcherUserMessage(cb: (sessionId: string) => void): void;
  







  recentResult(workerId: string): RosterRecentResultSource | null;
  
  emitStepBoundary(workerId: string): void;
  
  onWorkerTurnStarted?: (workerId: string) => void;
  dispose(): void;
}


export const SPAWN_PROVIDER = "spawn";


export const ACTIVITY_HINT_CHARS = 60;






export interface SessionEventLike {
  readonly type?: unknown;
  readonly data?: unknown;
}


export interface SessionRefLike {
  readonly id?: unknown;
}










export const USER_MESSAGE_SOURCE_KIND = "user";


function isUserSourcedMessage(message: unknown): boolean {
  if (typeof message !== "object" || message === null) return false;
  const record = message as {
    readonly role?: unknown;
    readonly source?: { readonly kind?: unknown } | null;
  };
  if (record.role !== "user") return false;
  if (typeof record.source !== "object" || record.source === null) return false;
  return record.source.kind === USER_MESSAGE_SOURCE_KIND;
}























export function dispatcherUserMessageSession(
  sessionRef: unknown,
  event: unknown,
): string | null {
  if (typeof event !== "object" || event === null) return null;
  const record = event as { readonly type?: unknown; readonly data?: unknown };
  const data = record.data;
  if (typeof data !== "object" || data === null) return null;

  let userAuthored = false;
  if (record.type === "agent/inbox/spliced") {
    const inserted = (data as { readonly inserted?: unknown }).inserted;
    userAuthored =
      Array.isArray(inserted) && inserted.some(isUserSourcedMessage);
  } else if (record.type === "user/message") {
    userAuthored = isUserSourcedMessage(data);
  }
  if (!userAuthored) return null;

  if (typeof sessionRef !== "object" || sessionRef === null) return null;
  const sessionId = (sessionRef as SessionRefLike).id;
  if (sessionId === undefined || sessionId === null) return null;
  return String(sessionId);
}







export function describeToolActivity(data: unknown): string | null {
  const call = describeToolCall(data);
  if (call === null || call.tool === null) return null;
  return clampActivity(
    call.target === null ? call.tool : `${call.tool}: ${call.target}`,
  );
}











export function describeToolCall(data: unknown): PeerToolActivity | null {
  if (typeof data !== "object" || data === null) return null;
  const record = data as Record<string, unknown>;
  if (typeof record.name !== "string" || record.name.length === 0) {
    return null;
  }
  const hint = primaryArgumentHint(record.arguments);
  return { tool: record.name, target: hint };
}






function primaryArgumentHint(rawArguments: unknown): string | null {
  if (typeof rawArguments !== "string" || rawArguments.length === 0) {
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawArguments);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return null;
  }
  for (const value of Object.values(parsed as Record<string, unknown>)) {
    if (typeof value === "string" && value.trim().length > 0) {
      return value
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, ACTIVITY_HINT_CHARS);
    }
  }
  return null;
}





export function mapStopReason(stopReason: string): TerminalWorkerStatus {
  switch (stopReason) {
    case "completed":
      return "completed";
    case "aborted":
      return "aborted";
    default:
      return "error";
  }
}






export function normalizeSettleReport(
  status: TerminalWorkerStatus,
  lastAssistantMessage: readonly ContentBlock[] | undefined,
): string {
  const text = blocksToText(lastAssistantMessage);
  if (status === "aborted") {
    
    return text.trim();
  }
  if (status === "error") {
    return normalizeWorkerErrorReport(text);
  }
  return normalizeWorkerTextReport(text);
}





export function normalizeWorkerReport(
  lastAssistantMessage: readonly ContentBlock[] | undefined,
): string {
  return normalizeSettleReport("completed", lastAssistantMessage);
}









export function listGlobalToolNames(
  ctx: AdapterContext,
  scope: unknown,
): ReadonlySet<string> {
  const tools = ctx.tools;
  if (tools === undefined) return new Set();
  try {
    const listed = readScopedToolList(tools, scope);
    return new Set((listed ?? []).map((schema) => schema.name));
  } catch {
    return new Set();
  }
}

interface WorkerEntry {
  readonly parentSessionId: string;
  readonly agentSessionId: string;
}


export const WORKER_ACTIVITY_RING_CAPACITY = 5;


export interface WorkerActivityEntry {
  readonly phrase: string;
  readonly atMs: number;
}










export interface PeerToolActivity {
  readonly tool: string;
  readonly target: string | null;
}











export class WorkerActivityRing {
  readonly #rings = new Map<string, WorkerActivityEntry[]>();

  
  record(workerId: string, phrase: string, atMs: number): void {
    const ring = this.#rings.get(workerId);
    const entries = ring ?? [];
    entries.push({ phrase, atMs });
    if (entries.length > WORKER_ACTIVITY_RING_CAPACITY) {
      entries.splice(0, entries.length - WORKER_ACTIVITY_RING_CAPACITY);
    }
    this.#rings.set(workerId, entries);
  }

  
  latest(workerId: string): WorkerActivityEntry | undefined {
    const ring = this.#rings.get(workerId);
    return ring?.[ring.length - 1];
  }

  
  recent(workerId: string, n: number): readonly WorkerActivityEntry[] {
    if (!Number.isFinite(n) || n <= 0) return [];
    const ring = this.#rings.get(workerId);
    if (ring === undefined) return [];
    return ring.slice(-n).reverse();
  }

  
  clear(workerId: string): void {
    this.#rings.delete(workerId);
  }

  
  clearAll(): void {
    this.#rings.clear();
  }
}


type SessionControllerLike = {
  resolveAgent(
    sessionId: string,
  ): Promise<{ readonly agent: AgentLike } | { readonly error: unknown }>;
};








interface PendingWakeTurn {
  readonly origin: AgentMessageWakeOrigin | undefined;
  readonly text?: string;
}
























type AgentPresetsLike = {
  







  presetForSession(session: unknown): string | null | undefined;
  
  mount(
    ctx: unknown,
    id?: string,
  ): Promise<{ readonly id?: string } | undefined>;
};












function readAgentPresets(
  ctx: AdapterContext,
): AgentPresetsLike | undefined {
  if (typeof ctx.get !== "function") return undefined;
  try {
    const service = ctx.get("agentPresets");
    if (typeof service !== "object" || service === null) return undefined;
    const candidate = service as Partial<AgentPresetsLike>;
    if (
      typeof candidate.presetForSession !== "function" ||
      typeof candidate.mount !== "function"
    ) {
      return undefined;
    }
    return service as AgentPresetsLike;
  } catch {
    
    return undefined;
  }
}












export function readLlmCatalog(
  ctx: AdapterContext,
): ModelCatalogLike | undefined {
  if (typeof ctx.get !== "function") return undefined;
  try {
    const service = ctx.get("llm");
    if (typeof service !== "object" || service === null) return undefined;
    const candidate = service as Partial<ModelCatalogLike>;
    if (
      typeof candidate.listProviders !== "function" ||
      typeof candidate.listModels !== "function"
    ) {
      return undefined;
    }
    return service as ModelCatalogLike;
  } catch {
    
    return undefined;
  }
}














type WorkspaceEntityLike = {
  
  readonly sessionIds: readonly string[];
  
  attachSession(sessionId: string): Promise<void>;
};
















type WorkspaceRegistryLike = {
  
  list(): readonly WorkspaceEntityLike[];
};
















function readWorkspaceOfSession(
  ctx: AdapterContext,
  sessionId: string,
): WorkspaceEntityLike | undefined {
  if (typeof ctx.get !== "function") return undefined;
  try {
    const service = ctx.get("workspaceRegistry");
    if (typeof service !== "object" || service === null) return undefined;
    const registry = service as Partial<WorkspaceRegistryLike>;
    if (typeof registry.list !== "function") return undefined;
    for (const workspace of registry.list()) {
      if (workspace.sessionIds.includes(sessionId)) return workspace;
    }
    return undefined;
  } catch {
    
    return undefined;
  }
}

























function readSessionController(
  ctx: AdapterContext,
): SessionControllerLike | undefined {
  if (typeof ctx.get === "function") {
    try {
      const service = ctx.get("sessionController");
      if (
        typeof service === "object" &&
        service !== null &&
        typeof (service as SessionControllerLike).resolveAgent === "function"
      ) {
        return service as SessionControllerLike;
      }
    } catch {
      
    }
  }
  try {
    return ctx.sessionController;
  } catch {
    
    
    
    return undefined;
  }
}
















interface SessionTitleLike {
  
  get?(session: unknown): unknown;
  
  rename(session: unknown, title: string): unknown;
}













function readSessionTitle(ctx: AdapterContext): SessionTitleLike | undefined {
  if (typeof ctx.get !== "function") return undefined;
  try {
    const service = ctx.get("sessionTitle");
    if (typeof service !== "object" || service === null) return undefined;
    const candidate = service as Partial<SessionTitleLike>;
    return typeof candidate.rename === "function"
      ? (service as SessionTitleLike)
      : undefined;
  } catch {
    
    
    return undefined;
  }
}
















function nameSummonedDispatcher(
  titles: SessionTitleLike | undefined,
  session: unknown,
  title: string,
): void {
  const normalizedInput = title.trim();
  if (titles === undefined || normalizedInput.length === 0) return;
  if (titles.get !== undefined) {
    try {
      
      if (titles.get(session) !== undefined) return;
    } catch {
      
    }
  }
  try {
    titles.rename(session, normalizedInput);
  } catch (error) {
    
    
    try {
      console.warn(
        "[multitask-dispatcher] summoned dispatcher could not be named:",
        error,
      );
    } catch {
      
    }
  }
}









function readDispatcherClass(
  reader: ((session: unknown) => DispatcherOrigin | null) | undefined,
  session: unknown,
): DispatcherOrigin | null {
  if (reader === undefined) return null;
  let answer: unknown;
  try {
    answer = reader(session);
  } catch {
    return null;
  }
  return answer === "user" || answer === "spawned" ? answer : null;
}







function readSessionKind(
  reader: ((session: unknown) => "dispatcher" | null) | undefined,
  session: unknown,
): "dispatcher" | null {
  if (reader === undefined) return null;
  try {
    return reader(session) === "dispatcher" ? "dispatcher" : null;
  } catch {
    return null;
  }
}







function readRouteFields(value: unknown): Partial<AgentOptionsLike> {
  if (typeof value !== "object" || value === null) return {};
  const outer = value as Record<string, unknown>;
  
  
  const candidates = [
    value,
    outer["config"],
    outer["options"],
    outer["route"],
  ];
  for (const candidate of candidates) {
    if (typeof candidate !== "object" || candidate === null) continue;
    const record = candidate as Record<string, unknown>;
    const provider = record["provider"];
    const model = record["model"];
    if (
      typeof provider === "string" &&
      provider !== "" &&
      typeof model === "string" &&
      model !== ""
    ) {
      const reasoningEffort = record["reasoningEffort"];
      const maxTokens = record["maxTokens"];
      return {
        provider,
        model,
        ...(typeof reasoningEffort === "string" ||
        typeof reasoningEffort === "number"
          ? { reasoningEffort }
          : {}),
        ...(typeof maxTokens === "number" &&
        Number.isFinite(maxTokens) &&
        maxTokens > 0
          ? { maxTokens }
          : {}),
      };
    }
  }
  return {};
}











function liveSummonerRoute(agent: AgentLike): Partial<AgentOptionsLike> {
  const fromHeader: Partial<AgentOptionsLike> = (() => {
    const requestHeader = agent.session.requestHeader;
    if (typeof requestHeader !== "function") return {};
    try {
      return readRouteFields(requestHeader.call(agent.session));
    } catch {
      return {};
    }
  })();
  const modelApi = agent.model;
  if (modelApi !== undefined && typeof modelApi.current === "function") {
    try {
      const fields = readRouteFields(modelApi.current());
      if (fields.provider !== undefined && fields.model !== undefined) {
        
        
        return { ...fromHeader, ...fields };
      }
    } catch {
      
    }
  }
  return fromHeader;
}














function usableRoute(value: ModelRoute | undefined): ModelRoute | undefined {
  if (value === undefined) return undefined;
  
  
  const record: Record<string, unknown> =
    typeof value === "object" && value !== null
      ? (value as unknown as Record<string, unknown>)
      : {};
  const provider =
    typeof record["provider"] === "string" ? record["provider"].trim() : "";
  const model =
    typeof record["model"] === "string" ? record["model"].trim() : "";
  if (provider !== "" && model !== "") {
    const rawEffort = record["reasoningEffort"];
    const reasoningEffort =
      typeof rawEffort === "string" ? rawEffort.trim() : "";
    return {
      provider,
      model,
      ...(reasoningEffort === "" ? {} : { reasoningEffort }),
    };
  }
  try {
    console.warn(
      "[multitask-dispatcher] a spawn model route with an empty provider or model was ignored; using the inherited route.",
    );
  } catch {
    
  }
  return undefined;
}

async function routeReasoningEffort(
  catalog: ModelCatalogLike | undefined,
  route: ModelRoute,
): Promise<string | undefined> {
  let reasoning: { efforts?: readonly { id: string }[]; defaultEffort?: string } | undefined;
  if (typeof catalog?.resolveModelInfo === "function") {
    try {
      const info = await catalog.resolveModelInfo(route.provider, route.model);
      reasoning = info?.reasoning;
    } catch {
      reasoning = undefined;
    }
  }
  if (route.reasoningEffort !== undefined) {
    const efforts = reasoning?.efforts;
    if (efforts === undefined || efforts.some((level) => level.id === route.reasoningEffort)) {
      return route.reasoningEffort;
    }
  }
  const fallback = reasoning?.defaultEffort;
  return typeof fallback === "string" && fallback.trim() !== ""
    ? fallback.trim()
    : undefined;
}

function withAllowedLevel(
  route: ModelRoute | undefined,
  allowed: readonly ModelRoute[],
): ModelRoute | undefined {
  if (route === undefined || route.reasoningEffort !== undefined) return route;
  const key = route.provider.toLowerCase() + "\u0000" + route.model.toLowerCase();
  const stored = allowed.find(
    (candidate) =>
      candidate.provider.toLowerCase() + "\u0000" + candidate.model.toLowerCase() === key,
  );
  if (stored?.reasoningEffort === undefined) return route;
  return {
    provider: route.provider,
    model: route.model,
    reasoningEffort: stored.reasoningEffort,
  };
}

async function terminalWorkerIdsByParent(
  store: DurabilityPort,
  parentSessionIds: readonly string[],
): Promise<Map<string, Set<string>>> {
  const terminal = new Map<string, Set<string>>();
  for (const parentSessionId of new Set(parentSessionIds)) {
    try {
      const markers = await store.readWorkerMarkers(parentSessionId);
      const ids = new Set(
        markers
          .filter((marker) => isTerminalStatus(marker.status))
          .map((marker) => marker.workerId),
      );
      if (ids.size > 0) terminal.set(parentSessionId, ids);
    } catch {
      
    }
  }
  return terminal;
}







export const DEFAULT_BOOKKEEPING_TIMEOUT_MS = 2_000;

export function createCordisDshHost(
  ctx: AdapterContext,
  options?: CordisDshHostOptions,
): CordisDshHost {
  const workerAgentDef = options?.workerAgentDef;
  const bookkeepingTimeoutMs =
    options?.bookkeepingTimeoutMs ?? DEFAULT_BOOKKEEPING_TIMEOUT_MS;
  
  const hostLanguage: PolicyLanguage = options?.language ?? "en";
  const resumeWakeCue = resumeWakeCueFor(hostLanguage);
  const settleWakeCue = wakeCueFor(hostLanguage);
  




  const modelRouteSettings = (): ModelRouteGateSettings =>
    options?.modelRouteGate?.() ?? NO_MODEL_ROUTE_GATE;
  






  const resolveSpawnRoute = (
    role: ModelRouteRole,
    explicit: ModelRoute | undefined,
    storedDefaults: readonly ModelRoute[] = [],
  ): ModelRoute | undefined => {
    const resolution = resolveModelRoute(modelRouteSettings(), role, explicit, storedDefaults);
    if (resolution.kind === "rejected") throw new Error(resolution.message);
    for (const notice of resolution.notices) console.warn(`[multitask-dispatcher] ${notice}`);
    return resolution.kind === "route" ? resolution.route : undefined;
  };
  





  const refuseDisallowedRoute = (role: ModelRouteRole, route: unknown): void => {
    const explicit = usableModelRoute(route);
    if (explicit === undefined) return;
    const resolution = resolveModelRoute(modelRouteSettings(), role, explicit);
    if (resolution.kind === "rejected") throw new Error(resolution.message);
  };
  const markers = options?.markers;
  const isSummonRouteAllowed = options?.isSummonRouteAllowed;
  const composeWakeText = options?.composeWakeText;
  const workerLocalTools = options?.workerLocalTools;
  const onDispatcherSpawned = options?.onDispatcherSpawned;
  const dispatcherGenerationOf = options?.dispatcherGenerationOf;
  const onWorkerReattachedRaw = options?.onWorkerReattached;
  const onStockWorkerAdoptedRaw = options?.onStockWorkerAdopted;
  const onUserDispatcherResumed = options?.onUserDispatcherResumed;
  const sessionKindOfSession = options?.sessionKindOf;
  const dispatcherClassOfSession = options?.dispatcherClassOf;

  




  function onWorkerReattached(workerId: string, parentSessionId: string): void {
    if (onWorkerReattachedRaw === undefined) return;
    try {
      onWorkerReattachedRaw(workerId, parentSessionId);
    } catch (error) {
      try {
        console.warn(
          `[multitask-dispatcher] worker ${workerId} could not be re-adopted by the core:`,
          error,
        );
      } catch {
        
      }
    }
  }

  



  function buildWorkerLocalTools(workerSessionId: unknown): readonly unknown[] {
    if (workerLocalTools === undefined) return [];
    return workerLocalTools(workerSessionId);
  }

  










  function refuseWorkerComposition(
    childAgent: AgentLike,
    workerId: string,
    error: unknown,
  ): never {
    try {
      childAgent.cancel?.({ kind: "disposed" });
    } catch {
      
    }
    try {
      console.warn(
        "[multitask-dispatcher] worker " +
          workerId +
          " could not be composed; refusing it rather than publish an incompletely composed worker:",
        error,
      );
    } catch {
      
    }
    throw error;
  }

  






  const parents = new Map<string, AgentLike>();
  const workers = new Map<string, WorkerEntry>();
  







  const spawnedWorkerIds = new Set<string>();
  const spawnControllers = new Map<string, AbortController>();
  






  let disposed = false;
  
  function forgetSpawn(id: string): void {
    workers.delete(id);
    spawnedWorkerIds.delete(id);
    spawnControllers.delete(id);
  }
  




  const workerActivations = new Map<string, ActivationLike>();
  






  const pendingSpawns = new Map<string, number>();
  





















  const reservedDispatcherIds = new Set<string>();
  







  const dispatcherActivations = new Set<string>();
  








  const dispatcherMarks = new Map<string, string | undefined>();
  

















  const dispatcherClasses = new Map<string, DispatcherOrigin>();
  














  const dispatcherGenerations = new Map<string, number>();
  












  const workerModelDefaults = new Map<string, ModelRoute>();
  





  const resumeRequested = new Set<string>();
  















  const resumedUserDispatchers = new Set<string>();
  















  const pendingWakeTurns = new Map<string, PendingWakeTurn>();
  






  const workerSessions = new Map<string, string>();
  






  const parkedWorkerWakes = new Map<string, string>();
  




  const workerWakeDeliveries = new Set<string>();
  const settledCallbacks: Array<(event: SettledEvent) => void> = [];
  const stepBoundaryCallbacks: Array<(workerId: string) => void | Promise<void>> = [];
  
  
  const toolCallCallbacks: Array<(workerId: string) => void> = [];
  
  
  
  
  const userMessageCallbacks: Array<(sessionId: string) => void> = [];
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  const activityRing = new WorkerActivityRing();
  
  
  
  
  
  
  
  
  
  
  
  
  const settledWorkerIds = new Set<string>();
  
  
  
  const workerRuns = new Map<string, { runId: string; agent: AgentLike }>();
  const settledWorkerRuns = new Set<string>();
  const composedWorkerAgents = new WeakSet<object>();
  function isWorkerSettled(workerId: string): boolean {
    const run = workerRuns.get(workerId);
    return run === undefined
      ? settledWorkerIds.has(workerId)
      : settledWorkerRuns.has(run.runId);
  }
  
  
  
  
  const workerResults = new Map<string, RosterRecentResultSource>();
  








  const peerToolCalls = new Map<string, PeerToolActivity>();
  let wakeMissingLogged = false;
  
  let resumeDegradedLogged = false;
  



  let resumeUndeliverableLogged = false;
  




  const resumeShortCircuitLogged = new Set<string>();
  
  let workerResumeDegradedLogged = false;

  







  function liveAgentOf(sessionId: string): AgentLike | undefined {
    try {
      return ctx.agents.get(sessionId);
    } catch {
      return undefined;
    }
  }

  








  function dispatcherMarkOrigin(mark: unknown): "subagent" | "top-level" | null {
    if (typeof mark !== "object" || mark === null) return null;
    const value = (mark as { readonly origin?: unknown }).origin;
    return value === "subagent" || value === "top-level" ? value : null;
  }

  
  function headerDispatcherShape(
    session: unknown,
  ): "subagent" | "top-level" | null {
    if (typeof session !== "object" || session === null) return null;
    const header = (session as {
      readonly header?: {
        readonly origin?: unknown;
        readonly parentSession?: unknown;
        readonly delegationDepth?: unknown;
      };
    }).header;
    if (typeof header !== "object" || header === null) return null;
    if (header.origin === "subagent") return "subagent";
    if (
      header.parentSession !== undefined &&
      header.parentSession !== null &&
      String(header.parentSession).length > 0
    ) {
      return "subagent";
    }
    if (
      header.delegationDepth === undefined ||
      header.delegationDepth === null ||
      Number(header.delegationDepth) === 0
    ) {
      return "top-level";
    }
    return null;
  }

  







  async function isLegacyParentedDispatcher(sessionId: string): Promise<boolean> {
    const live = liveAgentOf(sessionId);
    if (live !== undefined) {
      const shape = headerDispatcherShape(live.session);
      if (shape !== null) return shape === "subagent";
    }
    const store = markers;
    if (store !== undefined && store.readDispatcherMark !== undefined) {
      let mark: unknown;
      try {
        mark = await store.readDispatcherMark(sessionId);
      } catch {
        return false;
      }
      if (mark !== undefined) {
        const origin = dispatcherMarkOrigin(mark);
        if (origin !== null) return origin === "subagent";
        const record = mark as {
          readonly generation?: unknown;
          readonly parentSessionId?: unknown;
        };
        return (
          record.generation === undefined &&
          typeof record.parentSessionId === "string" &&
          record.parentSessionId.length > 0
        );
      }
    }
    const mirroredParent = dispatcherMarks.get(sessionId);
    if (mirroredParent !== undefined && !dispatcherGenerations.has(sessionId)) {
      return true;
    }
    return false;
  }

  




  function parkWakeTurn(
    sessionId: string,
    origin: AgentMessageWakeOrigin | undefined,
    text?: string,
  ): void {
    if (pendingWakeTurns.has(sessionId)) return;
    pendingWakeTurns.set(
      sessionId,
      text === undefined ? { origin } : { origin, text },
    );
  }

  
  function warnWakeFailure(sessionId: string, error: unknown): void {
    try {
      console.warn(
        `[multitask-dispatcher] wake turn for ${sessionId} could not be opened:`,
        error,
      );
    } catch {
      
    }
  }

  



















  function openWakeTurn(
    sessionId: string,
    origin?: AgentMessageWakeOrigin,
    liveAgent?: AgentLike,
    parkedText?: string,
  ): void {
    const agent = liveAgent ?? liveAgentOf(sessionId);
    if (agent === undefined) {
      
      
      
      
      
      
      if (dispatcherMarks.has(sessionId)) {
        parkWakeTurn(sessionId, origin, parkedText);
        resumeDormantDispatcher(sessionId);
        return;
      }
      if (!wakeMissingLogged) {
        wakeMissingLogged = true;
        
      }
      return;
    }
    let text: string | null = parkedText ?? null;
    if (text === null && composeWakeText !== undefined) {
      try {
        text = composeWakeText(sessionId);
      } catch {
        text = null;
      }
    }
    const failed = (error: unknown): void => {
      
      
      
      parkWakeTurn(sessionId, origin, text ?? undefined);
      warnWakeFailure(sessionId, error);
    };
    try {
      const result = agent.followup(
        wakeUserMessage(text ?? settleWakeCue, origin),
      );
      
      
      
      
      
      
      pendingWakeTurns.delete(sessionId);
      
      
      
      void Promise.resolve(result).catch(failed);
    } catch (error) {
      failed(error);
    }
  }

  




















































  function resumeDormantDispatcher(sessionId: string): void {
    if (resumeRequested.has(sessionId)) {
      
      
      
      if (!resumeShortCircuitLogged.has(sessionId)) {
        resumeShortCircuitLogged.add(sessionId);
        try {
          console.warn(
            `[multitask-dispatcher] dispatcher ${sessionId} already has a resume in flight; ` +
              `the wake stays queued until it activates.`,
          );
        } catch {
          
        }
      }
      return;
    }
    resumeRequested.add(sessionId);
    
    
    
    
    
    const parked = pendingWakeTurns.get(sessionId);
    let wakeBody = parked?.text ?? null;
    if (wakeBody === null && composeWakeText !== undefined) {
      try {
        wakeBody = composeWakeText(sessionId);
      } catch {
        wakeBody = null;
      }
    }
    if (wakeBody !== null) pendingWakeTurns.delete(sessionId);
    const reParkBody = (): void => {
      if (wakeBody !== null) parkWakeTurn(sessionId, parked?.origin, wakeBody);
    };
    const resumeBody =
      wakeBody === null ? resumeWakeCue : `${resumeWakeCue}\n\n${wakeBody}`;
    void Promise.resolve()
      .then(async () => {
        let facadeRefused = false;
        const facade = readSessionController(ctx);
        if (facade !== undefined) {
          let found:
            | { readonly agent: AgentLike }
            | { readonly error: unknown }
            | undefined;
          try {
            found = await facade.resolveAgent(sessionId);
          } catch {
            
            
            
            facadeRefused = true;
          }
          if (found !== undefined) {
            if ("error" in found) {
              
              
              
              
              
              
              facadeRefused = true;
            } else {
              
              
              
              
              
              
              try {
                const result = found.agent.followup(
                  wakeUserMessage(resumeBody, parked?.origin),
                );
                
                
                
                await Promise.resolve(result).catch((error: unknown) => {
                  reParkBody();
                  try {
                    console.warn(
                      `[multitask-dispatcher] dispatcher ${sessionId} was resumed but its followup failed; ` +
                        `the wake stays parked until the next activation:`,
                      error,
                    );
                  } catch {
                    
                  }
                });
              } catch (error) {
                try {
                  console.warn(
                    `[multitask-dispatcher] dispatcher ${sessionId} was resumed but its followup failed; ` +
                      `the wake stays parked until the next activation:`,
                    error,
                  );
                } catch {
                  
                }
              }
              return;
            }
          }
        }
        const parentSessionId = dispatcherMarks.get(sessionId);
        const sender =
          parentSessionId === undefined || parentSessionId === ""
            ? undefined
            : parents.get(parentSessionId);
        
        
        
        
        
        
        const legacyParented = await isLegacyParentedDispatcher(sessionId);
        if (!legacyParented) {
          
          
          
          if (!resumeUndeliverableLogged) {
            resumeUndeliverableLogged = true;
            try {
              console.warn(
                `[multitask-dispatcher] dispatcher ${sessionId} is undeliverable: ` +
                  `it is not a legacy subagent child and no session facade resumed it; ` +
                  `the wake stays parked until the session activates.`,
              );
            } catch {
              
            }
          }
          return;
        }
        if (sender !== undefined) {
          
          
          
          await ctx.subagents.sendMessage(
            sender,
            sessionId,
            textBlocks(resumeBody),
            { signal: new AbortController().signal },
          );
          return;
        }
        if (facadeRefused) {
          
          
          
          
          
          
          if (!resumeUndeliverableLogged) {
            resumeUndeliverableLogged = true;
            try {
              console.warn(
                `[multitask-dispatcher] dispatcher ${sessionId} is undeliverable: ` +
                  `the session facade refused the resume and no recorded spawner is bound; ` +
                  `the wake stays parked until the session activates.`,
              );
            } catch {
              
            }
          }
          return;
        }
        
        resumeRequested.delete(sessionId);
        if (!resumeDegradedLogged) {
          resumeDegradedLogged = true;
          try {
            console.warn(
              `[multitask-dispatcher] dispatcher ${sessionId} cannot be cold-resumed: ` +
                `no ctx.sessionController and no live spawner bound; the peer ` +
                `message waits in its inbox until it activates.`,
            );
          } catch {
            
          }
        }
      })
      .catch((error) => {
        
        
        reParkBody();
        resumeRequested.delete(sessionId);
        try {
          console.warn(
            `[multitask-dispatcher] dispatcher ${sessionId} could not be resumed on send:`,
            error,
          );
        } catch {
          
        }
      });
  }

  function ownsSession(agentSessionId: string): string | undefined {
    return workers.has(agentSessionId) ? agentSessionId : undefined;
  }

  


























  function requestDormantWorkerWake(workerId: string, message: string): void {
    parkedWorkerWakes.set(workerId, message);
    if (resumeRequested.has(workerId)) return;
    const parentSessionId = workerSessions.get(workerId);
    const sender =
      parentSessionId === undefined ? undefined : parents.get(parentSessionId);
    if (sender === undefined) {
      
      
      
      if (!workerResumeDegradedLogged) {
        workerResumeDegradedLogged = true;
        try {
          console.warn(
            `[multitask-dispatcher] worker ${workerId} cannot be cold-resumed: ` +
              `no live spawner bound; the parked wake waits until it activates.`,
          );
        } catch {
          
        }
      }
      return;
    }
    resumeRequested.add(workerId);
    const controller = new AbortController();
    void Promise.resolve()
      .then(() =>
        ctx.subagents.sendMessage(
          sender,
          workerId,
          textBlocks(resumeWakeCue),
          { signal: controller.signal },
        ),
      )
      .catch((error) => {
        
        
        resumeRequested.delete(workerId);
        try {
          console.warn(
            `[multitask-dispatcher] worker ${workerId} could not be resumed on send:`,
            error,
          );
        } catch {
          
        }
      });
  }

  













  function deliverParkedWorkerWake(workerId: string): void {
    resumeRequested.delete(workerId);
    
    
    if (settledWorkerIds.has(workerId)) {
      parkedWorkerWakes.delete(workerId);
      return;
    }
    const text = parkedWorkerWakes.get(workerId);
    if (text === undefined) return;
    const entry = workers.get(workerId);
    const parentSessionId =
      entry?.parentSessionId ?? workerSessions.get(workerId);
    const sender =
      parentSessionId !== undefined ? parents.get(parentSessionId) : undefined;
    if (sender === undefined) {
      
      
      
      try {
        console.warn(
          `[multitask-dispatcher] worker ${workerId} was resumed but its spawner is not bound; the parked correction stays queued`,
        );
      } catch {
        
      }
      return;
    }
    
    
    if (workerWakeDeliveries.has(workerId)) return;
    workerWakeDeliveries.add(workerId);
    const controller = new AbortController();
    void Promise.resolve()
      .then(() =>
        ctx.subagents.sendMessage(sender, workerId, textBlocks(text), {
          signal: controller.signal,
        }),
      )
      .then(() => {
        
        
        if (parkedWorkerWakes.get(workerId) === text) {
          parkedWorkerWakes.delete(workerId);
        }
      })
      .catch((error) => {
        
        if (settledWorkerIds.has(workerId)) {
          parkedWorkerWakes.delete(workerId);
          return;
        }
        
        if (!parkedWorkerWakes.has(workerId)) {
          parkedWorkerWakes.set(workerId, text);
        }
        try {
          console.warn(
            `[multitask-dispatcher] correction for resumed worker ${workerId} could not be delivered; it stays queued:`,
            error,
          );
        } catch {
          
        }
      })
      .finally(() => {
        workerWakeDeliveries.delete(workerId);
        
        
        
        
        const parked = parkedWorkerWakes.get(workerId);
        if (
          parked !== undefined &&
          parked !== text &&
          !settledWorkerIds.has(workerId)
        ) {
          deliverParkedWorkerWake(workerId);
        }
      });
  }

  const offSubagentStart = ctx.on("subagent/start", (info: never) => {
    const start = info as { id?: unknown; runId?: unknown; local?: unknown };
    if (start.local !== true || typeof start.id !== "string" ||
        typeof start.runId !== "string" || start.runId.length === 0) return;
    const workerId = start.id;
    const child = liveAgentOf(workerId);
    if (child === undefined || !composedWorkerAgents.has(child)) return;
    const parentSessionId = String(child.session?.header?.parentSession ?? "");
    if (!parents.has(parentSessionId)) return;
    if (child.session?.header?.origin !== "subagent") return;
    if (dispatcherMarks.has(workerId) || reservedDispatcherIds.has(workerId)) return;
    const previous = workerRuns.get(workerId);
    if (previous?.runId === start.runId || settledWorkerRuns.has(start.runId)) return;
    
    
    if (previous !== undefined &&
        (previous.agent === child || !settledWorkerRuns.has(previous.runId))) return;
    workerRuns.set(workerId, { runId: start.runId, agent: child });
    if (previous !== undefined) {
      activityRing.clear(workerId);
      workerResults.delete(workerId);
    }
    registerStockWorker(child.session, workerId, parentSessionId, start.runId);
  });

  const offSubagentEnd = ctx.on("subagent/end", (info: never) => {
    const end = info as {
      id: unknown;
      runId?: unknown;
      stopReason: string;
      lastAssistantMessage?: ContentBlock[];
    };
    const workerId = String(end.id);
    const run = workerRuns.get(workerId);
    
    
    if (run !== undefined && end.runId !== run.runId) return;
    
    if (isWorkerSettled(workerId)) return;
    
    
    
    
    
    
    if (
      !workers.has(workerId) &&
      !workerSessions.has(workerId) &&
      !spawnedWorkerIds.has(workerId)
    ) {
      return;
    }
    
    
    
    
    
    
    settledWorkerIds.add(workerId);
    if (run !== undefined) settledWorkerRuns.add(run.runId);
    const status = mapStopReason(end.stopReason);
    const event: SettledEvent = {
      workerId,
      ...(run !== undefined ? { runId: run.runId } : {}),
      status,
      report: normalizeSettleReport(status, end.lastAssistantMessage),
      transcriptRef: workerId,
    };
    
    
    
    
    const excerpt = clampRecentResultExcerpt(event.report);
    if (excerpt !== null) {
      workerResults.set(workerId, { text: excerpt, settledAtMs: Date.now() });
    } else {
      workerResults.delete(workerId);
    }
    for (const cb of [...settledCallbacks]) {
      cb(event);
    }
    
    
    
    
    
    
    
    
    const finished = workerActivations.get(workerId);
    workerActivations.delete(workerId);
    spawnControllers.delete(workerId);
    workers.delete(workerId);
    
    
    spawnedWorkerIds.delete(workerId);
    if (finished !== undefined) {
      
      
      void Promise.resolve(finished.dispose()).catch((error) => {
        try {
          console.warn(
            `[multitask-dispatcher] settled worker ${workerId} could not be released:`,
            error,
          );
        } catch {
          
        }
      });
    }
  });

  const offSessionEvent = ctx.on("session/event", (...args: never[]) => {
    const [sessionRef, rawEvent] = args as unknown as [unknown, unknown];
    const event = rawEvent as SessionEventLike | null;
    if (typeof event !== "object" || event === null) return;
    
    
    
    
    if (userMessageCallbacks.length > 0) {
      const userId = dispatcherUserMessageSession(sessionRef, event);
      if (userId !== null) {
        for (const cb of [...userMessageCallbacks]) {
          cb(userId);
        }
      }
    }
    if (event.type !== "tool/call" && event.type !== "turn/end") return;
    const session = sessionRef as SessionRefLike | null;
    if (typeof session !== "object" || session === null) return;
    const workerId = String(session.id);
    
    
    
    
    
    if (parents.has(workerId)) {
      if (event.type === "turn/end") {
        peerToolCalls.delete(workerId);
        return;
      }
      const call = describeToolCall(event.data);
      if (call === null) {
        peerToolCalls.delete(workerId);
      } else {
        peerToolCalls.set(workerId, call);
      }
      return;
    }
    if (event.type !== "tool/call") return;
    if (!workers.has(workerId)) return;
    
    
    const currentRun = workerRuns.get(workerId);
    if (currentRun !== undefined && currentRun.agent.session !== sessionRef) return;
    
    
    
    for (const cb of [...toolCallCallbacks]) {
      cb(workerId);
    }
    const phrase = describeToolActivity(event.data);
    if (phrase !== null) {
      activityRing.record(workerId, phrase, Date.now());
    }
  });

  




























  function activateSummonedDispatcher(
    childAgent: AgentLike,
    sessionId: string,
    generation: number = dispatcherGenerations.get(sessionId) ?? 2,
    flushWake = true,
    title?: string,
  ): void {
    
    
    
    
    
    
    dispatcherClasses.set(sessionId, "spawned");
    if (onDispatcherSpawned === undefined) {
      if (flushWake) flushPendingWakeTurn(sessionId, childAgent);
      return;
    }
    if (dispatcherActivations.has(sessionId)) {
      
      
      
      
      
      if (flushWake) flushPendingWakeTurn(sessionId, childAgent);
      return;
    }
    dispatcherActivations.add(sessionId);
    try {
      onDispatcherSpawned(childAgent, sessionId, generation, title);
    } catch (error) {
      try {
        console.warn(
          `[multitask-dispatcher] spawned dispatcher ${sessionId} could not be activated:`,
          error,
        );
      } catch {
        
      }
    }
    
    
    
    
    
    if (flushWake) flushPendingWakeTurn(sessionId, childAgent);
  }

  









  function flushPendingWakeTurn(
    sessionId: string,
    childAgent: AgentLike,
  ): void {
    resumeRequested.delete(sessionId);
    
    
    
    try {
      if (!pendingWakeTurns.has(sessionId)) return;
      const parked = pendingWakeTurns.get(sessionId);
      pendingWakeTurns.delete(sessionId);
      
      
      
      openWakeTurn(sessionId, parked?.origin, childAgent, parked?.text);
    } catch (error) {
      try {
        console.warn(
          `[multitask-dispatcher] parked wake for ${sessionId} could not be discharged:`,
          error,
        );
      } catch {
        
      }
    }
  }

  












  





  async function readSummonOverrides(
    sessionId: string,
  ): Promise<SummonModelDefaults> {
    const read = markers?.readSessionModelDefaults;
    if (typeof read !== "function") return Object.freeze({});
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const stalled = new Promise<undefined>((resolve) => {
        timer = setTimeout(() => resolve(undefined), bookkeepingTimeoutMs);
      });
      const stored = await Promise.race([
        Promise.resolve(read.call(markers, sessionId)),
        stalled,
      ]);
      return normalizeSummonModelDefaults(stored);
    } catch {
      return Object.freeze({});
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  }

  





  function allowedSummonRoute(route: ModelRoute | undefined): ModelRoute | undefined {
    const usable = usableRoute(route);
    if (usable === undefined) return undefined;
    if (typeof isSummonRouteAllowed !== "function") return usable;
    try {
      return isSummonRouteAllowed(usable) === true ? usable : undefined;
    } catch {
      return undefined;
    }
  }

  







  function boundedBookkeeping(
    work: Promise<unknown> | void,
    description: string,
  ): Promise<void> {
    return new Promise((resolve) => {
      let settled = false;
      const finish = (): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(() => {
        if (settled) return;
        try {
          console.warn(
            `[multitask-dispatcher] ${description} did not settle within ${bookkeepingTimeoutMs}ms; continuing so the first turn is not blocked`,
          );
        } catch {
          
        }
        finish();
      }, bookkeepingTimeoutMs);
      
      (timer as { unref?: () => void }).unref?.();
      void Promise.resolve(work).then(
        () => finish(),
        (error: unknown) => {
          try {
            console.warn(
              `[multitask-dispatcher] ${description} failed; continuing so the first turn is not blocked:`,
              error,
            );
          } catch {
            
          }
          finish();
        },
      );
    });
  }

  async function writeDispatcherMark(
    sessionId: string,
    parentSessionId?: string,
    generation?: number,
    workerModel?: ModelRoute,
  ): Promise<void> {
    
    
    
    
    dispatcherMarks.set(sessionId, parentSessionId);
    
    
    if (generation !== undefined) {
      dispatcherGenerations.set(sessionId, generation);
    }
    
    
    
    
    
    
    const defaultWorkerModel = usableRoute(workerModel);
    if (defaultWorkerModel !== undefined) {
      workerModelDefaults.set(sessionId, defaultWorkerModel);
    } else {
      
      
      
      workerModelDefaults.delete(sessionId);
    }
    const store = markers;
    if (store === undefined || store.writeDispatcherMark === undefined) return;
    try {
      
      
      
      
      
      
      await store.writeDispatcherMark({
        sessionId,
        ...(parentSessionId !== undefined ? { parentSessionId } : {}),
        ...(generation !== undefined ? { generation } : {}),
        ...(defaultWorkerModel !== undefined
          ? { workerModel: defaultWorkerModel }
          : {}),
        origin: "top-level",
      } as DurableDispatcherMark);
    } catch (error) {
      try {
        console.warn(
          `[multitask-dispatcher] dispatcher mark for ${sessionId} could not be written:`,
          error,
        );
      } catch {
        
      }
    }
  }

  












  async function revalidateRestoredWorkerModel(
    mark: DurableDispatcherMark,
    route: ModelRoute,
  ): Promise<void> {
    const answer = await checkModelRouteInCatalog(readLlmCatalog(ctx), route);
    if (answer !== "absent") {
      workerModelDefaults.set(mark.sessionId, route);
      return;
    }
    workerModelDefaults.delete(mark.sessionId);
    try {
      console.warn(
        "[multitask-dispatcher] " +
          formatModelOptionWarning({
            raw: `${route.provider}/${route.model}`,
            purpose: "worker-default",
            sessionId: mark.sessionId,
            reason: "unknown-model",
            fallbackDescription: "the leader's own route",
          }),
      );
    } catch {
      
    }
    const store = markers;
    if (store === undefined || store.writeDispatcherMark === undefined) return;
    const { workerModel: _dropped, ...row } = mark;
    try {
      
      
      
      await store.writeDispatcherMark(row);
    } catch (error) {
      try {
        console.warn(
          `[multitask-dispatcher] stale worker_model for ${mark.sessionId} could not be removed from its dispatcher mark:`,
          error,
        );
      } catch {
        
      }
    }
  }

  




























  function resumeMarkedDispatcher(
    childAgent: AgentLike,
    sessionId: string,
  ): void {
    const store = markers;
    if (store === undefined || store.readDispatcherMark === undefined) return;
    if (dispatcherActivations.has(sessionId)) return;
    void Promise.resolve()
      .then(() => store.readDispatcherMark?.(sessionId))
      .then((mark) => {
        if (mark === undefined) return;
        
        
        
        
        
        const current = liveAgentOf(sessionId);
        if (current !== childAgent) {
          try {
            console.warn(
              `[multitask-dispatcher] dispatcher ${sessionId} was disposed before its mark resolved; activation skipped`,
            );
          } catch {
            
          }
          return;
        }
        
        
        
        
        const generation = mark.generation ?? 2;
        dispatcherGenerations.set(sessionId, generation);
        activateSummonedDispatcher(childAgent, sessionId, generation);
      })
      .catch((error) => {
        
        
        try {
          console.warn(
            `[multitask-dispatcher] dispatcher mark for ${sessionId} could not be read:`,
            error,
          );
        } catch {
          
        }
      });
  }

  



















  function reattachMarkedWorker(childAgent: AgentLike, workerId: string): boolean {
    
    
    
    
    if (settledWorkerIds.has(workerId)) return false;
    
    
    
    
    
    if (workers.has(workerId)) {
      deliverParkedWorkerWake(workerId);
      return false;
    }
    const adopt = (parentSessionId: string): boolean => {
      
      
      if (settledWorkerIds.has(workerId)) return false;
      if (workers.has(workerId)) {
        
        
        
        deliverParkedWorkerWake(workerId);
        return false;
      }
      
      
      if (
        workerAgentDef !== undefined &&
        typeof childAgent.ctx === "object" &&
        childAgent.ctx !== null
      ) {
        try {
          applyWorkerComposition(
            childAgent.ctx as Parameters<typeof applyWorkerComposition>[0],
            workerAgentDef,
            childAgent,
            buildWorkerLocalTools(workerId),
          );
        } catch (error) {
          
          
          
          
          resumeRequested.delete(workerId);
          refuseWorkerComposition(childAgent, workerId, error);
        }
      }
      workers.set(workerId, { parentSessionId, agentSessionId: workerId });
      
      
      onWorkerReattached?.(workerId, parentSessionId);
      deliverParkedWorkerWake(workerId);
      return true;
    };
    const mirrored = workerSessions.get(workerId);
    if (mirrored !== undefined) {
      return adopt(mirrored);
    }
    const store = markers;
    if (store === undefined || store.readWorkerSession === undefined) {
      return false;
    }
    void Promise.resolve()
      .then(() => store.readWorkerSession?.(workerId))
      .then(async (row) => {
        if (row === undefined) return;
        if (settledWorkerIds.has(workerId)) return;
        
        
        
        
        try {
          const parentMarkers = await store.readWorkerMarkers(
            row.parentSessionId,
          );
          if (
            parentMarkers.some(
              (marker) =>
                marker.workerId === workerId &&
                isTerminalStatus(marker.status),
            )
          ) {
            return;
          }
        } catch {
          
        }
        
        
        
        if (liveAgentOf(workerId) !== childAgent) {
          try {
            console.warn(
              `[multitask-dispatcher] worker ${workerId} was disposed before its session row resolved; adoption skipped`,
            );
          } catch {
            
          }
          return;
        }
        workerSessions.set(row.sessionId, row.parentSessionId);
        try {
          adopt(row.parentSessionId);
        } catch {
          
          
          
          
          
          return;
        }
      })
      .catch((error) => {
        
        try {
          console.warn(
            `[multitask-dispatcher] worker session row for ${workerId} could not be read:`,
            error,
          );
        } catch {
          
        }
      });
    return false;
  }

  































  function dispatcherClassForSummon(sessionId: string): DispatcherOrigin {
    const recorded = dispatcherClasses.get(sessionId);
    if (recorded !== undefined) return recorded;
    const generation = dispatcherGenerations.get(sessionId);
    if (generation !== undefined) return generation >= 2 ? "spawned" : "user";
    if (dispatcherMarks.has(sessionId)) return "spawned";
    const store = markers;
    if (store === undefined || store.peekDispatcherMark === undefined) {
      
      
      
      
      
      return "user";
    }
    let kind: DurableDispatcherMarkAnswer["kind"] = "unknown";
    try {
      kind = store.peekDispatcherMark(sessionId).kind;
    } catch {
      
      
    }
    if (kind === "not-dispatcher") return "user";
    
    
    return "spawned";
  }

  










  function recordDispatcherClassValue(
    sessionId: string,
    origin: DispatcherOrigin,
  ): void {
    if (dispatcherClasses.get(sessionId) === "spawned") return;
    dispatcherClasses.set(sessionId, origin);
  }

  



























  function resumeUserStartedDispatcher(
    session: unknown,
    agent: AgentLike,
    sessionId: string,
  ): void {
    
    
    
    
    
    if (onUserDispatcherResumed === undefined) {
      flushPendingWakeTurn(sessionId, agent);
      return;
    }
    
    
    
    if (readSessionKind(sessionKindOfSession, session) !== "dispatcher") {
      flushPendingWakeTurn(sessionId, agent);
      return;
    }
    
    
    
    
    
    
    
    const origin: DispatcherOrigin =
      readDispatcherClass(dispatcherClassOfSession, session) ??
      dispatcherClassForSummon(sessionId);
    
    
    
    
    
    recordDispatcherClassValue(sessionId, origin);
    if (!resumedUserDispatchers.has(sessionId)) {
      resumedUserDispatchers.add(sessionId);
      try {
        onUserDispatcherResumed(agent, sessionId, origin);
      } catch (error) {
        
        
        
        try {
          console.warn(
            `[multitask-dispatcher] resumed dispatcher ${sessionId} could not be re-activated:`,
            error,
          );
        } catch {
          
        }
      }
    }
    
    
    
    
    
    
    
    
    flushPendingWakeTurn(sessionId, agent);
  }

  


























  function isStockWorkerChild(
    childSessionId: string,
    parentSessionId: string,
    header:
      | { origin?: unknown; delegationDepth?: unknown }
      | undefined,
    compositionOnly = false,
  ): boolean {
    if (childSessionId === "" || parentSessionId === "") return false;
    if (!parents.has(parentSessionId)) return false;
    if (header?.origin !== "subagent") return false;
    
    
    const depth = Number(header.delegationDepth ?? 0);
    if (!Number.isFinite(depth) || depth < 1) return false;
    if (reservedDispatcherIds.has(childSessionId)) return false;
    if (dispatcherMarks.has(childSessionId)) return false;
    if (workers.has(childSessionId)) return false;
    if (workerSessions.has(childSessionId)) return false;
    if (spawnedWorkerIds.has(childSessionId)) return false;
    if (!compositionOnly && settledWorkerIds.has(childSessionId)) return false;
    return true;
  }

  
















  function registerStockWorker(
    childSession: unknown,
    childSessionId: string,
    parentSessionId: string,
    runId?: string,
  ): void {
    workers.set(childSessionId, {
      parentSessionId,
      agentSessionId: childSessionId,
    });
    spawnedWorkerIds.add(childSessionId);
    if (onStockWorkerAdoptedRaw === undefined) return;
    try {
      onStockWorkerAdoptedRaw(childSessionId, parentSessionId, childSession, runId);
    } catch (error) {
      try {
        console.warn(
          `[multitask-dispatcher] stock worker ${childSessionId} could not be adopted by the core:`,
          error,
        );
      } catch {
        
      }
    }
  }

  






















  const offAgentCreated = ctx.on("agent/created", (payload: never) => {
    const record = payload as {
      agent?: {
        session?: {
          header?: {
            parentSession?: unknown;
            delegationDepth?: unknown;
            origin?: unknown;
          };
          id?: unknown;
        };
        ctx?: unknown;
      };
    };
    const child = record.agent;
    if (child === undefined) return;
    const parentSessionId = String(child.session?.header?.parentSession ?? "");
    const childSessionId = String(child.session?.id ?? "");
    if (childSessionId !== "") {
      
      
      
      
      
      resumeRequested.delete(childSessionId);
    }
    if (parentSessionId === "") {
      
      
      
      
      
      if (childSessionId !== "") {
        const depth = child.session?.header?.delegationDepth;
        
        
        
        if (depth === undefined || depth === null || Number(depth) === 0) {
          resumeUserStartedDispatcher(
            child.session,
            child as AgentLike,
            childSessionId,
          );
        }
      }
      return;
    }
    
    
    if (childSessionId !== "") {
      resumeMarkedDispatcher(child as AgentLike, childSessionId);
    }
    if (
      childSessionId !== "" &&
      (reservedDispatcherIds.has(childSessionId) ||
        
        
        
        
        dispatcherMarks.has(childSessionId))
    ) {
      
      
      activateSummonedDispatcher(child as AgentLike, childSessionId);
      return;
    }
    
    
    
    
    
    
    
    
    
    if (childSessionId !== "") {
      const adopted = reattachMarkedWorker(child as AgentLike, childSessionId);
      
      
      
      
      if (adopted) return;
    }
    
    
    
    
    
    const stockWorker =
      childSessionId !== "" &&
      isStockWorkerChild(childSessionId, parentSessionId, child.session?.header);
    const continuationCandidate = settledWorkerIds.has(childSessionId) &&
      isStockWorkerChild(childSessionId, parentSessionId, child.session?.header, true);
    if (workerAgentDef === undefined) return;
    
    
    if (!stockWorker && !continuationCandidate && (pendingSpawns.get(parentSessionId) ?? 0) === 0) return;
    if (typeof child.ctx !== "object" || child.ctx === null) return;
    
    
    
    
    
    
    try {
      applyWorkerComposition(
        child.ctx as Parameters<typeof applyWorkerComposition>[0],
        workerAgentDef,
        child,
        
        
        buildWorkerLocalTools(child.session?.id),
      );
    } catch (error) {
      refuseWorkerComposition(child as AgentLike, childSessionId, error);
    }
    composedWorkerAgents.add(child);
    
    
    
    
    if (stockWorker) {
      registerStockWorker(child.session, childSessionId, parentSessionId);
    }
  });

  














  const offAgentDisposed = ctx.on("agent/disposed", (payload: never) => {
    const record = payload as {
      agent?: { session?: { id?: unknown } };
    } | null;
    const disposedAgent = record?.agent;
    const sessionId = disposedAgent?.session?.id;
    if (sessionId === undefined || sessionId === null) return;
    const id = String(sessionId);
    
    
    
    
    
    const current = liveAgentOf(id);
    if (
      current !== undefined &&
      disposedAgent !== undefined &&
      current !== disposedAgent
    ) {
      return;
    }
    
    
    
    
    dispatcherActivations.delete(id);
    resumedUserDispatchers.delete(id);
    
    
    
    
    workerModelDefaults.delete(id);
    
    
    
    
    resumeRequested.delete(id);
    
    
    
    
    const activation = workerActivations.get(id);
    workerActivations.delete(id);
    spawnControllers.delete(id);
    workers.delete(id);
    if (activation !== undefined) {
      void Promise.resolve(activation.dispose()).catch((error) => {
        try {
          console.warn(
            `[multitask-dispatcher] disposed worker ${id} could not be released:`,
            error,
          );
        } catch {
          
        }
      });
    }
  });

  const host: CordisDshHost = {
    bindParent(agent: AgentLike, sessionId: string): void {
      parents.set(sessionId, agent);
      
      
      
      
      
      for (const workerId of [...parkedWorkerWakes.keys()]) {
        const entry = workers.get(workerId);
        const parentSessionId =
          entry?.parentSessionId ?? workerSessions.get(workerId);
        if (parentSessionId === sessionId) {
          deliverParkedWorkerWake(workerId);
        }
      }
    },

    unbindParent(sessionId?: string): void {
      if (sessionId === undefined) {
        parents.clear();
        
        
        peerToolCalls.clear();
        return;
      }
      parents.delete(sessionId);
      peerToolCalls.delete(sessionId);
    },

    hasParent(): boolean {
      return parents.size > 0;
    },

    parentAgentOf(sessionId: string): AgentLike | undefined {
      return parents.get(sessionId);
    },

    currentRouteFor(sessionId: string): ModelRoute | undefined {
      const parent = parents.get(sessionId);
      if (parent === undefined) return undefined;
      const route = liveSummonerRoute(parent);
      if (route.provider === undefined || route.model === undefined) {
        return undefined;
      }
      return { provider: route.provider, model: route.model };
    },

    sessionRouteFor(sessionId: string): ModelRoute | undefined {
      const agent = liveAgentOf(sessionId);
      if (agent === undefined) return undefined;
      const route = liveSummonerRoute(agent);
      if (route.provider === undefined || route.model === undefined) {
        return undefined;
      }
      return { provider: route.provider, model: route.model };
    },

    async summonRouteDefaults(sessionId: string): Promise<SummonModelDefaults> {
      const own = ((): ModelRoute | undefined => {
        const agent = liveAgentOf(sessionId);
        if (agent === undefined) return undefined;
        const route = liveSummonerRoute(agent);
        if (route.provider === undefined || route.model === undefined) {
          return undefined;
        }
        return { provider: route.provider, model: route.model };
      })();
      
      
      
      let worker = usableRoute(workerModelDefaults.get(sessionId));
      if (worker === undefined && markers?.readDispatcherMark !== undefined) {
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
          const mark = await Promise.race([
            Promise.resolve(markers.readDispatcherMark(sessionId)),
            new Promise<undefined>((resolve) => {
              timer = setTimeout(() => resolve(undefined), bookkeepingTimeoutMs);
            }),
          ]);
          worker = usableRoute(mark?.workerModel);
        } catch {
          worker = undefined;
        } finally {
          if (timer !== undefined) clearTimeout(timer);
        }
      }
      const out: { dispatcher?: ModelRoute; worker?: ModelRoute } = {};
      if (own !== undefined) out.dispatcher = own;
      const effectiveWorker = worker ?? own;
      if (effectiveWorker !== undefined) out.worker = effectiveWorker;
      return Object.freeze(out);
    },

    async workerModelDefaultFor(agent: AgentLike): Promise<ModelRoute | undefined> {
      const sessionId = String(agent.session.id);
      const assertLive = (): void => {
        if (parents.get(sessionId) !== agent || liveAgentOf(sessionId) !== agent) {
          throw new Error("worker model default requires the exact live dispatcher agent");
        }
      };
      assertLive();
      const mirrored = workerModelDefaults.get(sessionId);
      if (mirrored !== undefined) return { ...mirrored };
      
      
      const mark = await markers?.readDispatcherMark?.(sessionId);
      assertLive();
      
      const current = workerModelDefaults.get(sessionId);
      if (current !== undefined) return { ...current };
      const route = usableRoute(mark?.workerModel);
      if (route !== undefined) workerModelDefaults.set(sessionId, route);
      return route === undefined ? undefined : { ...route };
    },

    async setWorkerModelDefault(
      sessionId: string,
      route: ModelRoute | undefined,
    ): Promise<void> {
      if (markers?.readDispatcherMark === undefined) return;
      let existing;
      try {
        existing = await markers.readDispatcherMark(sessionId);
      } catch {
        return;
      }
      if (existing === undefined) return;
      const normalized = usableRoute(route);
      if (normalized !== undefined) {
        workerModelDefaults.set(sessionId, normalized);
      } else {
        workerModelDefaults.delete(sessionId);
      }
      const store = markers;
      if (store?.writeDispatcherMark === undefined) return;
      try {
        const { workerModel: _previous, ...rest } = existing;
        await store.writeDispatcherMark({
          ...rest,
          sessionId,
          ...(normalized !== undefined ? { workerModel: normalized } : {}),
        });
      } catch (error) {
        try {
          console.warn(
            `[multitask-dispatcher] the worker default for ${sessionId} could not be stored:`,
            error,
          );
        } catch {
        }
      }
    },

    













    async spawnWorkerDirect(
      agent: AgentLike,
      args: Record<string, unknown>,
      signal: AbortSignal,
    ): Promise<{ kind: "activation"; subagentId: string }> {
      const sessionId = String(agent.session.id);
      if (parents.get(sessionId) !== agent || liveAgentOf(sessionId) !== agent) {
        throw new Error("direct worker spawn requires the exact live dispatcher agent");
      }
      const prompt = typeof args["prompt"] === "string" ? args["prompt"] : "";
      if (prompt.trim() === "") {
        throw new Error(
          "direct worker spawn: the subagent request carries no prompt, so nothing was spawned",
        );
      }
      const explicit = usableModelRoute({ provider: args["provider"], model: args["model"] });
      const route = resolveSpawnRoute("worker", explicit);
      const cwd = typeof args["cwd"] === "string" ? args["cwd"] : undefined;
      const callerReasoningEffort =
        typeof args["reasoning_effort"] === "string" ? args["reasoning_effort"] : undefined;
      const reasoningEffort =
        callerReasoningEffort ??
        (route === undefined
          ? undefined
          : await routeReasoningEffort(readLlmCatalog(ctx), route));
      const parentDelegationDepth = agent.session.header?.delegationDepth ?? 0;
      const maxDepth = workerSpawnMaxDepth(
        parentDelegationDepth,
        workerAgentDef?.maxDepth ?? WORKER_MAX_DEPTH,
      );
      const request: ActivationSpecLike["request"] = {
        ...(cwd === undefined ? {} : { cwd }),
        prompt: textBlocks(prompt),
        parent: agent,
        ...(route === undefined
          ? {}
          : {
              agentOptions: {
                provider: route.provider,
                model: route.model,
                ...(reasoningEffort === undefined ? {} : { reasoningEffort }),
              },
            }),
        maxDepth,
      };
      const description = typeof args["description"] === "string" ? args["description"] : "";
      const activation = await ctx.subagents.startActivation({
        provider: SPAWN_PROVIDER,
        label: description === "" ? "worker" : description,
        request,
        signal,
        delivery: "parent",
      });
      return { kind: "activation", subagentId: String(activation.childId) };
    },

    get markers(): DurabilityPort | undefined {
      return markers;
    },

    isDurablyMarkedDispatcher(sessionId: string): boolean {
      return dispatcherMarks.has(sessionId);
    },

    dispatcherParentOf(sessionId: string): string | undefined {
      
      
      
      
      if (dispatcherMarks.has(sessionId)) {
        const parent = dispatcherMarks.get(sessionId);
        return parent === "" ? undefined : parent;
      }
      
      
      
      
      const store = markers;
      if (store === undefined || store.peekDispatcherMark === undefined) {
        return undefined;
      }
      try {
        const answer = store.peekDispatcherMark(sessionId);
        if (answer.kind !== "dispatcher") return undefined;
        const parent = answer.mark.parentSessionId;
        return parent === "" ? undefined : parent;
      } catch {
        return undefined;
      }
    },

    dispatcherCwdOf(sessionId: string): string | undefined {
      
      
      
      const agent = liveAgentOf(sessionId);
      if (agent === undefined) return undefined;
      try {
        const cwd = agent.session?.header?.cwd;
        return typeof cwd === "string" && cwd.trim() !== "" ? cwd : undefined;
      } catch {
        return undefined;
      }
    },

    recordDispatcherClass(sessionId: string, origin: DispatcherOrigin): void {
      
      
      recordDispatcherClassValue(sessionId, origin);
    },

    dispatcherMarkAnswer(
      sessionId: string,
    ): "dispatcher" | "not-dispatcher" | "unknown" {
      
      
      
      
      
      
      
      
      if (dispatcherMarks.has(sessionId)) return "dispatcher";
      const store = markers;
      if (store === undefined) {
        
        
        return "not-dispatcher";
      }
      if (store.peekDispatcherMark === undefined) {
        
        
        
        return "unknown";
      }
      try {
        return store.peekDispatcherMark(sessionId).kind;
      } catch {
        return "unknown";
      }
    },

    async refreshDispatcherMarks(): Promise<void> {
      const store = markers;
      if (store === undefined || store.listDispatcherMarks === undefined) {
        return;
      }
      try {
        const marks = await store.listDispatcherMarks();
        for (const mark of marks) {
          
          
          if (!dispatcherMarks.has(mark.sessionId)) {
            dispatcherMarks.set(mark.sessionId, mark.parentSessionId);
          }
          
          
          
          if (!dispatcherGenerations.has(mark.sessionId)) {
            dispatcherGenerations.set(mark.sessionId, mark.generation ?? 2);
          }
          
          
          
          
          
          
          
          
          
          
          if (!workerModelDefaults.has(mark.sessionId)) {
            const restoredDefault = usableRoute(mark.workerModel);
            if (restoredDefault !== undefined) {
              await revalidateRestoredWorkerModel(mark, restoredDefault);
            }
          }
        }
      } catch (error) {
        
        
        try {
          console.warn(
            "[multitask-dispatcher] dispatcher marks could not be read:",
            error,
          );
        } catch {
          
        }
      }
    },

    workerSessionMark(
      workerId: string,
    ): { readonly parentSessionId: string } | undefined {
      const parentSessionId = workerSessions.get(workerId);
      return parentSessionId === undefined ? undefined : { parentSessionId };
    },

    async refreshWorkerSessionMarks(): Promise<void> {
      const store = markers;
      if (store === undefined || store.listWorkerSessions === undefined) {
        return;
      }
      try {
        const rows = await store.listWorkerSessions();
        
        
        
        
        
        
        const terminalByParent = await terminalWorkerIdsByParent(
          store,
          rows.map((row) => row.parentSessionId),
        );
        for (const row of rows) {
          if (settledWorkerIds.has(row.sessionId)) continue;
          if (
            terminalByParent.get(row.parentSessionId)?.has(row.sessionId) ===
            true
          ) {
            continue;
          }
          
          
          
          
          
          if (!workerSessions.has(row.sessionId)) {
            workerSessions.set(row.sessionId, row.parentSessionId);
          }
        }
      } catch (error) {
        try {
          console.warn(
            "[multitask-dispatcher] worker session rows could not be read:",
            error,
          );
        } catch {
          
        }
      }
    },

    rememberWorkerWake(workerId: string, parentSessionId: string): void {
      workerSessions.set(workerId, parentSessionId);
    },

    forgetWorkerWake(workerId: string): void {
      
      
      
      
      
      settledWorkerIds.add(workerId);
      const run = workerRuns.get(workerId);
      if (run !== undefined) settledWorkerRuns.add(run.runId);
      spawnedWorkerIds.delete(workerId);
      workerSessions.delete(workerId);
      
      
      
      parkedWorkerWakes.delete(workerId);
      workerWakeDeliveries.delete(workerId);
      resumeRequested.delete(workerId);
    },

    async wakeDormantWorker(workerId: string, message: string): Promise<void> {
      requestDormantWorkerWake(workerId, message);
    },

    listLiveJobs(callerSessionId?: string): readonly JobSnapshotLike[] {
      
      
      
      
      
      let jobs: { list(callerSessionId?: unknown): readonly JobSnapshotLike[] } | undefined;
      if (typeof ctx.get === "function") {
        try {
          const service = ctx.get("jobs");
          if (
            typeof service === "object" &&
            service !== null &&
            typeof (service as { list?: unknown }).list === "function"
          ) {
            jobs = service as {
              list(callerSessionId?: unknown): readonly JobSnapshotLike[];
            };
          }
        } catch {
          
        }
      }
      if (jobs === undefined) {
        try {
          jobs = ctx.jobs;
        } catch {
          return [];
        }
      }
      try {
        return jobs?.list(callerSessionId) ?? [];
      } catch {
        return [];
      }
    },

    workerIdOf(agentSessionId: string, agent?: AgentLike): string | undefined {
      const run = workerRuns.get(agentSessionId);
      if (agent !== undefined && run !== undefined && run.agent !== agent) return undefined;
      return ownsSession(agentSessionId);
    },

    owns(workerId: string): boolean {
      return workers.has(workerId);
    },

    peerToolActivity(sessionId: string): PeerToolActivity | null {
      return peerToolCalls.get(sessionId) ?? null;
    },

    recentActivity(workerId: string): string | null {
      
      
      if (isWorkerSettled(workerId)) return null;
      return activityRing.latest(workerId)?.phrase ?? null;
    },

    






    lastActivityAtMs(workerId: string): number | null {
      
      if (isWorkerSettled(workerId)) return null;
      return activityRing.latest(workerId)?.atMs ?? null;
    },

    








    recentActivities(
      workerId: string,
      n: number,
    ): readonly WorkerActivityEntry[] {
      return activityRing.recent(workerId, n);
    },

    




    onWorkerToolCall(cb: (workerId: string) => void): void {
      toolCallCallbacks.push(cb);
    },

    onDispatcherUserMessage(cb: (sessionId: string) => void): void {
      userMessageCallbacks.push(cb);
    },

    recentResult(workerId: string): RosterRecentResultSource | null {
      return workerResults.get(workerId) ?? null;
    },

    emitStepBoundary(workerId: string): void {
      for (const cb of [...stepBoundaryCallbacks]) {
        
        
        
        
        try {
          void Promise.resolve(cb(workerId)).catch((error) => {
            try {
              console.warn(
                `[multitask-dispatcher] step-boundary delivery for worker ${workerId} failed:`,
                error,
              );
            } catch {
              
            }
          });
        } catch (error) {
          try {
            console.warn(
              `[multitask-dispatcher] step-boundary callback for worker ${workerId} threw:`,
              error,
            );
          } catch {
            
          }
        }
      }
    },

    
    
    
    
    
    
    
    
    
    
    
    
    
    

    async spawnWorker(prompt: string, opts: SpawnOptions): Promise<string> {
      
      const parent = parents.get(opts.parentSessionId);
      if (parent === undefined) {
        throw new Error(
          `CordisDshHost: no parent agent bound for session ${opts.parentSessionId}; cannot spawn before that dispatcher activation`,
        );
      }
      const controller = new AbortController();
      
      
      
      
      
      
      
      
      
      
      
      
      
      
      
      
      
      
      
      
      
      
      const parentDelegationDepth = parent.session.header?.delegationDepth ?? 0;
      const maxDepth = workerSpawnMaxDepth(
        parentDelegationDepth,
        workerAgentDef?.maxDepth ?? WORKER_MAX_DEPTH,
      );
      
      
      
      
      
      
      
      
      
      
      const explicitWorker = usableRoute(opts.model);
      
      
      
      
      const overrideWorker = allowedSummonRoute(
        (await readSummonOverrides(opts.parentSessionId)).worker,
      );
      const storedDefault = usableRoute(
        workerModelDefaults.get(opts.parentSessionId),
      );
      
      
      
      
      
      
      const workerRoute = resolveSpawnRoute(
        "worker",
        explicitWorker,
        [overrideWorker, storedDefault].filter(
          (route): route is ModelRoute => route !== undefined,
        ),
      );
      const workerReasoningEffort =
        workerRoute === undefined
          ? undefined
          : await routeReasoningEffort(readLlmCatalog(ctx), workerRoute);
      const request: ActivationSpecLike["request"] = {
        prompt: textBlocks(prompt),
        parent,
        
        maxDepth,
        
        
        
        ...(workerRoute === undefined
          ? {}
          : {
              agentOptions: {
                provider: workerRoute.provider,
                model: workerRoute.model,
                ...(workerReasoningEffort === undefined
                  ? {}
                  : { reasoningEffort: workerReasoningEffort }),
              },
            }),
      };
      
      
      
      
      
      
      
      
      
      
      
      
      
      
      
      
      
      
      
      const reservedChildId = randomUUID();
      
      
      
      workers.set(reservedChildId, {
        parentSessionId: opts.parentSessionId,
        agentSessionId: reservedChildId,
      });
      spawnedWorkerIds.add(reservedChildId);
      
      
      
      spawnControllers.set(reservedChildId, controller);
      
      
      pendingSpawns.set(
        opts.parentSessionId,
        (pendingSpawns.get(opts.parentSessionId) ?? 0) + 1,
      );
      let activation: ActivationLike;
      try {
        
        
        
        opts.onWorkerId?.(reservedChildId);
        activation = await ctx.subagents.startActivation({
          provider: SPAWN_PROVIDER,
          label: opts.title,
          childId: reservedChildId,
          request,
          signal: controller.signal,
          delivery: "parent",
        });
      } catch (error) {
        
        
        forgetSpawn(reservedChildId);
        throw error;
      } finally {
        const remaining = (pendingSpawns.get(opts.parentSessionId) ?? 1) - 1;
        if (remaining <= 0) pendingSpawns.delete(opts.parentSessionId);
        else pendingSpawns.set(opts.parentSessionId, remaining);
      }
      
      const workerId = String(activation.childId);
      
      
      
      
      
      if (settledWorkerIds.has(workerId)) {
        forgetSpawn(reservedChildId);
        if (workerId !== reservedChildId) forgetSpawn(workerId);
        void Promise.resolve(activation.dispose()).catch((error) => {
          try {
            console.warn(
              `[multitask-dispatcher] settled worker ${workerId} could not be released:`,
              error,
            );
          } catch {
            
          }
        });
        return workerId;
      }
      if (disposed) {
        
        
        
        
        forgetSpawn(reservedChildId);
        if (workerId !== reservedChildId) forgetSpawn(workerId);
        void Promise.resolve(activation.dispose()).catch((error) => {
          try {
            console.warn(
              `[multitask-dispatcher] late activation for worker ${workerId} could not be released:`,
              error,
            );
          } catch {
            
          }
        });
        return workerId;
      }
      if (workerId !== reservedChildId) {
        
        
        
        forgetSpawn(reservedChildId);
        spawnedWorkerIds.add(workerId);
        workers.set(workerId, {
          parentSessionId: opts.parentSessionId,
          agentSessionId: workerId,
        });
      }
      spawnControllers.set(workerId, controller);
      workerActivations.set(workerId, activation);
      return workerId;
    },

    

















    async resolveModelOption(
      raw: string,
      sessionId: string,
      purpose: ModelOptionPurpose,
    ): Promise<ModelOptionResolution> {
      const parent = parents.get(sessionId);
      const liveRoute = parent === undefined ? {} : liveSummonerRoute(parent);
      const preferredProvider =
        liveRoute.provider ?? parent?.options?.provider;
      const catalog = readLlmCatalog(ctx);
      const fallbackDescription =
        purpose === "leader"
          ? "the summoner's current route"
          : purpose === "worker"
            ? "your default worker route or your own route"
            : "the team leader's own route";
      return resolveModelOptionInCatalog({
        raw,
        purpose,
        sessionId,
        ...(preferredProvider === undefined ? {} : { preferredProvider }),
        ...(catalog === undefined ? {} : { catalog }),
        fallbackDescription,
        warn(message: string): void {
          try {
            console.warn(`[multitask-dispatcher] ${message}`);
          } catch {
            
          }
        },
      });
    },

    






































    async spawnDispatcher(
      opts: DispatcherSpawnOptions,
    ): Promise<DispatcherSpawnResult> {
      
      
      
      
      
      
      
      
      
      
      
      
      
      if (dispatcherClassForSummon(opts.parentSessionId) === "spawned") {
        throw new Error(
          `CordisDshHost: session ${opts.parentSessionId} is a dispatched team leader; it cannot summon another dispatcher. Report what is needed to the dispatcher that summoned it — that dispatcher spawns.`,
        );
      }
      
      
      const parent = parents.get(opts.parentSessionId);
      if (parent === undefined) {
        throw new Error(
          `CordisDshHost: no parent agent bound for session ${opts.parentSessionId}; cannot spawn a dispatcher before that dispatcher activation`,
        );
      }
      const controller = new AbortController();
      const signal = opts.signal ?? controller.signal;
      
      
      
      
      
      
      
      
      
      
      
      
      const summonerCwd = parent.session.header?.cwd;
      
      
      
      
      
      
      
      
      if (typeof summonerCwd !== "string" || summonerCwd === "") {
        throw new Error(
          `CordisDshHost: session ${opts.parentSessionId} has no cwd, so a dispatcher summoned from it could never be cold-resumed (the host's cross-session route refuses a session without one). Nothing was created. Start the summoning chat in a directory and summon again.`,
        );
      }
      
      
      
      
      
      
      
      const optionsRoute = parent.options ?? {};
      const liveRoute = liveSummonerRoute(parent);
      const provider = liveRoute.provider ?? optionsRoute.provider;
      const model = liveRoute.model ?? optionsRoute.model;
      const reasoningEffort =
        liveRoute.reasoningEffort ?? optionsRoute.reasoningEffort;
      const maxTokens = liveRoute.maxTokens ?? optionsRoute.maxTokens;
      const agentOptions: AgentOptionsLike | undefined =
        typeof provider === "string" &&
        provider !== "" &&
        typeof model === "string" &&
        model !== ""
          ? {
              provider,
              model,
              ...(reasoningEffort !== undefined ? { reasoningEffort } : {}),
              ...(maxTokens !== undefined ? { maxTokens } : {}),
            }
          : undefined;
      
      
      
      
      
      
      
      
      
      
      const parentOverrides = await readSummonOverrides(opts.parentSessionId);
      const overrideLeader = allowedSummonRoute(parentOverrides.dispatcher);
      const explicitLeader = usableRoute(opts.model);
      
      
      
      
      
      const leaderRoute = resolveSpawnRoute(
        "leader",
        explicitLeader,
        overrideLeader === undefined ? [] : [overrideLeader],
      );
      
      
      
      refuseDisallowedRoute("worker", opts.workerModel);
      const inheritedLeaderRoute: ModelRoute | undefined =
        agentOptions !== undefined &&
        typeof agentOptions.provider === "string" &&
        agentOptions.provider !== "" &&
        typeof agentOptions.model === "string" &&
        agentOptions.model !== ""
          ? { provider: agentOptions.provider, model: agentOptions.model }
          : undefined;
      const resolvedLeaderRoute = withAllowedLevel(
        leaderRoute ?? inheritedLeaderRoute,
        modelRouteSettings().allowedRoutes,
      );
      const leaderRouteUnchanged =
        inheritedLeaderRoute !== undefined &&
        resolvedLeaderRoute !== undefined &&
        resolvedLeaderRoute.provider === inheritedLeaderRoute.provider &&
        resolvedLeaderRoute.model === inheritedLeaderRoute.model;
      const leaderEffort =
        resolvedLeaderRoute === undefined
          ? undefined
          : await routeReasoningEffort(readLlmCatalog(ctx), resolvedLeaderRoute);
      const leaderAgentOptions: AgentOptionsLike | undefined =
        resolvedLeaderRoute === undefined
          ? undefined
          : {
              provider: resolvedLeaderRoute.provider,
              model: resolvedLeaderRoute.model,
              ...(leaderEffort === undefined
                ? {}
                : { reasoningEffort: leaderEffort }),
              ...(leaderRouteUnchanged && agentOptions?.maxTokens !== undefined
                ? { maxTokens: agentOptions.maxTokens }
                : {}),
            };
      
      
      
      
      
      const reservedChildId = randomUUID();
      
      let spawnedId: string | null = null;
      



      let activationChildId: string | null = null;
      
      
      
      
      
      
      
      
      
      
      
      
      
      
      
      
      
      const presetRegistry = readAgentPresets(ctx);
      





      let summonerPreset: string | undefined;
      
      
      
      
      
      
      
      
      
      
      
      
      const summonerWorkspace = readWorkspaceOfSession(ctx, opts.parentSessionId);
      try {
        
        
        
        
        
        if (presetRegistry !== undefined) {
          try {
            summonerPreset =
              presetRegistry.presetForSession(parent.session) ?? undefined;
          } catch (error) {
            summonerPreset = undefined;
            try {
              console.warn(
                `[multitask-dispatcher] preset lookup for summoner ${opts.parentSessionId} failed; summoning without a preset:`,
                error,
              );
            } catch {
              
            }
          }
        }
        
        
        
        
        reservedDispatcherIds.add(reservedChildId);
        
        
        
        
        
        dispatcherMarks.set(reservedChildId, opts.parentSessionId);
        
        
        
        
        
        
        
        
        
        
        
        
        
        
        
        
        
        
        const spawnerGeneration =
          dispatcherGenerations.get(opts.parentSessionId) ??
          dispatcherGenerationOf?.(opts.parentSessionId) ??
          1;
        const childGeneration = spawnerGeneration + 1;
        dispatcherGenerations.set(reservedChildId, childGeneration);
        
        
        
        
        
        
        
        
        
        
        
        
        
        const create = ctx.agents.create;
        if (create === undefined) {
          throw new Error(
            "CordisDshHost: this host exposes no ctx.agents.create; cannot summon a parallel dispatcher session",
          );
        }
        const handle = await create.call(ctx.agents, {
          sessionId: reservedChildId,
          
          
          
          
          
          
          
          
          
          
          
          meta: {
            cwd: summonerCwd,
            ...(summonerPreset === undefined
              ? {}
              : { agentPreset: summonerPreset }),
          },
          ...(leaderAgentOptions === undefined
            ? {}
            : { agentOptions: leaderAgentOptions }),
          setup: async (agentCtx, agent) => {
            
            
            
            
            
            
            
            
            
            
            
            
            
            
            
            
            
            
            
            
            
            
            
            if (presetRegistry !== undefined && summonerPreset !== undefined) {
              try {
                await presetRegistry.mount(agentCtx, summonerPreset);
              } catch (error) {
                const detail =
                  error instanceof Error ? error.message : String(error);
                throw new Error(
                  `CordisDshHost: summoned dispatcher could not join agent preset "${summonerPreset}": ${detail}`,
                );
              }
            }
            
            
            
            
            
            
            
            
            
            
            
            
            
            
            const activationId = String(agent.session?.id ?? reservedChildId);
            activationChildId = activationId;
            if (activationId !== reservedChildId) {
              dispatcherMarks.set(activationId, opts.parentSessionId);
              dispatcherGenerations.set(activationId, childGeneration);
            }
            activateSummonedDispatcher(
              agent,
              activationId,
              childGeneration,
              false,
              opts.title,
            );
          },
          ...(signal === undefined ? {} : { signal }),
        });
        
        
        
        
        
        
        
        
        
        const createdId = handle.agent.session?.id;
        const dispatcherId =
          createdId === undefined || createdId === null || String(createdId) === ""
            ? reservedChildId
            : String(createdId);
        if (dispatcherId !== reservedChildId) {
          try {
            console.warn(
              `[multitask-dispatcher] host created session ${dispatcherId} instead of the reserved id ${reservedChildId}; the dispatcher continues under the host-assigned id`,
            );
          } catch {
            
          }
        }
        spawnedId = dispatcherId;
        
        
        
        
        
        
        
        
        
        
        
        
        
        
        
        
        
        
        const effectiveWorkerDefault =
          allowedSummonRoute(parentOverrides.worker) ?? usableRoute(opts.workerModel);
        const inheritedDefaults = inheritSummonModelDefaults(
          parentOverrides,
          effectiveWorkerDefault,
        );
        await boundedBookkeeping(
          writeDispatcherMark(
            dispatcherId,
            opts.parentSessionId,
            childGeneration,
            
            
            effectiveWorkerDefault,
          ),
          `dispatcher mark for ${dispatcherId}`,
        );
        
        
        
        
        
        
        
        if (!isEmptySummonModelDefaults(inheritedDefaults)) {
          await boundedBookkeeping(
            Promise.resolve()
              .then(() =>
                markers?.writeSessionModelDefaults?.(
                  dispatcherId,
                  inheritedDefaults,
                ),
              )
              .catch((error: unknown) => {
                try {
                  console.warn(
                    `[multitask-dispatcher] summon-model defaults for ${dispatcherId} were not stored:`,
                    error,
                  );
                } catch {
                  
                }
              }),
            `summon-model defaults for ${dispatcherId}`,
          );
        }
        
        
        
        
        
        
        
        
        
        
        
        
        
        
        
        
        
        
        
        
        
        
        
        
        
        
        
        if (summonerWorkspace !== undefined) {
          
          
          await boundedBookkeeping(
            Promise.resolve()
              .then(() => summonerWorkspace.attachSession(dispatcherId))
              .catch((error: unknown) => {
                try {
                  console.warn(
                    `[multitask-dispatcher] summoned session ${dispatcherId} could not be filed under its summoner's workspace:`,
                    error,
                  );
                } catch {
                  
                }
              }),
            `workspace attach for ${dispatcherId}`,
          );
        }
        
        
        
        
        
        
        nameSummonedDispatcher(
          readSessionTitle(ctx),
          handle.agent.session,
          opts.title,
        );
        
        
        
        
        
        
        
        
        
        
        
        
        
        
        
        
        
        
        
        const handoffPrompt = `${formatSummoningDispatcherHandoffLine(
          opts.parentSessionId,
        )}\n\n${opts.prompt}`;
        try {
          handle.agent.followup({
            id: `multitask-spawn-${randomUUID()}`,
            role: "user",
            content: textBlocks(handoffPrompt),
            source: { kind: WAKE_SOURCE_KIND },
          });
        } catch (error) {
          try {
            console.warn(
              `[multitask-dispatcher] summoned dispatcher ${dispatcherId} could not be given its first turn:`,
              error,
            );
          } catch {
            
          }
        }
        
        
        
        flushPendingWakeTurn(dispatcherId, handle.agent);
        
        
        
        
        return { dispatcherId };
      } finally {
        reservedDispatcherIds.delete(reservedChildId);
        
        
        
        
        
        
        
        
        const phantomIds = new Set<string>([reservedChildId]);
        if (activationChildId !== null) phantomIds.add(activationChildId);
        if (spawnedId !== null) phantomIds.delete(spawnedId);
        for (const id of phantomIds) {
          dispatcherMarks.delete(id);
          dispatcherGenerations.delete(id);
          
          
          
          workerModelDefaults.delete(id);
          dispatcherClasses.delete(id);
          dispatcherActivations.delete(id);
          reservedDispatcherIds.delete(id);
        }
      }
    },

    async interruptWorker(workerId: string): Promise<void> {
      
      
      
      
      
      
      
      
      
      
      
      const entry = workers.get(workerId);
      const parentSessionId =
        entry?.parentSessionId ?? workerSessions.get(workerId);
      const parent =
        parentSessionId === undefined
          ? undefined
          : (parents.get(parentSessionId) ?? liveAgentOf(parentSessionId));
      if (parent === undefined) {
        throw new Error(
          `CordisDshHost: no parent agent bound for worker ${workerId}; the interrupt was not issued`,
        );
      }
      
      ctx.subagents.interrupt(workerId, {
        kind: "ancestor",
        agent: parent,
      });
    },

    async sendMessage(workerId: string, message: string): Promise<void> {
      
      
      
      
      
      
      
      
      
      
      
      
      
      
      
      
      const entry = workers.get(workerId);
      const parentSessionId =
        entry?.parentSessionId ?? workerSessions.get(workerId);
      const parent =
        parentSessionId === undefined
          ? undefined
          : parents.get(parentSessionId);
      if (parent === undefined) {
        throw new Error("CordisDshHost: no parent agent bound; cannot send");
      }
      const controller = new AbortController();
      await ctx.subagents.sendMessage(parent, workerId, textBlocks(message), {
        signal: controller.signal,
      });
    },

    onWorkerSettled(cb: (event: SettledEvent) => void): void {
      settledCallbacks.push(cb);
    },

    onStepBoundary(cb: (workerId: string) => void | Promise<void>): void {
      stepBoundaryCallbacks.push(cb);
    },

    








    async requestDispatcherWakeup(
      sessionId: string,
      origin?: AgentMessageWakeOrigin,
    ): Promise<void> {
      openWakeTurn(sessionId, origin);
    },

    









    async requestDispatcherInterrupt(_sessionId: string): Promise<void> {
      return;
    },

    dispose(): void {
      
      
      
      
      disposed = true;
      offSubagentStart();
      offSubagentEnd();
      offSessionEvent();
      offAgentCreated();
      offAgentDisposed();
      pendingSpawns.clear();
      reservedDispatcherIds.clear();
      dispatcherActivations.clear();
      dispatcherMarks.clear();
      dispatcherGenerations.clear();
      resumeRequested.clear();
      resumeShortCircuitLogged.clear();
      resumedUserDispatchers.clear();
      pendingWakeTurns.clear();
      workerSessions.clear();
      parkedWorkerWakes.clear();
      workerWakeDeliveries.clear();
      
      
      for (const controller of spawnControllers.values()) {
        controller.abort();
      }
      spawnControllers.clear();
      const activations = [...workerActivations.values()];
      workerActivations.clear();
      void Promise.allSettled(activations.map((a) => a.dispose()));
      workers.clear();
      spawnedWorkerIds.clear();
      activityRing.clearAll();
      settledWorkerIds.clear();
      workerRuns.clear();
      settledWorkerRuns.clear();
      workerResults.clear();
      peerToolCalls.clear();
      settledCallbacks.length = 0;
      stepBoundaryCallbacks.length = 0;
      toolCallCallbacks.length = 0;
      userMessageCallbacks.length = 0;
      parents.clear();
    },
  };

  return host;
}
