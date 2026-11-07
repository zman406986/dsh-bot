



















































































import { describeToolview, type ToolviewModel } from "./toolviews.js";
import { SPAWN_WORKER_TOOL } from "../core/policy/prompts.js";
import {
  projectDispatchCard,
  type WorkerDispatchCard,
} from "./dispatch-card.js";


export interface ConversationEventLike {
  readonly type: string;
  readonly seq: number;
  readonly time: number;
  readonly data: unknown;
}





export type ConversationEntryLike =
  | { readonly type: "event"; readonly event: ConversationEventLike }
  | { readonly type: "transient"; readonly event: ConversationEventLike };






export interface ConversationWindowLike {
  readonly entries?: readonly ConversationEntryLike[];
  readonly hasMore?: boolean;
  readonly revision?: number;
}


export interface ConversationSourceLike {
  getSnapshot(): ConversationWindowLike;
  subscribe(listener: () => void): () => void;
}


export type ConversationItem =
  | { readonly kind: "user"; readonly seq: number; readonly text: string }
  




  | {
      readonly kind: "peer";
      readonly seq: number;
      readonly text: string;
      
      readonly senderSessionId: string | null;
    }
  | {
      readonly kind: "assistant";
      readonly seq: number;
      readonly text: string;
      readonly interrupted: boolean;
    }
  | {
      readonly kind: "assistant-streaming";
      readonly seq: number;
      
      readonly attemptId: string;
      readonly text: string;
    }
  | {
      readonly kind: "tool";
      readonly seq: number;
      readonly callId: string;
      readonly toolName: string;
      
      readonly view: ToolviewModel;
      







      readonly dispatch: WorkerDispatchCard | null;
      
      readonly failed: boolean;
      
      readonly settled: boolean;
    };


export interface ConversationTranscript {
  readonly items: readonly ConversationItem[];
  
  readonly hasMore: boolean;
  



  readonly running: boolean;
}


export type ConversationState =
  | { readonly kind: "waiting" }
  | { readonly kind: "unavailable" }
  | { readonly kind: "ready"; readonly transcript: ConversationTranscript };


export interface ConversationStoreState {
  readonly transcripts: ReadonlyMap<string, ConversationState>;
  readonly version: number;
}


function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return null;
  }
  return value as Record<string, unknown>;
}


function textOfContent(content: unknown): string {
  if (!Array.isArray(content)) return "";
  const parts: string[] = [];
  for (const block of content) {
    const record = asRecord(block);
    if (record?.type === "text" && typeof record.text === "string") {
      parts.push(record.text);
    }
  }
  
  return parts.join("\n\n");
}







function toolResultIsError(
  message: unknown,
  data?: Record<string, unknown> | null,
): boolean {
  const record = asRecord(message);
  if (record?.isError === true) return true;
  const first = Array.isArray(record?.content)
    ? asRecord((record.content as unknown[])[0])
    : null;
  if (first?.isError === true) return true;
  return data?.error !== undefined && data.error !== null;
}







function resultCallId(data: Record<string, unknown>): string | null {
  const message = asRecord(data.message);
  const source = asRecord(message?.source);
  if (typeof source?.callId === "string") return source.callId;
  const first = asRecord(
    Array.isArray(message?.content) ? message.content[0] : undefined,
  );
  if (typeof first?.toolCallId === "string") return first.toolCallId;
  return null;
}


function parseToolArguments(raw: unknown): unknown {
  if (typeof raw !== "string" || raw.length === 0) return null;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
}








