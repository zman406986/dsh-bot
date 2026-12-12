import type { ModelRoute, WorkerRecord, WorkerStatus } from "./types.js";
import type { SummonModelDefaults } from "./session-model-defaults.js";
import type { TodoExternalOrigin } from "./todo-reconciler.js";
import type { PolicyLanguage, StopVerb } from "./policy/prompts.js";

/**
 * Minimum-to-reconstruct durable marker (ADR-0006).
 * Written at spawn through the host's session/storage facility; never a
 * second transcript DB. Carries only what a post-restart roster rebuild
 * needs — the worker report itself stays in dsh's transcript.
 */
export interface DurableWorkerMarker {
  readonly workerId: string;
  /** Native stock execution identity; absent on legacy rows. */
  readonly runId?: string;
  readonly parentSessionId: string;
  readonly streamKey: string;
  readonly title: string;
  /** Status snapshot at write time. Live statuses become unknown-state on rebuild. */
  readonly status: WorkerStatus;
  /** Transcript pointer (child session id), when the host has one. */
  readonly transcriptRef: string | null;
  readonly todoId: string | null;
  /**
   * Delivery redrive attempts spent before the restart (ticket 58, D-5).
   * Optional because markers written before that ticket exist in live stores;
   * a missing value reads as 0. Persisting it is what makes the bound a
   * lifetime budget rather than a per-boot one.
   */
  readonly redriveAttempts?: number;
  /** Delivery ack. Absent = legacy row (pre-fix) → grandfathered as presented at rebuild.
   *  false = settled, delivery still owed. true = durably acked tombstone. */
  readonly delivered?: boolean;
  /**
   * External intake provenance (ticket 113). Optional because markers
   * written before the inbox exist; a restored marker re-creates the ledger
   * item with this origin so delivery routing and re-presentation dedupe
   * still recognize the job.
   */
  readonly external?: TodoExternalOrigin;
  /**
   * S3: one prior run's still-undelivered obligation, carried on the same row
   * because marker rows are keyed by workerId and a continuation overwrites
   * the previous run's row. Omitted when there is no previous run, or when its
   * todo was already delivered or cancelled. One slot only: an older owed
   * obligation outranks a newer one, and the newer one is surfaced through the
   * continuation notice instead of being silently dropped.
   */
  readonly prior?: DurablePriorObligation;
  readonly startedAtMs: number;
  readonly updatedAtMs: number;
}

/** Fields a rebuild needs to restore a prior run's undelivered obligation. */
export interface DurablePriorObligation {
  /** Native stock execution identity of the prior run; absent on legacy rows. */
  readonly runId?: string;
  readonly todoId: string;
  readonly title: string;
  /** true = durably acknowledged after the continuation; no obligation then. */
  readonly delivered: boolean;
  /** Terminal status the prior run settled with. */
  readonly status: WorkerStatus;
  readonly streamKey: string;
  readonly transcriptRef: string | null;
  readonly redriveAttempts?: number;
  /** Inbox intake provenance, so the restored item keeps delivery routing. */
  readonly external?: TodoExternalOrigin;
  readonly startedAtMs: number;
}

/**
 * Ticket 130: the durable dispatcher identity — one row per session this
 * plugin spawned as a dispatcher peer. The row carries nothing but the
 * session id (which is also the table key): its PRESENCE is the whole fact.
 *
 * It exists because a spawned dispatcher's only other signal is the in-memory
 * lifecycle registry, which dies with the process. With this row, a
 * cold-resumed child is re-activated as a dispatcher instead of degrading to
 * a plain subagent.
 *
 * Rows are never deleted: deactivation also runs on plugin unload, so a
 * delete there would wipe every mark at each restart. The table grows, and
 * that is accepted.
 */
