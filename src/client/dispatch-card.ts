/**
 * Worker-dispatch card projection (ticket 69 §3.2, C15 holds) — the FROZEN
 * shape ticket 81 renders. Pure data: no React, no DOM, no Cordis; asserted
 * directly by offline tests (S8).
 *
 * PRESENTATION-TIME ONLY: the card is projected from the dispatcher
 * conversation's own tool-call record (the parsed call arguments and
 * structured result), never from a relay or a wake. Replay-safe: the
 * projection is a pure function of the durable record, so a replayed history
 * window yields the identical card.
 *
 * Two record names are accepted. `spawn_worker` is the historical tool whose
 * frozen mapping must not move; `subagent` is the stock host tool that
 * replaced it and whose args/result have different field names. The card is
 * a PROJECTION over both — the stock tool keeps its own host-rendered row,
 * and no custom toolview is registered for it. `subagent_fork` is deliberately
 * NOT projected: a dispatcher surface withholds it (a fork would inherit the
 * dispatcher context `src/core/tools.ts` must keep out of a blank worker), and
 * this card is the dispatcher's worker-spawn surface, not a generic subagent
 * receipt.
 *
 * This module used to live beside the access-ask card family in
 * `approval-cards.ts`. Ticket 174 / ADR-0033 removed that family with the
 * worker access-ask feature; the dispatch card has no dependency on it and
 * survives here on its own.
 */

import { SPAWN_WORKER_TOOL } from "../core/policy/prompts.js";

/** The stock host tool that starts a worker after `spawn_worker` retired. */
export const SUBAGENT_TOOL = "subagent";

/** Frozen gating provenance for a dispatch card. */
export type WorkerDispatchGating =
  | "ungated"
  | "approval-allowed"
  | "approval-refused";

/**
 * The frozen worker-dispatch card shape (design §3.2): `outcome` carries the
 * spawned worker's identity or the refusal reason.
 *
 * Ticket 174 / ADR-0033: `gating` keeps its frozen three-value vocabulary and
 * every record now projects `"ungated"`. The review-posture gate that produced
 * the other two values was removed with the access-ask feature, so the field
 * is retained only as the record contract it always was — no projection
 * invents a gated value.
 */
export interface WorkerDispatchCard {
  readonly cardKind: "worker-dispatch";
  readonly toolCallId: string;
  readonly streamKey: string | null;
  readonly title: string | null;
  /**
   * The stock `subagent` prompt: the worker's task text. Absent on historical
   * `spawn_worker` cards, so their frozen shape is byte-identical.
   */
  readonly task?: string | null;
  /**
   * The stock `subagent` model selection, when the call named one. Absent on
   * historical `spawn_worker` cards.
   */
  readonly model?: string | null;
  readonly outcome:
    | {
        readonly kind: "spawned";
        /**
         * The worker's Session id, when the record carries one: historical
         * `spawn_worker` cards and pre-0.2.2 stock results. Absent on a
         * current stock card, whose result names the child instead.
         */
        readonly workerId?: string;
        /**
         * The stock 0.2.3 native name (the delegation result's `name`): the
         * sibling-unique, model-facing address `list_agents` shows and
         * `send_message`/`interrupt_agent` accept. Absent on historical
         * records. Display only — routing keeps the Session id.
         */
        readonly name?: string;
      }
    | { readonly kind: "refused"; readonly reason: string };
  readonly gating: WorkerDispatchGating;
}

/** One dispatch tool-call record from the conversation window. */
export interface SpawnToolCallRecord {
  readonly callId: string;
  /**
   * The wire tool name the record came from. Omitted means the historical
   * `spawn_worker` tool (the projection's original, only shape).
   */
  readonly toolName?: string;
  /** Parsed raw arguments JSON (any shape — junk possible). */
  readonly args: unknown;
  /** Parsed structured result payload; `null` until the result lands. */
  readonly result: unknown;
}

/** Narrow `value` to a plain object record (arrays are not records here). */
function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return null;
  }
  return value as Record<string, unknown>;
}

function asString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

/**
 * The identity in a stock `subagent` result. 0.2.2-alpha.3 replaced the
 * `subagentId` field with the child's native `name` (the upgrade guide:
 * "Read `name` instead of `subagentId` from delegation tool results");
 * recorded transcripts may still carry the older id. Both are read, name
 * first; the bare field without `kind` stays accepted for historical
 * fixtures. A different `kind` carrying either field is not a success
 * shape. Never invents one: no identity → no card.
 */
function stockSpawnIdentity(
  result: Record<string, unknown>,
): { readonly name?: string; readonly workerId?: string } | null {
  if (result.kind !== undefined && result.kind !== "activation") return null;
  const name = asString(result.name);
  const workerId = asString(result.subagentId);
  if (name === null && workerId === null) return null;
  return {
    ...(name !== null ? { name } : {}),
    ...(workerId !== null ? { workerId } : {}),
  };
}

/**
 * Project a stock `subagent` record. The card's title is the call's
 * `description` (the host label), its task text is `prompt`, and the spawned
 * identity is the native name the stock 0.2.3 result returns (Session id only
 * for a historical pre-name result). There is no stock refusal/outcome
 * vocabulary: a result that does not parse projects no card, never a broken
 * one.
 */
function projectSubagentCard(
  record: SpawnToolCallRecord,
  result: Record<string, unknown>,
): WorkerDispatchCard | null {
  const identity = stockSpawnIdentity(result);
  if (identity === null) return null; // unparseable result: no card
  const args = asRecord(record.args);
  return {
    cardKind: "worker-dispatch",
    toolCallId: record.callId,
    streamKey: null,
    title: asString(args?.description),
    task: asString(args?.prompt),
    model: asString(args?.model),
    outcome: { kind: "spawned", ...identity },
    gating: "ungated",
  };
}

/**
 * Project one dispatch tool-call record into the frozen dispatch card, or
 * `null` when no card may honestly render yet: an UNSETTLED call (no result —
 * the tool row's own running state is the pending presentation), a foreign
 * tool name, or a record too malformed to name a spawn (never a fabricated
 * card). Pure in the record → replay-safe by construction.
 */
export function projectDispatchCard(
  record: SpawnToolCallRecord,
): WorkerDispatchCard | null {
  const result = asRecord(record.result);
  if (result === null) return null; // unsettled: no outcome to present

  // Stock `subagent`: separate args/result vocabulary, success only.
  if (record.toolName === SUBAGENT_TOOL) {
    return projectSubagentCard(record, result);
  }
  // Historical `spawn_worker` (the default when a record names no tool).
  if ((record.toolName ?? SPAWN_WORKER_TOOL) !== SPAWN_WORKER_TOOL) return null;

  const args = asRecord(record.args);
  let outcome: WorkerDispatchCard["outcome"];
  const ok = result.ok;
  if (ok === true) {
    const workerId = asString(result.worker_id);
    if (workerId === null) return null; // malformed success: no card
    outcome = { kind: "spawned", workerId };
  } else if (ok === false) {
    outcome = {
      kind: "refused",
      reason: asString(result.reason) ?? "failed",
    };
  } else {
    return null; // no readable result shape: the generic row covers it
  }

  return {
    cardKind: "worker-dispatch",
    toolCallId: record.callId,
    streamKey: asString(result.stream_key) ?? asString(args?.stream_key),
    title: asString(result.title) ?? asString(args?.title),
    outcome,
    gating: "ungated",
  };
}