function toolResultRecord(data: Record<string, unknown>): unknown {
  const meta = asRecord(data.meta);
  if (meta !== null) return meta;
  const message = asRecord(data.message);
  if (message === null || !Array.isArray(message.content)) return null;
  const firstJsonText = (blocks: unknown[]): unknown => {
    for (const block of blocks) {
      const record = asRecord(block);
      if (record === null || record.type !== "text") continue;
      const text = record.text;
      if (typeof text !== "string" || text.length === 0) continue;
      try {
        return JSON.parse(text) as unknown;
      } catch {
        return null; 
      }
    }
    return null;
  };
  for (const block of message.content) {
    const record = asRecord(block);
    if (record === null) continue;
    if (record.type === "tool-result" && Array.isArray(record.content)) {
      const parsed = firstJsonText(record.content);
      if (parsed !== null) return parsed;
      continue;
    }
    if (record.type === "text" && typeof record.text === "string") {
      
      
      const parsed = firstJsonText([record]);
      if (parsed !== null) return parsed;
    }
  }
  return null;
}


function sourceKind(source: unknown): string | null {
  const record = asRecord(source);
  const kind = record?.kind;
  return typeof kind === "string" ? kind : null;
}


function sourceSender(source: unknown): string | null {
  const sender = asRecord(source)?.senderSessionId;
  return typeof sender === "string" && sender.length > 0 ? sender : null;
}

type ToolItem = Extract<ConversationItem, { kind: "tool" }>;
type StreamingItem = Extract<ConversationItem, { kind: "assistant-streaming" }>;









export function reduceConversationWindow(
  window: ConversationWindowLike | null | undefined,
): ConversationTranscript | null {
  if (typeof window !== "object" || window === null) return null;
  const entries = window.entries;
  if (!Array.isArray(entries)) return null;

  const items: ConversationItem[] = [];
  const streaming = new Map<string, StreamingItem>();
  const toolCalls = new Map<string, { item: ToolItem; args: unknown }>();
  const openTurns = new Set<number>();

  for (const entry of entries) {
    const event = entry?.event;
    if (
      event === null ||
      event === undefined ||
      typeof event !== "object" ||
      typeof event.type !== "string" ||
      typeof event.seq !== "number" ||
      !Number.isFinite(event.seq)
    ) {
      continue; 
    }
    const data = asRecord(event.data);

    if (entry.type === "transient") {
      
      const attemptId =
        typeof data?.attemptId === "string" ? data.attemptId : "?";
      const chunk = asRecord(data?.chunk);
      const delta =
        chunk !== null &&
        chunk.type === "text-delta" &&
        typeof chunk.text === "string"
          ? chunk.text
          : "";
      const existing = streaming.get(attemptId);
      if (existing !== undefined) {
        if (delta.length > 0) {
          const updated: StreamingItem = {
            ...existing,
            text: existing.text + delta,
            seq: event.seq,
          };
          streaming.set(attemptId, updated);
          const at = items.indexOf(existing);
          if (at >= 0) items[at] = updated;
        }
      } else {
        const created: StreamingItem = {
          kind: "assistant-streaming",
          seq: event.seq,
          attemptId,
          text: delta,
        };
        streaming.set(attemptId, created);
        items.push(created);
      }
      continue;
    }

    if (entry.type !== "event") continue; 
    switch (event.type) {
      case "user/message": {
        
        if (data === null) continue;
        const kind = sourceKind(data.source);
        if (kind === "user") {
          items.push({
            kind: "user",
            seq: event.seq,
            text: textOfContent(data.content),
          });
          break;
        }
        
        
        if (kind === "agent-message" || kind === "relay") {
          items.push({
            kind: "peer",
            seq: event.seq,
            text: textOfContent(data.content),
            senderSessionId: sourceSender(data.source),
          });
        }
        
        break;
      }
      case "assistant/message": {
        const message = data === null ? null : asRecord(data.message);
        if (message === null) continue; 
        const text = textOfContent(message.content);
        if (text.length === 0) continue; 
        items.push({
          kind: "assistant",
          seq: event.seq,
          text,
          interrupted: data?.interrupted === true,
        });
        break;
      }
      case "tool/call": {
        if (data === null) continue;
        const callId = data.callId;
        const name = data.name;
        if (typeof callId !== "string" || typeof name !== "string") continue;
        const args = parseToolArguments(data.arguments);
        const item: ToolItem = {
          kind: "tool",
          seq: event.seq,
          callId,
          toolName: name,
          view: describeToolview(name, { args, result: null }),
          
          
          dispatch: null,
          failed: false,
          settled: false,
        };
        toolCalls.set(callId, { item, args });
        items.push(item);
        break;
      }
      case "tool/result": {
        if (data === null) continue;
        
        
        
        const callId = resultCallId(data);
        if (callId === null) continue;
        const call = toolCalls.get(callId);
        if (call === undefined) continue; 
        const resultRecord = toolResultRecord(data);
        const updated: ToolItem = {
          ...call.item,
          view: describeToolview(call.item.toolName, {
            args: call.args,
            result: resultRecord,
          }),
          
          
          
          dispatch:
            call.item.toolName === SPAWN_WORKER_TOOL
              ? projectDispatchCard({
                  callId,
                  args: call.args,
                  result: resultRecord,
                })
              : null,
          failed: toolResultIsError(data.message, data),
          settled: true,
        };
        toolCalls.set(callId, { item: updated, args: call.args });
        const at = items.indexOf(call.item);
        if (at >= 0) items[at] = updated;
        break;
      }
      case "turn/start": {
        if (data !== null && typeof data.turn === "number") {
          openTurns.add(data.turn);
        }
        break;
      }
      case "turn/end": {
        if (data !== null && typeof data.turn === "number") {
          openTurns.delete(data.turn);
        }
        break;
      }
      default:
        break; 
    }
  }

  return {
    items,
    hasMore: window.hasMore === true,
    running: openTurns.size > 0 || streaming.size > 0,
  };
}