export interface DurableDispatcherMark {
  readonly sessionId: string;
  /**
   * Ticket 138: the session that spawned this dispatcher. Present on rows
   * written from 138 on; absent on rows written before it (accepted window —
   * such a row still answers "this is not a phantom", it just cannot be
   * cold-resumed from a send, because the host's `sendMessage` needs the
   * exact live parent Agent as sender).
   *
   * Nothing else is derived from it: it is the sender for the resume call,
   * never a permission.
   */
  readonly parentSessionId?: string;
  /**
   * Ticket 141: which generation of dispatcher this session is — a
   * user-started dispatcher is generation 1, and each spawn adds one. Present
   * on rows written from 141 on; absent on earlier rows, which activate as
   * generation 2 (every mark row we ever wrote came from a spawn).
   *
   * It rides this row rather than a new table for the ticket-130 reason: the
   * identity is already durable here, so a cold-resumed child keeps the number
   * it was spawned with. Optional, so no DOMAIN_VERSION bump — pre-141 rows
   * stay readable.
   */
  readonly generation?: number;
  /**
   * Ticket 285 (plan §1.6, Task 10): the default model route this team leader
   * was given for every worker it later spawns
   * (`spawn_dispatcher.worker_model`). Present on rows written from 285 on;
   * absent on earlier rows, which restore
   * no default and let workers inherit the leader's own route — safe
   * degradation. Carried on the same row for the ticket-130 reason: identity is
   * already durable here, so a cold-resumed leader keeps the default it was
   * summoned with. Optional, so no DOMAIN_VERSION bump.
   */
  readonly workerModel?: ModelRoute;
  /**
   * Round C finding 4 / ADR-0042: the FACE this dispatcher's standing policy
   * was assembled with — the language and the resolved stop verb.
   *
   * The policy is one user/message with exact bytes, and ADR-0005's "fixed for
   * this session's lifetime" only held per PROCESS: a locale change or an
   * upgrade that flips the stop verb, plus a restart, made the probe judge the
   * restored block absent and inject a second one on top of it. Pinning the
   * face on this row lets the next process assemble the SAME bytes, so the
   * probe matches and nothing is stacked. Absent on rows written before this
   * change; such a session is recognised by its policy heading instead.
   *
   * Optional, so no DOMAIN_VERSION bump (the schema preserves unknown fields).
   */
  readonly policyFace?: DispatcherPolicyFace;
}

/**
 * Round C finding 4 / ADR-0042: one session's standing-policy face, pinned on
 * its durable dispatcher mark at activation. `stopVerb` is the resolved stop
 * tool the policy text names (`stopVerbs` in the lifecycle).
 */
export interface DispatcherPolicyFace {
  readonly language: PolicyLanguage;
  readonly stopVerb: StopVerb;
}

/**
 * Ticket 140 review fix: the three answers a SYNCHRONOUS mark peek can give.
 * See {@link DurabilityPort.peekDispatcherMark}.
 */
export type DurableDispatcherMarkAnswer =
  | { readonly kind: "dispatcher"; readonly mark: DurableDispatcherMark }
  | { readonly kind: "not-dispatcher" }
  | { readonly kind: "unknown" };

/**
 * Ticket 142 (owner ruling 2026-10-22 — the CHILDREN half of "bots should be
 * wake-able"): the durable wake identity of a WORKER session — one row per
 * child this plugin spawned as a worker, keyed by the worker id (which IS the
 * child session id).
 *
 * The row is deliberately separate from {@link DurableWorkerMarker}: the
 * marker is an OBLIGATION record (it exists while delivery may still be owed,
 * and is deleted on abort or hold release), while this row answers "is this
 * id a worker we spawned, and who spawned it?" — the two facts a send needs
 * to wake a dormant worker. Rows are deleted when the worker becomes terminal
 * or is abandoned: a finished worker must never be resurrected (ticket 04).
 */
export interface DurableWorkerSession {
  readonly sessionId: string;
  /** Native stock execution identity; absent on legacy rows. */
  readonly runId?: string;
  /**
   * The dispatcher session that spawned this worker — the sender a cold
   * resume needs. Unlike the dispatcher mark's optional field, this is
   * REQUIRED: a row without a spawner could not be resumed, so the schema
   * rejects it rather than reading it as "no parent".
   */
  readonly parentSessionId: string;
}

/**
 * Host-backed durable store for worker markers.
 * The dsh adapter implements this over `ctx.storageDomain` (ticket 09);
 * tests use {@link createInMemoryDurability} and discard the core between
 * simulated restarts. Core must not invent its own transcript database.
 */
