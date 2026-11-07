









































































import {
  CLEARED_TOOL_RESULT_TEXT,
  MICROCOMPACT_KEEP_NEWEST,
  MICROCOMPACT_MIN_SAVING_TOKENS,
  MICROCOMPACT_TRIGGER_RATIO,
  isClearedToolResultContent,
  selectToolResultsToClear,
  shouldMicrocompact,
  utf8ByteLength,
  type MicrocompactSurfaceNode,
} from "../core/microcompact.js";
import type { CompactionBoundary } from "../core/durability.js";
import type { ContentBlock } from "./content-blocks.js";


export const MICROCOMPACT_EVENT = "agent/pre-step";





export type MicrocompactSkipReason =
  | "disabled"
  | "no-session"
  | "no-token-meter"
  | "no-boundary-store"
  | "no-surface"
  | "window-unavailable"
  | "window-implausible"
  | "usage-unavailable"
  | "ratio-implausible"
  | "below-threshold"
  | "native-compaction-active"
  | "nothing-eligible"
  | "insufficient-saving"
  | "invalid-keep"
  | "boundary-read-failed"
  | "cancelled"
  | "threw";


export interface MicrocompactPassOutcome {
  readonly compacted: boolean;
  



  readonly reason: MicrocompactSkipReason | "ratio-met";
  
  readonly clearedCount: number;
  
  readonly freedTokens: number;
  
  readonly boundary: CompactionBoundary | null;
}


interface SessionEventLike {
  readonly type: string;
  readonly data?: unknown;
  readonly seq?: number;
}


export interface MicrocompactSessionLike {
  readonly id: unknown;
  readonly seq: number;
  readonly surface: { readonly nodes: readonly number[] };
  eventAt(seq: number): SessionEventLike | undefined;
  requestContext?(): { readonly contextWindow?: number } | undefined;
  append(
    type: string,
    data: unknown,
    opts?: unknown,
  ): { readonly seq: number };
}


export interface TokenMeterLike {
  measure(session: unknown): {
    readonly totalTokens: number;
    readonly nodes: readonly {
      readonly seq: number;
      readonly tokens: number;
      readonly heuristicTokens: number;
    }[];
  };
  estimateMessage(message: unknown): number;
}


export interface MicrocompactAgentLike {
  readonly session: MicrocompactSessionLike;
}


export interface BoundaryStoreLike {
  writeCompactionBoundary(boundary: CompactionBoundary): void | Promise<void>;
  readCompactionBoundary(
    sessionId: string,
  ):
    | CompactionBoundary
    | undefined
    | Promise<CompactionBoundary | undefined>;
}


export interface MicrocompactOptions {
  
  readonly enabled: boolean;
  
  readonly ratio?: number;
  
  readonly keepNewest?: number;
  
  readonly minSavingTokens?: number;
  





  readonly shouldHandle?: (sessionId: string) => boolean;
  






  readonly isCancelled?: () => boolean;
  
  readonly onOutcome?: (outcome: MicrocompactPassOutcome) => void;
  
  readonly now?: () => number;
  



  readonly nextPassSeq?: (
    previous: CompactionBoundary | undefined,
  ) => number;
}









export interface MicrocompactContextLike {
  on(name: string, listener: (...args: never[]) => unknown): (() => void) | unknown;
}





function projectNode(
  session: MicrocompactSessionLike,
  seq: number,
  pricedTokens: number,
  meter: TokenMeterLike,
): MicrocompactSurfaceNode | null {
  const event = session.eventAt(seq);
  if (event === undefined) return null;
  const role =
    event.type === "tool/result"
      ? "tool"
      : event.type === "user/message"
        ? "user"
        : event.type === "assistant/message"
          ? "assistant"
          : event.type === "system/message"
            ? "system"
            : event.type === "developer/message"
              ? "developer"
              : null;
  if (role === null) return null;

  if (role !== "tool") {
    return {
      seq,
      role,
      tokens: pricedTokens,
      clearedTokens: pricedTokens,
      alreadyCleared: false,
    };
  }

  const data = event.data as { message?: { content?: readonly unknown[] } } | undefined;
  const content = data?.message?.content;
  if (isClearedToolResultContent(content)) {
    return {
      seq,
      role,
      tokens: pricedTokens,
      clearedTokens: pricedTokens,
      alreadyCleared: true,
    };
  }
  
  
  
  const clearedTokens = meter.estimateMessage({
    role: "tool",
    content: [{ type: "text", text: CLEARED_TOOL_RESULT_TEXT }],
  });
  return {
    seq,
    role,
    tokens: pricedTokens,
    clearedTokens,
    alreadyCleared: false,
  };
}


