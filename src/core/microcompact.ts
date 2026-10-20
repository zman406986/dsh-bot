

















































export const MICROCOMPACT_TRIGGER_RATIO = 0.55;


export const MICROCOMPACT_KEEP_NEWEST = 5;





export const MICROCOMPACT_MIN_SAVING_TOKENS = 8_192;







export const CLEARED_TOOL_RESULT_TEXT =
  "[old tool result cleared to save context; the full output remains in the session log]";






export function isClearedToolResultContent(
  content: readonly unknown[] | undefined,
): boolean {
  if (content === undefined || content.length !== 1) return false;
  const block = content[0];
  if (typeof block !== "object" || block === null) return false;
  const record = block as Record<string, unknown>;
  return record["type"] === "text" && record["text"] === CLEARED_TOOL_RESULT_TEXT;
}


export type MicrocompactReason =
  
  | "ratio-met"
  
  | "below-threshold"
  
  | "window-unavailable"
  
  | "window-implausible"
  
  | "usage-unavailable"
  
  | "ratio-implausible";


export interface MicrocompactInput {
  
  readonly usedTokens: number | null | undefined;
  





  readonly windowTokens: number | null | undefined;
  
  readonly ratio: number;
}


export interface MicrocompactDecision {
  readonly compact: boolean;
  readonly reason: MicrocompactReason;
  readonly thresholdTokens: number | null;
}


function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}













export function shouldMicrocompact(
  input: MicrocompactInput,
): MicrocompactDecision {
  const { usedTokens, windowTokens, ratio } = input;

  if (!isFiniteNumber(ratio) || ratio <= 0 || ratio > 1) {
    return { compact: false, reason: "ratio-implausible", thresholdTokens: null };
  }
  if (windowTokens === null || windowTokens === undefined) {
    return { compact: false, reason: "window-unavailable", thresholdTokens: null };
  }
  if (!isFiniteNumber(windowTokens) || windowTokens <= 0) {
    return { compact: false, reason: "window-implausible", thresholdTokens: null };
  }
  if (usedTokens === null || usedTokens === undefined) {
    return { compact: false, reason: "usage-unavailable", thresholdTokens: null };
  }
  if (!isFiniteNumber(usedTokens) || usedTokens < 0) {
    return { compact: false, reason: "usage-unavailable", thresholdTokens: null };
  }

  const thresholdTokens = Math.floor(windowTokens * ratio);
  return usedTokens >= thresholdTokens
    ? { compact: true, reason: "ratio-met", thresholdTokens }
    : { compact: false, reason: "below-threshold", thresholdTokens };
}


export type MicrocompactRole =
  | "system"
  | "developer"
  | "user"
  | "assistant"
  | "tool";






export interface MicrocompactSurfaceNode {
  
  readonly seq: number;
  readonly role: MicrocompactRole;
  
  readonly tokens: number;
  
  readonly clearedTokens: number;
  
  readonly alreadyCleared: boolean;
}


export interface MicrocompactSelectionOptions {
  
  readonly keepNewest: number;
  
  readonly minSavingTokens: number;
}


export type MicrocompactSelectionReason =
  
  | "selected"
  
  | "nothing-eligible"
  
  | "insufficient-saving"
  
  | "invalid-keep";


export interface MicrocompactSelection {
  readonly selected: readonly MicrocompactSurfaceNode[];
  readonly reason: MicrocompactSelectionReason;
  
  readonly freedTokens: number;
}











export function selectToolResultsToClear(
  nodes: readonly MicrocompactSurfaceNode[],
  options: MicrocompactSelectionOptions,
): MicrocompactSelection {
  const { keepNewest, minSavingTokens } = options;
  if (!Number.isInteger(keepNewest) || keepNewest < 0) {
    return { selected: [], reason: "invalid-keep", freedTokens: 0 };
  }

  const tools = nodes.filter((node) => node.role === "tool");
  const protectedFrom = Math.max(0, tools.length - keepNewest);
  const eligible = tools
    .slice(0, protectedFrom)
    .filter((node) => !node.alreadyCleared);

  if (eligible.length === 0) {
    return { selected: [], reason: "nothing-eligible", freedTokens: 0 };
  }

  const selected: MicrocompactSurfaceNode[] = [];
  let freedTokens = 0;
  for (const node of eligible) {
    freedTokens += Math.max(0, node.tokens - node.clearedTokens);
    selected.push(node);
    if (freedTokens >= minSavingTokens) break;
  }

  if (freedTokens < minSavingTokens) {
    return { selected: [], reason: "insufficient-saving", freedTokens };
  }
  return { selected, reason: "selected", freedTokens };
}





export function utf8ByteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}