export interface DurabilityPort {
  /** Write (upsert) one marker. Resolve only once the write is durable. */
  writeWorkerMarker(marker: DurableWorkerMarker): void | Promise<void>;
  /** Markers for one parent session, in any order. */
  readWorkerMarkers(
    parentSessionId: string,
  ): readonly DurableWorkerMarker[] | Promise<readonly DurableWorkerMarker[]>;
  /**
   * Ticket 198: every marker in the store, any order. The first restart
   * rebuild reads this ONCE to seed the process-local todo id sequence past
   * ids a sibling dispatcher's not-yet-rebuilt marker still owns — recovery
   * is lazy and parent-scoped, so nothing else carries that knowledge before
   * the sibling activates. Optional like the other list seams: a store that
   * omits it keeps the pre-198 behaviour, where the restore-time relink is
   * the safety net instead.
   */
  listWorkerMarkers?():
    | readonly DurableWorkerMarker[]
    | Promise<readonly DurableWorkerMarker[]>;
  /** Drop a marker once its obligation is closed (delivered or aborted). */
  deleteWorkerMarker(workerId: string): void | Promise<void>;
  /**
   * Ticket 130: record that this session was spawned as a dispatcher peer.
   * Written once, after the spawn resolved; never deleted (deactivation also
   * runs on plugin unload, so a delete would wipe the mark at every restart).
   *
   * Optional so stores and test doubles written before this ticket keep
   * compiling; a store that omits it simply has no durable dispatcher
   * identity, which is the pre-130 behaviour.
   */
  writeDispatcherMark?(mark: DurableDispatcherMark): void | Promise<void>;
  /**
   * Ticket 130: the mark for one session, or undefined when it was never
   * spawned as a dispatcher. Optional for the same reason as the write.
   */
  readDispatcherMark?(
    sessionId: string,
  ):
    | DurableDispatcherMark
    | undefined
    | Promise<DurableDispatcherMark | undefined>;
  /**
   * Ticket 138: every mark in the table, any order. The adapter reads this
   * ONCE per activation to warm its synchronous "is this target durably
   * known?" set — the peer fence is synchronous and cannot await a store
   * read, so the mark table is mirrored in memory. Optional for the same
   * reason as the two seams above.
   */
  listDispatcherMarks?():
    | readonly DurableDispatcherMark[]
    | Promise<readonly DurableDispatcherMark[]>;
  /**
   * Ticket 140 review fix: a SYNCHRONOUS, single-row read of the mark table
   * that never opens the store. Three answers, because two are not enough:
   *
   * - `"dispatcher"` — the row is right there;
   * - `"not-dispatcher"` — the table is open and holds no row for this id, so
   *   the absence is a real answer;
   * - `"unknown"` — the store has not been opened yet (its open is async), so
   *   absence proves nothing.
   *
   * The projection unit's `init` is synchronous and must not cache a
   * definitive "not a dispatcher" it cannot support, so it needs exactly this
   * distinction. Optional like the other mark seams: a store that omits it
   * answers `"unknown"` from the caller's point of view until it reports
   * `"not-dispatcher"` some other way.
   */
  peekDispatcherMark?(sessionId: string): DurableDispatcherMarkAnswer;
  /**
   * Ticket 142 (owner ruling 2026-10-22 — children half): record that this
   * worker id is a live worker session this plugin spawned, and which
   * dispatcher spawned it. Written once at spawn; dropped on settle, abort,
   * or hold release.
   *
   * Optional so stores and test doubles written before this ticket keep
   * compiling; a store that omits it simply has no durable worker wake
   * identity, which is the pre-142 behaviour.
   */
  writeWorkerSession?(session: DurableWorkerSession): void | Promise<void>;
  /** Ticket 142: the row for one worker id, or undefined. */
  readWorkerSession?(
    workerId: string,
  ): DurableWorkerSession | undefined | Promise<DurableWorkerSession | undefined>;
  /** Ticket 142: drop the row once the worker is terminal or abandoned. */
  deleteWorkerSession?(workerId: string): void | Promise<void>;
  /**
   * Ticket 142: every row, any order. Read ONCE per dispatcher activation to
   * warm the adapter's synchronous mirror — the steer/message fence is
   * synchronous and cannot await a store read.
   */
  listWorkerSessions?():
    | readonly DurableWorkerSession[]
    | Promise<readonly DurableWorkerSession[]>;
  /**
   * ADR-0038: the human's per-session summon-model defaults (which route a
   * summon from this session uses when it names none). Keyed by session id;
   * one row per session carries both classes. Absence means "no override" —
   * the config/effective host behavior applies.
   *
   * Step 3: the same row also carries `pendingNotice`, the net route change
   * the agent has not been told yet, so one put stores the sets and their
   * queued announcement atomically.
   *
   * Optional so stores and test doubles written before the menu keep
   * compiling; a store that omits it keeps today's inheritance behavior and
   * the menu can still be read (defaults only, no stored selection).
   */
  readSessionModelDefaults?(
    sessionId: string,
  ):
    | SummonModelDefaults
    | undefined
    | Promise<SummonModelDefaults | undefined>;
  /** ADR-0038: upsert one session's overrides (an empty object clears it). */
  writeSessionModelDefaults?(
    sessionId: string,
    defaults: SummonModelDefaults,
  ): void | Promise<void>;
}