function contentChars(content: readonly unknown[] | undefined): number {
  if (content === undefined) return 0;
  let chars = 0;
  for (const block of content) {
    if (typeof block !== "object" || block === null) continue;
    const record = block as Record<string, unknown>;
    if (record["type"] === "text" && typeof record["text"] === "string") {
      chars += record["text"].length;
    } else {
      
      
      try {
        chars += JSON.stringify(block).length;
      } catch {
        
      }
    }
  }
  return chars;
}









function nativeCompactionActive(session: MicrocompactSessionLike): boolean {
  for (let seq = session.seq - 1; seq >= 0; seq -= 1) {
    const event = session.eventAt(seq);
    if (event === undefined) continue;
    if (event.type === "compaction/start") return true;
    if (event.type === "compaction/end") return false;
    
    if (event.type === "session/end-seed") return false;
  }
  return false;
}


function sessionIdOf(session: MicrocompactSessionLike): string | null {
  const id = session.id;
  if (typeof id === "string" && id.length > 0) return id;
  if (typeof id === "number" && Number.isFinite(id)) return String(id);
  return null;
}


function declined(
  reason: MicrocompactSkipReason,
  freedTokens = 0,
): MicrocompactPassOutcome {
  return {
    compacted: false,
    reason,
    clearedCount: 0,
    freedTokens,
    boundary: null,
  };
}