export interface ConversationStoreBox {
  readonly state: ConversationStoreState;
}

export interface ConversationStore {
  subscribe(listener: () => void): () => void;
  getBox(): ConversationStoreBox;
  




  applyWindow(sessionId: string, window: ConversationWindowLike): void;
  




  markWaiting(sessionId: string): void;
  
  markUnavailable(sessionId: string): void;
  
  stateFor(sessionId: string): ConversationState;
}

export function createConversationStore(): ConversationStore {
  const transcripts = new Map<string, ConversationState>();
  let version = 0;
  let box: ConversationStoreBox = {
    state: { transcripts, version },
  };
  const listeners = new Set<() => void>();

  function emit(next: Map<string, ConversationState>): void {
    version += 1;
    box = { state: { transcripts: next, version } };
    
    
    for (const listener of [...listeners]) {
      try {
        listener();
      } catch {
        
      }
    }
  }

  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getBox() {
      return box;
    },
    applyWindow(sessionId, window) {
      if (typeof sessionId !== "string" || sessionId.length === 0) return;
      const transcript = reduceConversationWindow(window);
      const next = new Map(box.state.transcripts);
      next.set(
        sessionId,
        transcript === null
          ? ({ kind: "unavailable" } as const)
          : ({ kind: "ready", transcript } as const),
      );
      emit(next);
    },
    markWaiting(sessionId) {
      if (typeof sessionId !== "string" || sessionId.length === 0) return;
      
      
      const current = box.state.transcripts.get(sessionId);
      if (current === undefined || current.kind === "waiting") return;
      const next = new Map(box.state.transcripts);
      next.set(sessionId, { kind: "waiting" });
      emit(next);
    },
    markUnavailable(sessionId) {
      if (typeof sessionId !== "string" || sessionId.length === 0) return;
      if (box.state.transcripts.get(sessionId)?.kind === "unavailable") return;
      const next = new Map(box.state.transcripts);
      next.set(sessionId, { kind: "unavailable" });
      emit(next);
    },
    stateFor(sessionId) {
      return (
        box.state.transcripts.get(sessionId) ??
        ({ kind: "waiting" } as const)
      );
    },
  };
}