/**
 * A live marker that cannot be reconstructed after a restart.
 * Reported honestly: never replayed, never resumed, never invented.
 * Ticket 59 (register B-1): it keeps its stream key occupied until it is
 * released — `releaseUnknownStateHold`, which the plugin's restart sweep
 * calls when no live child remains.
 * `transcriptRef` falls back to the worker id (child session id) so the
 * dispatcher can still point the user at the transcript.
 */
export interface UnknownStateWorker {
  readonly workerId: string;
  /** Retained native execution identity, not evidence that the run is live. */
  readonly runId?: string;
  readonly parentSessionId: string;
  readonly streamKey: string;
  readonly title: string;
  /** Status the marker last snapshotted — always a live status. */
  readonly lastKnownStatus: WorkerStatus;
  readonly transcriptRef: string | null;
  readonly todoId: string | null;
  /**
   * Delivery redrive attempts spent before the restart (ticket 58, D-5),
   * carried off the marker so reclaiming the worker continues the same
   * lifetime budget instead of restarting it. Optional — a marker written
   * before this field exists reads as 0.
   */
  readonly redriveAttempts?: number;
  /**
   * External intake provenance carried off the marker (ticket 113). The hold
   * is the only copy of the marker between rebuild and reclaim, so dropping
   * it here would make a reclaimed inbox job lose its delivery routing and
   * become re-presentable as a duplicate. Optional because markers written
   * before the inbox exist.
   */
  readonly external?: TodoExternalOrigin;
}

/** What a rebuild-from-markers pass restored or refused to invent. */
export interface RebuildReport {
  /** Terminal workers restored onto the roster (delivery may still be owed). */
  readonly restored: readonly WorkerRecord[];
  /**
   * Live markers left as unknown-state. Ticket 59 (register B-1): each still
   * **holds its stream key** until the dispatcher resolves it — the key is not
   * free, because the worker may still be alive and we hold no interrupt
   * handle for it.
   */
  readonly unknownState: readonly UnknownStateWorker[];
}

/**
 * Project a roster record onto its durable marker.
 * `external` stamps the linked todo's intake provenance when the caller
 * knows it (ticket 113) — the core passes the ledger item's origin so a
 * rebuild can re-create the inbox link.
 * `delivered` (auto-continue fix, Decision 1) is ALWAYS emitted: false = a
 * settled result still owed, true = the durably acked tombstone. Absence of
 * the field is reserved for legacy (pre-fix) rows, so it stays a reliable
 * grandfather discriminator at rebuild.
 */
export function toDurableMarker(
  record: WorkerRecord,
  external?: TodoExternalOrigin | null,
  delivered = false,
  prior?: DurablePriorObligation,
): DurableWorkerMarker {
  return {
    workerId: record.workerId,
    ...(record.runId !== undefined ? { runId: record.runId } : {}),
    parentSessionId: record.parentSessionId,
    streamKey: record.streamKey,
    title: record.title,
    status: record.status,
    transcriptRef: record.transcriptRef,
    todoId: record.todoId,
    redriveAttempts: record.redriveAttempts,
    delivered,
    ...(external ? { external } : {}),
    ...(prior !== undefined ? { prior } : {}),
    startedAtMs: record.startedAtMs,
    updatedAtMs: Date.now(),
  };
}