export async function runMicrocompactPass(
  options: MicrocompactOptions,
  meter: TokenMeterLike | undefined,
  store: BoundaryStoreLike | undefined,
  session: MicrocompactSessionLike,
): Promise<MicrocompactPassOutcome> {
  if (!options.enabled) return declined("disabled");
  if (meter === undefined) return declined("no-token-meter");
  if (store === undefined) return declined("no-boundary-store");

  const sessionId = sessionIdOf(session);
  if (sessionId === null) return declined("no-session");
  if (options.isCancelled?.() === true) return declined("cancelled");
  if (options.shouldHandle !== undefined && !options.shouldHandle(sessionId)) {
    return declined("disabled");
  }

  
  
  const requestedWindow = session.requestContext?.()?.contextWindow;
  
  let usedTokens: number;
  let nodePrices: ReadonlyMap<number, number>;
  try {
    const measured = meter.measure(session);
    usedTokens = measured.totalTokens;
    nodePrices = new Map(measured.nodes.map((node) => [node.seq, node.tokens]));
  } catch {
    return declined("usage-unavailable");
  }

  const decision = shouldMicrocompact({
    usedTokens,
    windowTokens: requestedWindow,
    ratio: options.ratio ?? MICROCOMPACT_TRIGGER_RATIO,
  });
  if (!decision.compact) {
    
    if (decision.reason === "window-unavailable") return declined("window-unavailable");
    if (decision.reason === "window-implausible") return declined("window-implausible");
    if (decision.reason === "usage-unavailable") return declined("usage-unavailable");
    if (decision.reason === "ratio-implausible") return declined("ratio-implausible");
    return declined("below-threshold");
  }

  
  if (nativeCompactionActive(session)) {
    return declined("native-compaction-active");
  }

  
  
  
  const nodes: MicrocompactSurfaceNode[] = [];
  for (const seq of [...session.surface.nodes]) {
    const priced = nodePrices.get(seq);
    if (priced === undefined) continue;
    const node = projectNode(session, seq, priced, meter);
    if (node !== null) nodes.push(node);
  }
  if (nodes.length === 0) return declined("no-surface");

  const keepNewest = options.keepNewest ?? MICROCOMPACT_KEEP_NEWEST;
  const selection = selectToolResultsToClear(nodes, {
    keepNewest,
    minSavingTokens: options.minSavingTokens ?? MICROCOMPACT_MIN_SAVING_TOKENS,
  });
  if (selection.reason === "invalid-keep") return declined("invalid-keep");
  if (selection.reason === "nothing-eligible") return declined("nothing-eligible");
  if (selection.reason === "insufficient-saving") {
    return declined("insufficient-saving", selection.freedTokens);
  }

  
  
  
  
  
  let previous: CompactionBoundary | undefined;
  try {
    previous = await store.readCompactionBoundary(sessionId);
  } catch {
    return declined("boundary-read-failed");
  }
  
  
  
  
  
  
  
  if (options.isCancelled?.() === true) return declined("cancelled");
  if (options.shouldHandle !== undefined && !options.shouldHandle(sessionId)) {
    return declined("disabled");
  }
  const passSeq =
    options.nextPassSeq !== undefined
      ? options.nextPassSeq(previous)
      : (previous?.passSeq ?? 0) + 1;

  
  
  
  
  const now = options.now ?? Date.now;
  const clearedSeqs: number[] = [];
  const replacementSeqs: number[] = [];
  let clearedChars = 0;
  let clearedBytes = 0;
  let boundarySeq = -1;

  for (const node of selection.selected) {
    const event = session.eventAt(node.seq);
    if (event === undefined || event.type !== "tool/result") continue;
    const data = event.data as
      | { message?: { content?: readonly unknown[] } }
      | undefined;
    const originalContent = data?.message?.content;
    clearedChars += contentChars(originalContent);
    if (originalContent !== undefined) {
      for (const block of originalContent) {
        if (typeof block !== "object" || block === null) continue;
        const record = block as Record<string, unknown>;
        if (record["type"] === "text" && typeof record["text"] === "string") {
          clearedBytes += utf8ByteLength(record["text"]);
        }
      }
    }

    const replacementMessage = {
      ...(data?.message ?? {}),
      content: [{ type: "text", text: CLEARED_TOOL_RESULT_TEXT }],
    };

    session.append("compaction/prune", {
      shadowedRange: { start: node.seq, end: node.seq },
      shadowedSeqs: [node.seq],
      shadowedTokenCount: node.tokens,
    });
    const replacement = session.append(
      "tool/result",
      { ...(data ?? {}), message: replacementMessage },
      {
        surfaceOp: { op: "replace", startSeq: node.seq, endSeq: node.seq },
        sourceEventSeqs: [node.seq],
      },
    );
    clearedSeqs.push(node.seq);
    replacementSeqs.push(replacement.seq);
    boundarySeq = replacement.seq;
  }

  
  
  if (clearedSeqs.length === 0) return declined("nothing-eligible");

  
  
  
  
  
  
  
  
  
  
  
  const boundary: CompactionBoundary = {
    sessionId,
    passSeq,
    status: "applied",
    layer: "microcompact",
    trigger: "ratio",
    ratio: options.ratio ?? MICROCOMPACT_TRIGGER_RATIO,
    keepNewest,
    usedTokens,
    windowTokens: requestedWindow as number,
    thresholdTokens: decision.thresholdTokens ?? 0,
    clearedSeqs,
    replacementSeqs,
    boundarySeq,
    clearedCount: clearedSeqs.length,
    clearedChars,
    clearedBytes,
    freedTokens: selection.freedTokens,
    updatedAtMs: now(),
  };
  await store.writeCompactionBoundary(boundary);

  return {
    compacted: true,
    reason: "ratio-met",
    clearedCount: clearedSeqs.length,
    freedTokens: selection.freedTokens,
    boundary,
  };
}










export function registerMicrocompact(
  ctx: MicrocompactContextLike,
  options: MicrocompactOptions,
  store: BoundaryStoreLike | undefined,
  resolveMeter: () => TokenMeterLike | undefined,
): () => void {
  if (!options.enabled) return () => {};

  






  let cancelled = false;
  const passOptions: MicrocompactOptions = {
    ...options,
    isCancelled: () => cancelled || (options.isCancelled?.() ?? false),
  };

  const report = (outcome: MicrocompactPassOutcome): void => {
    try {
      options.onOutcome?.(outcome);
    } catch {
      
    }
  };

  const listener = async (
    payload: never,
    next: () => Promise<unknown>,
  ): Promise<unknown> => {
    const { agent } = payload as unknown as { agent?: MicrocompactAgentLike };
    const session = agent?.session;
    if (session === undefined) {
      report(declined("no-session"));
      return next();
    }
    try {
      const outcome = await runMicrocompactPass(
        passOptions,
        resolveMeter(),
        store,
        session,
      );
      report(outcome);
    } catch {
      
      
      report(declined("threw"));
    }
    return next();
  };

  const disposer = ctx.on(MICROCOMPACT_EVENT, listener as never);
  return () => {
    
    
    
    cancelled = true;
    if (typeof disposer === "function") {
      (disposer as () => void)();
    }
  };
}