/**
 * In-memory marker store that outlives a Multitask instance.
 * Tests hold this across a simulated restart and pass only this store
 * into the rebuilt core (ADR-0006: rebuild from persisted state only).
 */
export interface InMemoryDurability
  extends DurabilityPort {
  /** Direct map for assertions. Keyed by workerId. */
  readonly markers: Map<string, DurableWorkerMarker>;
  /** Ticket 130: dispatcher identity marks, keyed by session id. */
  readonly dispatcherMarks: Map<string, DurableDispatcherMark>;
  /** Ticket 142: worker wake identity rows, keyed by worker id. */
  readonly workerSessions: Map<string, DurableWorkerSession>;
  /** ADR-0038: per-session summon-model defaults, keyed by session id. */
  readonly sessionModelDefaults: Map<string, SummonModelDefaults>;
}

export function createInMemoryDurability(): InMemoryDurability {
  const markers = new Map<string, DurableWorkerMarker>();
  // Ticket 130: same store again; the mark's presence is the whole fact.
  const dispatcherMarks = new Map<string, DurableDispatcherMark>();
  // Ticket 142: worker wake identity, same store, its own table.
  const workerSessions = new Map<string, DurableWorkerSession>();
  // ADR-0038: the human's per-session summon-model overrides, same store.
  const sessionModelDefaults = new Map<string, SummonModelDefaults>();
  return {
    markers,
    dispatcherMarks,
    workerSessions,
    sessionModelDefaults,
    writeWorkerMarker(marker: DurableWorkerMarker): void {
      markers.set(marker.workerId, { ...marker });
    },
    readWorkerMarkers(
      parentSessionId: string,
    ): readonly DurableWorkerMarker[] {
      return [...markers.values()].filter(
        (marker) => marker.parentSessionId === parentSessionId,
      );
    },
    listWorkerMarkers(): readonly DurableWorkerMarker[] {
      return [...markers.values()];
    },
    deleteWorkerMarker(workerId: string): void {
      markers.delete(workerId);
    },
    writeDispatcherMark(mark: DurableDispatcherMark): void {
      dispatcherMarks.set(mark.sessionId, { ...mark });
    },
    readDispatcherMark(sessionId: string): DurableDispatcherMark | undefined {
      return dispatcherMarks.get(sessionId);
    },
    listDispatcherMarks(): readonly DurableDispatcherMark[] {
      return [...dispatcherMarks.values()];
    },
    // Ticket 140 polish: same synchronous three-answer peek as the storage
    // domain store (durable-marker.ts). This map is always "open", so the
    // answer is never `"unknown"` — absence here is a real "no".
    peekDispatcherMark(sessionId: string): DurableDispatcherMarkAnswer {
      const mark = dispatcherMarks.get(sessionId);
      return mark === undefined
        ? { kind: "not-dispatcher" }
        : { kind: "dispatcher", mark };
    },
    writeWorkerSession(session: DurableWorkerSession): void {
      workerSessions.set(session.sessionId, { ...session });
    },
    readWorkerSession(workerId: string): DurableWorkerSession | undefined {
      return workerSessions.get(workerId);
    },
    deleteWorkerSession(workerId: string): void {
      workerSessions.delete(workerId);
    },
    listWorkerSessions(): readonly DurableWorkerSession[] {
      return [...workerSessions.values()];
    },
    // ADR-0038: the per-session summon-model defaults, in the same in-memory
    // shape the storage domain store keeps.
    readSessionModelDefaults(sessionId: string): SummonModelDefaults | undefined {
      const row = sessionModelDefaults.get(sessionId);
      return row === undefined ? undefined : { ...row };
    },
    writeSessionModelDefaults(
      sessionId: string,
      defaults: SummonModelDefaults,
    ): void {
      sessionModelDefaults.set(sessionId, { ...defaults });
    },
  };
}
