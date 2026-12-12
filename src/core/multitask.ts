import type { DshHost } from "./dsh-host.js";
import {
  isTerminalStatus,
  type AdoptSpawnedWorkerRequest,
  type SettledEvent,
  type SpawnRequest,
  type SpawnResult,
  type SteerResult,
  type StopResult,
  type UndeliveredSteerCorrection,
  type WorkerRecord,
  type WorkerStatus,
  type WorkerSummary,
} from "./types.js";
import {
  createSteerQueue,
  type SteerQueue,
  wrapParentCorrection,
} from "./steer-queue.js";
import {
  createWakeBus,
  type WakeBus,
  type WakeBusDegradedInfo,
  type WakeEvent,
} from "./wake-bus.js";
import {
  createPeerInbox,
  type PeerInbox,
  type PeerInboxOptions,
} from "./peer-inbox.js";
import type { PeerEnvelope, PeerSendAck } from "./peer-types.js";
import {
  effectivePeerPriority,
  toPeerNotice,
} from "./peer-types.js";
import { applyEvent, type WorkerEvent } from "./worker-fsm.js";
import { workerNameFromStock } from "./worker-identity.js";
import {
  MAX_DELIVERY_REDRIVES,
  createTodoLedger,
  reconcileTodos,
  type CreateTodoInput,
  type ReconcileReport,
  type TodoExternalOrigin,
  type TodoItem,
  type TodoLedger,
} from "./todo-reconciler.js";
import {
  toDurableMarker,
  type DurablePriorObligation,
  type DurableWorkerMarker,
  type DurabilityPort,
  type RebuildReport,
  type UnknownStateWorker,
} from "./durability.js";
import { clampReport } from "./report-clamp.js";
import type { ContinuationNotice } from "./continuation-notice.js";
import {
  createSettleRecords,
  resolveAwaitTarget,
  validateAwaitTimeout,
  type AwaitWorkerHooks,
  type AwaitReleasedReason,
  type AwaitWorkerOutcome,
  type AwaitWorkerRefusal,
  type SettleRecord,
  type SettleRecords,
} from "./settle-records.js";

/** A drained wake plus the reconcile report for that wake. */
export interface DrainedWake {
  readonly wake: WakeEvent;
  readonly reconcile: ReconcileReport;
}

/**
 * Ticket 113: one inbox-origin job resolution fired through the
 * `onInboxJobResolved` hook. The core decides WHEN (terminal paths and
 * delivery); the hook implementation owns HOW (the plugin writes the job
 * dir files — the core never touches the filesystem).
 */
export type InboxJobResolution =
  | {
      /** Worker completed and the result was delivered to the user. */
      readonly kind: "replied";
      readonly todoId: string;
      readonly sessionId: string;
      readonly jobId: string;
      readonly jobDir: string;
      /** The delivered text; non-empty reply.md is the completion signal. */
      readonly replyText: string;
    }
  | {
      /** Worker errored (fires from the settle path, delivery or not). */
      readonly kind: "failed";
      readonly todoId: string;
      readonly sessionId: string;
      readonly jobId: string;
      readonly jobDir: string;
      readonly error: string;
    }
  | {
      /** Worker aborted (stop command or an abort-shaped settle). */
      readonly kind: "cancelled";
      readonly todoId: string;
      readonly sessionId: string;
      readonly jobId: string;
      readonly jobDir: string;
      readonly reason: string;
    };

/** Input to {@link Multitask.enqueueExternalJob} (ticket 113). */
export interface EnqueueExternalJobInput {
  readonly sessionId: string;
  readonly jobId: string;
  readonly jobDir: string;
  /** The job's resolved prompt (prompt.md over entry.text, adapter-side). */
  readonly promptText: string;
  /** Ledger title; defaults to a short inbox-flavored line. */
  readonly title?: string;
}

/** Result of {@link Multitask.enqueueExternalJob} (ticket 113). */
export type EnqueueExternalJobResult =
  | { readonly ok: true; readonly todoId: string }
  | { readonly ok: false; readonly reason: "duplicate-job" };

/**
 * Why an unknown-state hold release did or did not happen. `not-held` is the
 * ordinary "this id holds no stream" answer; `hold-release-failed` is a real
 * store failure and deliberately distinct — reporting it as an unknown worker
 * would hide that the hold (and its stream key) is still occupied.
 */
export type UnknownStateReleaseOutcome =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly reason:
        | "not-held"
        | "hold-release-failed"
        | "prior-obligation-owed";
      readonly detail: string;
    };

/**
 * One unknown-state hold a restart sweep visited, with the exact outcome the
 * single-release call returned for it. The stream key rides along so an
 * activation log can say which stream is still occupied after a failed drop
 * without re-listing the holds.
 */
export interface UnknownStateHoldSweepEntry {
  readonly workerId: string;
  readonly streamKey: string;
  readonly outcome: UnknownStateReleaseOutcome;
}

/**
 * What one delivery-redrive pass did (ticket 58, register D-5).
 * `redriven` items were re-offered to the dispatcher; `lost` items hit the
 * bound and are now terminal. Both are empty when nothing was owed — which is
 * the common case, and must stay cheap.
 */
export interface RedriveReport {
  readonly redriven: readonly TodoItem[];
  readonly lost: readonly TodoItem[];
}

/**
 * Ticket 108: wake-bus coalescing knobs (window size plus the clock and
 * scheduler seams).
 */
export interface MultitaskWakeOptions {
  /**
   * Idle-side coalescing window in ms. Default 0 = immediate delivery
   * (pre-108 semantics, unchanged). When >0, idle background/peer enqueues
   * share one per-session drain per window. A reader is consulted at every
   * use (round C item 1(c)), so the plugin can pass the live Config switch.
   */
  readonly coalesceWindowMs?: number | (() => number);
  /** Injectable one-shot scheduler for tests. Returns a cancel function. */
  readonly schedule?: (fn: () => void, ms: number) => () => void;
  /** Consecutive coalesced-drain failures before degraded immediate mode. */
  readonly coalesceFailBudget?: number;
  /**
   * Called once when the bus degrades to immediate mode. Observer code: a
   * throw is swallowed, and a returned promise (accepted by the `void` return
   * type) is observed — telemetry can never break the bus.
   */
  readonly onDegraded?: (info: WakeBusDegradedInfo) => void;
}

/**
 * Ticket 115: await-waiter knobs (clock and scheduler seams).
 */
export interface MultitaskAwaitOptions {
  /** Injectable clock for tests. */
  readonly now?: () => number;
  /** Injectable one-shot scheduler for tests. Returns a cancel function. */
  readonly schedule?: (fn: () => void, ms: number) => () => void;
}

/**
 * Step-boundary steer delivery knobs.
 *
 * A failed `sendMessage` leaves the correction parked (it was peeked, not
 * popped) and the worker in `steering`. The next step boundary retries it, but
 * a worker that has gone idle emits no further boundary — so the core also
 * schedules a small bounded retry of its own. Bounded on purpose: a dead host
 * seam must not become an endless timer loop, and the next boundary still
 * retries after the bound is spent.
 */
export interface MultitaskSteerOptions {
  /** Delay before one retry attempt, in ms. Default 100. */
  readonly retryDelayMs?: number;
  /** Retry attempts per failure burst. Default 2 (the next boundary still retries). */
  readonly maxRetries?: number;
  /** Injectable one-shot scheduler for tests. Returns a cancel function. */
  readonly schedule?: (fn: () => void, ms: number) => () => void;
}

/** Optional ports the multitask core depends on beyond the host. */
export interface MultitaskOptions {
  /**
   * Durable marker store (ADR-0006). Omit for pure in-memory operation
   * (existing unit tests). When present, the core writes a minimum
   * marker at spawn, updates it on settle, and can rebuild after a restart.
   */
  readonly durability?: DurabilityPort;
  /** Wake-bus coalescing configuration (ticket 108; window, test seams). */
  readonly wake?: MultitaskWakeOptions;
  /** Peer inbox knobs (ticket 14). */
  readonly peer?: PeerInboxOptions;
  /**
   * Roster-change observer (tickets 21 + 27). Fired after every
   * roster-affecting mutation — spawn, accepted FSM transition
   * (turn/steer/abort/settle), durability restore, todo reconcile, and a
   * todo flipping to delivered (the delivered flag) — with the affected
   * parent session id. Fire-and-forget: observer errors are swallowed so
   * telemetry can never break core flow. An async observer is accepted too;
   * its rejection is swallowed for the same reason. The observer only READS
   * the core back to project a snapshot; the core keeps no snapshot state (no
   * second store) and no presence state (design-17 §5 conflict 8: presence is
   * a projection of existing truth).
   */
  readonly onRosterChanged?: (
    parentSessionId: string,
  ) => void | Promise<void>;
  /**
   * Redrives allowed before an undelivered obligation escalates to `lost`
   * (ticket 58, D-5). Defaults to {@link MAX_DELIVERY_REDRIVES}. Exposed so
   * tests can reach the bound in one step instead of looping the whole loop.
   */
  readonly maxRedrives?: number;
  /**
   * Ticket 70 §2: liveness check consulted by `sendPeer` for the TARGET
   * session id before accept. When it returns false the send is refused with
   * `unknown-target` (the shipped lazy-inbox used to silently ack a send to
   * a nonexistent session into a phantom inbox — this is the deliberate,
   * design-recorded behavior change for sloppy senders). Absent callback
   * keeps the current behavior: the core stays host-agnostic, the plugin
   * wires `lifecycle.isDispatcherSession`. Offline-testable both ways.
   */
  readonly isLiveDispatcherSession?: (sessionId: string) => boolean;
  /**
   * Ticket 138 (owner ruling 2026-10-22: "bots should be wake-able, both
   * dispatchers and children"): the DURABLE half of the same question. True
   * when the session carries our own `dispatcher_sessions` mark — i.e. this
   * plugin spawned it as a dispatcher in an earlier process. A marked target
   * that is not live is not a phantom: it is a spawned dispatcher the host
   * has not cold-resumed yet, so the send is ACCEPTED and the wake path
   * resumes it (the adapter's `requestDispatcherWakeup`). A target with no
   * mark keeps ticket 70 §2's `unknown-target` refusal — the fence is intact.
   *
   * Synchronous by design: the peer fence is synchronous and must not await
   * a store read. The adapter keeps a warm in-memory set of marks.
   */
  readonly isDurablyMarkedDispatcher?: (sessionId: string) => boolean;
  /**
   * The ONE dispatcher visibility predicate (roster + `message_agent`).
   * Wired by the plugin to `canSeeDispatcherPeer` over the host's dispatcher
   * parent and live session header cwd. `sendPeer` refuses a target it hides
   * with the existing `unknown-target` shape, and `peerRosterFor` filters
   * through the same method — there is deliberately no second filter.
   *
   * Absent keeps the shipped behavior (every peer visible), so core unit
   * tests and stub hosts stay host-agnostic.
   */
  readonly canSeePeer?: (fromSessionId: string, toSessionId: string) => boolean;
  /**
   * Ticket 142 (owner ruling 2026-10-22 — the CHILDREN half): the durable
   * wake identity of a worker this plugin spawned, read synchronously from
   * the adapter's mirror of the `worker_sessions` table. Present means "this
   * id is a worker we spawned and it has a spawner we can resume from".
   *
   * A marked id that is NOT on the live roster is not unknown: it is a
   * dormant worker, so `steerWorker` accepts the correction and the host's
   * `wakeDormantWorker` cold-resumes it. An id with no row (or a store with
   * no such table) keeps the shipped `unknown-worker` refusal — ticket 70's
   * fence is untouched.
   *
   * Synchronous for the same reason as the dispatcher port: the fence must
   * not await a store read.
   */
  readonly findDurableWorker?: (
    workerId: string,
  ) => { readonly parentSessionId: string } | undefined;
  /**
   * Ticket 113: fired when an inbox-origin obligation reaches a terminal
   * outcome — `replied` (worker settled AND the result was delivered via
   * `markDelivered`), `failed` (worker error, delivery or not), or
   * `cancelled` (abort, delivery or not). The hook is injected like
   * `onRosterChanged` so the core never touches the filesystem; a throwing
   * hook is swallowed — it must never break the settle path. It may return a
   * promise (the plugin's fs write is async); a rejection is swallowed the
   * same way. The plugin's implementation writes `reply.md`/`status.json`
   * atomically and surfaces its own write failures honestly.
   */
  readonly onInboxJobResolved?: (
    resolution: InboxJobResolution,
  ) => void | Promise<void>;
  /** Await-waiter configuration (ticket 115; test seams). */
  readonly awaits?: MultitaskAwaitOptions;
  /** Step-boundary steer delivery configuration (bounded failed-send retry). */
  readonly steer?: MultitaskSteerOptions;
  /**
   * Ticket 115: adapter-side liveness probe for await timeouts, wired to
   * `ctx.agents.get(id) !== undefined`. It is checked ONCE, at timeout, when
   * no settle record exists — never on a timer. False means the worker's
   * agent is gone with no recorded result: the wait reports `gone`.
   */
  readonly isAgentAlive?: (workerId: string) => boolean;
}

/**
 * Public multitask-core surface.
 * Status changes flow through the pure worker FSM (see worker-fsm.ts);
 * illegal transitions are ignored rather than thrown.
 */
export interface Multitask {
  /**
   * Spawn a worker through the host and put it on the live roster.
   * Refused when the stream key already has a live (non-terminal) worker —
   * one stream has one worker. A terminal worker frees the stream key.
   * When `todoId` is set, the worker is structurally linked to that ledger
   * item (ADR-0007). The ledger itself is never sent into the worker.
   */
  spawnWorker(request: SpawnRequest): Promise<SpawnResult>;
  /**
   * Stop a worker for good. Interrupts through the host, clears any parked
   * steer, and leaves the worker aborted so a later settle is dropped (no
   * delivery, no wake, no revival). Closes any linked todo as cancelled.
   * The stop path never sends a user-facing message; the caller receives a
   * plain confirmation result.
   * Refused without interrupting when the worker has already settled — the
   * refusal notes the worker may already be done, and any completion already
   * delivered through the normal settle path stays delivered.
   */
  abortWorker(workerId: string): Promise<StopResult>;
  /**
   * Park a steer for a live worker and interrupt its current step.
   * Single-slot last-wins: a newer steer replaces any undelivered one.
   * Refused (and never recreates a worker) when the worker is not live mid-work.
   *
   * Ticket 142 (owner ruling 2026-10-22 — children half): the one exception is
   * a worker the adapter reports through `findDurableWorker` as a session this
   * plugin spawned whose spawner is known. Such a worker is not unknown, so
   * the correction is ACCEPTED and handed to `host.wakeDormantWorker`, which
   * cold-resumes the session and delivers it as its next steer. An id with no
   * durable row keeps the shipped `unknown-worker` refusal.
   */
  steerWorker(workerId: string, message: string): Promise<SteerResult>;
  /**
   * Ticket 142: re-adopt a worker the host just brought back from the dormant
   * state (a cold resume announced on `agent/created`). The adapter calls this
   * once, after it has registered the worker and composed the child, with the
   * id and the spawner read off the durable row.
   *
   * It resolves the ticket-59 unknown-state hold for that id into a live
   * roster record — the hold says "we cannot tell whether this worker is
   * alive", and a session the host just re-created is evidence that it is —
   * so `check_workers` lists it again and `stop_worker` can interrupt it.
   * Returns false when the id was not held (a worker already on the roster is
   * left untouched).
   */
  reclaimWorker(workerId: string, parentSessionId: string): boolean;
  /**
   * Lane A2a: adopt a child the STOCK `subagent` tool spawned under a bound
   * dispatcher as a first-class worker.
   *
   * The host identifies it at `agent/created` (no reserved id exists, so the
   * `pendingSpawns` counter cannot), composes it, and has already put it in its
   * own `workers` registry. This method supplies the core half, synchronously
   * and before the child's first status edge: a `WorkerRecord` in `spawned`,
   * a pending ledger item titled from the child's `subagent.label` (fallback
   * `Worker <short id>`), the structural todo↔worker link, and the same
   * durable worker marker + wake row a spawn writes.
   *
   * Idempotent: an id already on the roster is left untouched and `false` is
   * returned (the host's create path can see a repeated announcement).
   */
  adoptSpawnedWorker(request: AdoptSpawnedWorkerRequest): boolean;
  /**
   * First turn started: spawned → running. Marks any linked todo in_progress.
   * No-op if illegal. An edge observed while an adopted worker's marker is
   * still loading is buffered and replayed by the rebuild (ticket 190).
   */
  noteTurnStarted(workerId: string): void;
  /** Steer received for a running worker: running → steering. No-op if illegal. */
  noteSteerReceived(workerId: string): void;
  /** Steer injected and work continues: steering → running. No-op if illegal. */
  noteSteerInjected(workerId: string): void;
  /** Increment the worker's tool-call count. No-op for unknown workers. */
  noteToolCall(workerId: string): void;
  /**
   * Roster for a parent session, including terminal entries.
   * Each entry carries elapsed time, tool-call count, and transcript reference.
   */
  listWorkers(parentSessionId: string): WorkerSummary[];
  /**
   * S3: pull the continuation notices queued for this dispatcher session —
   * one per stock-child continuation that superseded an undelivered previous
   * run. The wake composer renders and clears them; absent state stays absent
   * for older callers.
   */
  takeContinuationNotices(
    parentSessionId: string,
  ): readonly ContinuationNotice[];
  /**
   * S3: the cancelled tombstone for a todo this core closed and pruned on an
   * abort. The ledger drops cancelled rows (dsh has no cancelled status), so
   * `todos.get` cannot distinguish "never existed" from "cancelled"; this
   * read lets `deliver_result` answer honestly without guessing by worker.
   * Bounded memory only — a restart may forget it.
   */
  cancelledTodoOf(todoId: string): TodoItem | undefined;
  /**
   * Ticket 296: accepted corrections whose bounded retries were exhausted
   * before the host accepted the send, for this dispatcher session. The
   * per-turn reminder renders one line per row until a delivery lands.
   */
  undeliveredSteerCorrections(
    parentSessionId: string,
  ): readonly UndeliveredSteerCorrection[];
  getWorker(workerId: string, runId?: string): WorkerRecord | undefined;
  /**
   * Ticket 142: the spawner recorded on a worker's durable wake row, or
   * undefined when the id carries no row (never spawned by us, already
   * terminal, or abandoned). Synchronous — the adapter mirrors the table.
   * `message_agent` consults it to route a dormant worker to the steer
   * branch and to keep refusing ANOTHER session's worker as `unknown-target`
   * without leaking that it exists.
   */
  durableWorkerParent(workerId: string): string | undefined;
  /**
   * Create a dispatcher-private ledger entry. Call before spawn for any
   * user-visible work; pure chat and trivial lookups create no entry.
   */
  createTodo(input: CreateTodoInput): TodoItem;
  /**
   * Present one external intake job to a dispatcher session (ticket 113,
   * ADR-0023). Creates a pending ledger item tagged with the inbox origin
   * and enqueues an `external-event` wake (background rank, ticket-108
   * coalescing applies). Idempotent per session: a job whose ledger item
   * still exists is refused with `duplicate-job` — re-presentation after a
   * restart relies on the fresh core's empty ledger, never on overwriting.
   * The inbox never spawns (ADR-0003): the dispatcher model decides via the
   * normal spawn_worker path.
   */
  enqueueExternalJob(input: EnqueueExternalJobInput): EnqueueExternalJobResult;
  /** Ledger items for a session. Never passed into a worker. */
  listTodos(sessionId: string): TodoItem[];
  /**
   * Mark a todo delivered to the user and completed. Call only after a
   * successful user-facing send — completed means delivered (S4).
   * `replyText` (ticket 113) carries the delivered text for inbox-origin
   * items so the plugin's reply writer can land it in the job dir.
   *
   * Idempotent: a repeat call on an already-delivered item returns true and
   * changes nothing — one obligation must not fire the roster projection or
   * the inbox `replied` resolution twice.
   */
  markDelivered(todoId: string, replyText?: string): boolean;
  /**
   * Run the pure reconciler against current todo + roster state for a wake
   * (or an empty user/timer wake when omitted), apply the mutations, and
   * return the outstanding-work report.
   */
  reconcileTodos(sessionId: string, wake?: WakeEvent): ReconcileReport;
  /**
   * Take the ready wake for this session and reconcile the ledger against it
   * in one step. Preferred dispatcher-turn entry point.
   */
  drainWake(sessionId: string): DrainedWake | undefined;
  /**
   * Bounded delivery redrive (ticket 58, register D-5). Call it when a
   * dispatcher turn ends and on activation: any result whose worker settled
   * but which was never delivered is re-offered by **opening a turn**, up to
   * {@link MAX_DELIVERY_REDRIVES}; past the bound the item becomes terminal
   * `lost` with a reason instead of persisting forever.
   *
   * Synchronous and side-effect-safe: a no-op when nothing is owed, which is
   * the common case. Never throws.
   */
  redriveUndelivered(sessionId: string): RedriveReport;
  /**
   * Rebuild the live roster from durable markers only (ADR-0006).
   * Call on a fresh core after a simulated or real restart — do not mix
   * with an already-populated roster. Terminal markers are restored so an
   * undelivered result can still finish delivery (S4). Live markers become
   * unknown-state with a transcript pointer: never replayed, never resumed.
   * Steer tickets are in-memory and are never restored.
   */
  rebuildFromDurability(parentSessionId: string): Promise<RebuildReport>;
  /**
   * Workers that were live at crash time and were not reconstructed, whose
   * stream keys are therefore still held (ticket 59, register B-1). They never
   * appear on the roster; this is their machine-readable surface.
   */
  listUnknownStateHolds(
    parentSessionId?: string,
  ): readonly UnknownStateWorker[];
  /**
   * Resolve an unknown-state hold (ticket 59): the caller has established that
   * the worker is gone, or accepts the risk, so the stream key is released for
   * re-dispatch. Also drops the durable marker — otherwise the hold would come
   * straight back on the next activation, which is the loop this exists to
   * avoid. Returns false when nothing was held under that id, and also when
   * the marker could not be dropped: the hold then stays in place so memory
   * and disk agree rather than reporting a release the next activation undoes.
   *
   * Async because the marker deletion is: resolving the hold but leaving the
   * marker behind would resurrect it on the next activation, so "released"
   * must not be reported before the marker is actually gone.
   */
  releaseUnknownStateHold(workerId: string): Promise<boolean>;
  /**
   * The same release, with the reason attached. `releaseUnknownStateHold`
   * collapses "nothing was held" and "the store refused the drop" into
   * `false`; a caller that wants to report the failure truthfully (rather
   * than as an unknown worker) needs them distinguished. `hold-release-failed`
   * means the hold is still in place: memory and disk agree, and a later call
   * can retry.
   */
  releaseUnknownStateHoldOutcome(
    workerId: string,
  ): Promise<UnknownStateReleaseOutcome>;
  /**
   * Ticket 59 restart sweep: release every GENUINELY STALE unknown-state hold
   * this dispatcher session owns through the existing marker-first release
   * path. This is the non-tool half of the retired worker-stop command — after
   * a restart there is no live child to interrupt, so without an automatic
   * sweep a stale hold (and the stream key it keeps occupied) would outlive
   * every command that could resolve it.
   *
   * Lane A2c2: only GENUINELY STALE holds are released. A hold that still has
   * durable wake evidence — the adapter's `worker_sessions` mirror answers
   * `findDurableWorker`, or the durable row itself is readable — is a
   * dormant-resumable child, and a send to it cold-resumes it (ticket 142's
   * owner ruling: children stay wake-able). Releasing it would delete the
   * marker and wake row that resume needs, so such a hold is skipped: it is
   * not reported, stays listed and keeps fencing its stream. A bare
   * live-status marker with neither is stale and is released.
   *
   * Call it on dispatcher activation/restart. It visits only ids that are
   * currently unknown-state holds for THIS session: live roster workers are
   * not holds, healthy dormant rows are not holds, and a sibling session's
   * holds are never touched (ADR-0019). Nothing held means an empty array and
   * no store access, so the common activation pays nothing.
   *
   * Each entry carries the same outcome the single-release call returns.
   * `hold-release-failed` leaves that hold in place (memory and disk still
   * agree), so a later sweep retries it instead of pretending it was released.
   */
  sweepUnknownStateHolds(
    parentSessionId: string,
  ): Promise<readonly UnknownStateHoldSweepEntry[]>;
  /**
   * Wake bus this core enqueues settles through. Settles are batched per
   * parent session; a mid-turn dispatcher queues rather than receiving an
   * injected wake. Callers use it to note dispatcher turn bounds, drain
   * wakes, and enqueue user/peer/timer wakes.
   */
  readonly wakeBus: WakeBus;
  /**
   * Release this core's timers on teardown: the wake bus's armed coalescing
   * window (ticket 112 — a stale timer that still fires is a
   * generation-checked no-op, so no wake can reach a host that is being
   * disposed). Pending wake data is untouched — delivery was always the
   * caller's business. Idempotent.
   */
  dispose(): void;
  /**
   * Fire-and-forget peer accept (ticket 14; fences ticket 70 §2). Returns a
   * structural ack only — never a reply. Newly accepted envelopes join the
   * priority or normal lane by the 1:1 priority flag; delivery is wake-bus +
   * host followup. Self-targets refuse unconditionally; a target that is not
   * a live dispatcher refuses `unknown-target` when `isLiveDispatcherSession`
   * is wired — UNLESS `isDurablyMarkedDispatcher` says the session carries
   * our own durable dispatcher mark (ticket 138, owner ruling 2026-10-22):
   * then it is accepted and the host's wake path cold-resumes it.
   */
  sendPeer(sessionId: string, envelope: PeerEnvelope): PeerSendAck;
  /**
   * The shared dispatcher visibility port: whether `fromSessionId` may see
   * and message `toSessionId`. A session never sees itself; with no callback
   * wired every OTHER peer is visible (the host-agnostic unit-test behavior).
   * The plugin's {@link sendPeer} and the adapter's peer roster BOTH consult
   * this method — never a local copy of the rule.
   */
  canSeePeer(fromSessionId: string, toSessionId: string): boolean;
  /** Undelivered peer envelopes for a session (status tools / tests). */
  listPendingPeers(sessionId: string): readonly PeerEnvelope[];
  /**
   * Plugin-owned peer inbox. Exposed for status/tests; prefer `sendPeer`.
   */
  readonly peerInbox: PeerInbox;
  /** Dispatcher-private todo ledger (ADR-0007). */
  readonly todos: TodoLedger;
  /**
   * Ticket 115: per-target settle records — a bounded ring of 64 terminal
   * worker results per parent session, written by the settle path BEFORE the
   * settle wake is enqueued, so a wait racing the wake still sees the record.
   * In-memory only (ADR-0012: a restart loses results, reported plainly,
   * never replayed). `awaitWorker` (second half of ticket 115) reads this;
   * exposed for tests and the await layer.
   */
  readonly settleRecords: SettleRecords;
  /**
   * Ticket 115: release every active await waiter of one dispatcher session —
   * each resolves `released` and its timer is cancelled. Wire this to session
   * deactivation (adapter-side) so no waiter or timer outlives a deactivated
   * dispatcher. Records are not cleared: deactivation is not a restart.
   */
  cancelWaits(sessionId: string): void;
  /**
   * Ticket 117: release one dispatcher session's await waiters with an
   * explicit reason, each timer cancelled. The adapter calls this with
   * `"user-message"` when a REAL user prompt is observed on that session's own
   * `session/event` stream (structured `source.kind`, never text) — the user
   * is never held behind a running await. The awaited workers are NOT stopped
   * and records are untouched; other sessions' waiters keep waiting.
   *
   * Same race-set slot as `cancelWaits`: first racer wins. A session with no
   * waiters is a no-op.
   */
  releaseWaits(sessionId: string, reason: AwaitReleasedReason): void;
  /**
   * Ticket 115: bounded wait on one of the calling dispatcher session's own
   * workers, reading the per-target settle record (never the host, never a
   * transcript). A record present at call time settles immediately — so
   * `timeoutMs: 0` is a non-blocking status read — and a record arriving
   * during the wait wins the race over the timeout timer and the abort
   * signal. `undefined` timeout takes the 30,000 ms default; the valid range
   * is 0–120,000 ms. On timeout the outcome is `still-running`, or `gone`
   * when the `isAgentAlive` port reports the worker's agent dead (consulted
   * once, at the timeout, never on a timer).
   *
   * A roster record already terminal with no settle record (a stopped worker,
   * a rebuild-restored terminal row) resolves `settled` immediately with an
   * empty result — waiting the timeout would report a live worker that is
   * provably not live.
   *
   * Refusals (never throw): `invalid-timeout` (outside 0–120,000 or
   * non-finite), `self-target` (the target is the calling session itself),
   * `not-awaitable` (the target is a live dispatcher session — dispatchers
   * are peers; message it instead), `unknown-target` (no such worker of this
   * session, or the worker belongs to another session), and `too-many-waits`
   * (a fifth concurrent waiter in one session). `hooks` is reserved —
   * ticket 115 defines no hooks (see {@link AwaitWorkerHooks}).
   */
  awaitWorker(
    parentSessionId: string,
    workerId: string,
    timeoutMs: number | undefined,
    signal?: AbortSignal,
    hooks?: AwaitWorkerHooks,
  ): Promise<AwaitWorkerOutcome>;
}

export function createMultitask(
  host: DshHost,
  options?: MultitaskOptions,
): Multitask {
  const durability = options?.durability;
  const isLiveDispatcherSession = options?.isLiveDispatcherSession;
  const isDurablyMarkedDispatcher = options?.isDurablyMarkedDispatcher;
  const findDurableWorker = options?.findDurableWorker;
  const canSeePeerOption = options?.canSeePeer;
  /**
   * One guarded read of the visibility port. A throwing adapter predicate is
   * treated as "hidden" — fail closed, like an unknown workspace, so a broken
   * host read can never widen the peer surface.
   */
  function canSeePeer(fromSessionId: string, toSessionId: string): boolean {
    // Same session is never a visible peer — the rule holds even when no
    // callback is wired, so the roster cannot list itself in a stub host.
    if (fromSessionId === toSessionId) return false;
    if (canSeePeerOption === undefined) return true;
    try {
      return canSeePeerOption(fromSessionId, toSessionId);
    } catch {
      return false;
    }
  }
  const workers = new Map<string, WorkerRecord>();
  // Completed native executions stay separate from the session's current run.
  const priorWorkerRuns = new Map<string, Map<string, WorkerRecord>>();
  /**
   * S3: closed-and-pruned cancelled todos, kept as bounded tombstones so a
   * later `deliver_result` can say "cancelled, nothing to close" instead of
   * treating the id as unknown. Insertion order is eviction order.
   */
  const cancelledTodoTombstones = new Map<string, TodoItem>();
  const MAX_CANCELLED_TODO_TOMBSTONES = 256;
  /** S3: unread continuation notices per dispatcher session, in order. */
  const continuationNotices = new Map<string, ContinuationNotice[]>();
  /**
   * S3: the prior obligation currently carried on each worker's single marker
   * row. Kept in memory so every later marker write re-emits it instead of
   * erasing it, and so a delivery of that priordeliverable flips its flag.
   */
  const priorMarkerObligations = new Map<string, DurablePriorObligation>();
  /**
   * Live (non-terminal) worker per stream, keyed `(parentSessionId, streamKey)`
   * (ADR-0019 keying table). The stream key is model-authored per dispatcher,
   * so the uniqueness domain is the dispatcher session: two dispatchers whose
   * models both pick `"build"` must not refuse each other's spawns, while the
   * same key twice within one session still refuses.
   */
  const liveByStreamKey = new Map<string, string>();
  /**
   * Ticket 109: stream keys with a spawn currently in flight, keyed by the
   * same composite id as `liveByStreamKey` (ADR-0019 domain). The uniqueness
   * check above is check-then-set with an `await host.spawnWorker` between
   * check and registration, so two concurrent spawns with the same key could
   * both pass the check. The reservation is taken synchronously at the point
   * the check passes — before any await — and released in the spawn's
   * `finally` (success, hold refusal, or host error). A concurrent duplicate
   * reservation is refused with the existing `duplicate-stream-key` error.
   */
  const inFlightStreamKeys = new Set<string>();
  /**
   * Workers that were live at crash time, keyed by workerId (ticket 59).
   *
   * They are not on the roster and we hold no interrupt handle for them, so
   * we cannot tell whether they died with the process or are still running
   * somewhere. What we CAN refuse is putting a second live worker on the same
   * stream: each of these keeps its stream key occupied until the dispatcher
   * resolves it. This is the one-worker-per-stream invariant holding *across*
   * a restart, which it previously did not. Hold lookup is session-scoped
   * (ADR-0019): one dispatcher's unresolved hold never blocks a sibling's
   * stream.
   */
  const unknownStateHolds = new Map<string, UnknownStateWorker>();
  /**
   * Ticket 142: workers the host adopted back (a cold resume on send) for
   * which THIS core had no unknown-state hold yet — the narrow window where a
   * send lands before the activation chain's `rebuildFromDurability` finishes.
   * The rebuild consults this so the marker restores a normal live record
   * instead of turning live evidence into a hold that would block the stream
   * key forever.
   */
  const adoptedAwaitingMarker = new Map<string, string>();
  /**
   * Settles that arrived after the host adopted a worker back but before
   * `rebuildFromDurability` restored its record. The settle callback finds no
   * roster record, and dropping the event would leave the rebuilt worker live
   * with its terminal result (and stream key) lost. First settle wins, exactly
   * like the normal path (a duplicate settle is ignored by `transition`).
   * Only ids in {@link adoptedAwaitingMarker} are buffered: a settle for a
   * genuinely unknown id is not ours to invent a record for.
   */
  const pendingSettles = new Map<string, SettledEvent>();
  /**
   * Ticket 190: first-turn running edges observed after the host adopted a
   * worker back but before `rebuildFromDurability` restored its record — the
   * same adopt-before-rebuild window `pendingSettles` covers, for the live
   * edge instead of the terminal one. The rebuild replays the edge onto the
   * record it creates, so a resumed turn is not silently left `spawned`.
   */
  const pendingTurnStarts = new Set<string>();
  /**
   * Worker ids with a step-boundary steer send in flight. Two boundaries can
   * arrive inside one send window; the second must not send the same parked
   * correction again.
   */
  const steerSendInFlight = new Set<string>();
  /**
   * Ticket 195: worker ids where a step boundary arrived while a steer send
   * was in flight. That boundary is the only delivery opportunity a newer
   * correction parked during the send would otherwise get, so the successful
   * send drains the newer slot instead of waiting for an unrelated boundary.
   */
  const steerBoundaryDeferred = new Set<string>();
  /** Armed bounded retry for a failed steer send, keyed by worker id. */
  const steerRetryTimers = new Map<string, () => void>();
  /** Retries already spent in the current failure burst. */
  const steerRetryAttempts = new Map<string, number>();
  /**
   * Ticket 296: workers whose accepted correction outlived its bounded retry
   * budget. The ticket itself stays parked; this set only drives the
   * dispatcher's per-turn reminder until a later delivery attempt succeeds.
   */
  const undeliveredSteers = new Set<string>();
  const steerOptions = options?.steer;
  const steerRetryDelayMs = steerOptions?.retryDelayMs ?? 100;
  const steerMaxRetries = steerOptions?.maxRetries ?? 2;
  const steerSchedule =
    steerOptions?.schedule ??
    ((fn: () => void, ms: number): (() => void) => {
      const handle = setTimeout(fn, ms);
      return () => clearTimeout(handle);
    });
  const steerQueue: SteerQueue = createSteerQueue();
  const todoLedger: TodoLedger = createTodoLedger();
  /**
   * Ticket 198: the first restart rebuild seeds the generated todo id
   * sequence from the whole marker table (once). Until it succeeds, a later
   * rebuild retries; restoreLedgerLink's foreign-owner branch is the safety
   * net when the store cannot answer or a todo was created too early.
   */
  let durableTodoIdsReserved = false;
  const peerInbox: PeerInbox = createPeerInbox(options?.peer);
  // Ticket 108: coalescing knobs flow through conditionally spread so an
  // unset option stays truly absent (the bus applies its own defaults).
  const wakeOptions = options?.wake;
  const wakeBus: WakeBus = createWakeBus({
    ...(wakeOptions?.coalesceWindowMs !== undefined
      ? { coalesceWindowMs: wakeOptions.coalesceWindowMs }
      : {}),
    ...(wakeOptions?.schedule !== undefined
      ? { schedule: wakeOptions.schedule }
      : {}),
    ...(wakeOptions?.coalesceFailBudget !== undefined
      ? { coalesceFailBudget: wakeOptions.coalesceFailBudget }
      : {}),
    ...(wakeOptions?.onDegraded !== undefined
      ? { onDegraded: wakeOptions.onDegraded }
      : {}),
    onDeliver: (sessionId, origin) => {
      // Ticket 116: a peer wake carries structured provenance, so the host
      // stamps an `agent-message` source on the follow-up instead of the
      // plugin kind. Absent origin → the shipped plugin source, unchanged.
      //
      // Return the host promise: the bus owns the rejection (and counts it
      // toward its degrade budget). A discarded `void` here made a failed
      // host wake an unhandled rejection that dsh treats as fatal.
      return host.requestDispatcherWakeup(sessionId, origin);
    },
    onInterrupt: (sessionId) => {
      // Soft-fallback hosts may omit the seam — priority still becomes
      // the ready wake and wins the next flush.
      if (typeof host.requestDispatcherInterrupt === "function") {
        return host.requestDispatcherInterrupt(sessionId);
      }
    },
    // Peer delivery is deliberately NOT committed here (round-C finding 2).
    // A drain happens inside composition, before any followup resolves: if
    // the composer throws or the followup rejects, a row marked delivered at
    // drain would never be presented again (`listPendingPeers` has no shipped
    // consumer). `composeWakeText` records the drained rows alongside the
    // composed text and the plugin commits them from `onWakeTextDelivered`,
    // which only fires after `agent.followup` resolves.
  });
  // Ticket 115: per-target settle records + bounded await waiters. Knobs
  // flow through conditionally spread so an unset option stays truly absent.
  const awaits = options?.awaits;
  const settleRecords: SettleRecords = createSettleRecords({
    ...(awaits?.now !== undefined ? { now: awaits.now } : {}),
    ...(awaits?.schedule !== undefined ? { schedule: awaits.schedule } : {}),
    ...(options?.isAgentAlive !== undefined
      ? { isAgentAlive: options.isAgentAlive }
      : {}),
  });
  /**
   * Log one best-effort failure. The core has already committed its state
   * when these run (a spawn was accepted, a worker settled), so the failure
   * is reported and owned here; it is never rethrown and never becomes an
   * unhandled rejection.
   */
  function warnBestEffort(what: string, error: unknown): void {
    try {
      console.warn(`[multitask-dispatcher] ${what}:`, error);
    } catch {
      // A broken console must not break the core path either.
    }
  }

  /**
   * Run one best-effort durability write/drop and own its failure. The
   * marker store is external I/O whose methods are `void | Promise<void>`,
   * so both a synchronous throw and a rejected promise are possible. A
   * discarded rejection is an unhandled rejection, which dsh treats as
   * fatal — bookkeeping must never take the process (or the settle path)
   * down with it.
   */
  function durabilityBestEffort(
    what: string,
    run: () => void | Promise<void>,
  ): void {
    try {
      const result = run();
      if (result === undefined) return;
      void Promise.resolve(result).catch((error: unknown) => {
        warnBestEffort(what, error);
      });
    } catch (error) {
      warnBestEffort(what, error);
    }
  }

  /** Fire the roster observer (ticket 21); never lets it break core flow. */
  function notifyRosterChanged(parentSessionId: string): void {
    const observer = options?.onRosterChanged;
    if (observer === undefined) return;
    try {
      const result = observer(parentSessionId);
      if (result !== undefined) {
        // An async observer is observed, not discarded: a rejection must not
        // surface as an unhandled rejection either.
        void Promise.resolve(result).catch(() => {
          // Telemetry must never break the core.
        });
      }
    } catch {
      // Telemetry must never break the core.
    }
  }

  /**
   * Ticket 142: a worker became terminal or was abandoned, so it must stop
   * being wake-able. Drops the durable `worker_sessions` row AND the adapter's
   * in-memory mirror (through the host seam) so a send arriving in the same
   * process cannot park against a dead worker. Both halves are best-effort:
   * the settle/stop path must never fail on bookkeeping.
   */
  function forgetWorkerWake(workerId: string): void {
    adoptedAwaitingMarker.delete(workerId);
    pendingTurnStarts.delete(workerId);
    try {
      host.forgetWorkerWake?.(workerId);
    } catch {
      // A host mirror failure must not break the settle path.
    }
    if (durability === undefined) return;
    durabilityBestEffort(
      `worker session row for ${workerId} could not be dropped`,
      () => durability.deleteWorkerSession?.(workerId),
    );
  }

  /**
   * Ticket 113: fire the inbox resolution hook. Same swallow discipline as
   * the roster observer — a throwing (or rejecting) hook (the plugin's own
   * fs writes live behind it) must never break the settle or delivery path.
   */
  function fireInboxHook(resolution: InboxJobResolution): void {
    const hook = options?.onInboxJobResolved;
    if (hook === undefined) return;
    try {
      const result = hook(resolution);
      if (result !== undefined) {
        void Promise.resolve(result).catch(() => {
          // The plugin surfaces its own failures; the core stays unaffected.
        });
      }
    } catch {
      // The plugin surfaces its own failures; the core stays unaffected.
    }
  }

  /** The inbox origin of a record's linked todo, if any (ticket 113). */
  function todoExternalOf(
    todoId: string | null,
  ): TodoExternalOrigin | undefined {
    if (todoId === null) return undefined;
    return todoLedger.get(todoId)?.external ?? undefined;
  }

  /**
   * Whether a record's linked todo is durably acked (auto-continue fix,
   * Decision 1). Every post-fix marker write carries this flag so a rebuild
   * can tell an owed result from an acked one; a fresh/unlinked todo reads
   * false. Absence on the marker (not here) is the legacy discriminator.
   */
  function deliveredOf(todoId: string | null): boolean {
    return todoId !== null && todoLedger.get(todoId)?.delivered === true;
  }

  /**
   * S3: keep a bounded tombstone for a cancelled todo before its row is
   * pruned. `deliver_result` reads this to answer "cancelled, nothing left
   * to close" rather than "unknown target" (or a false send failure).
   */
  function rememberCancelledTodo(todo: TodoItem): void {
    cancelledTodoTombstones.delete(todo.id);
    cancelledTodoTombstones.set(todo.id, todo);
    while (cancelledTodoTombstones.size > MAX_CANCELLED_TODO_TOMBSTONES) {
      const oldest = cancelledTodoTombstones.keys().next().value;
      if (oldest === undefined) break;
      cancelledTodoTombstones.delete(oldest);
    }
  }

  /** The linked todo of a terminal run, when it is still undelivered. */
  function owedTodoOf(run: WorkerRecord): TodoItem | undefined {
    if (run.todoId === null) return undefined;
    const todo = todoLedger.get(run.todoId);
    if (todo === undefined || todo.delivered) return undefined;
    if (todo.status !== "pending" && todo.status !== "in_progress") return undefined;
    return todo;
  }

  /** Project a prior run's owed obligation onto the one `prior` slot. */
  function priorObligationOf(run: WorkerRecord): DurablePriorObligation | undefined {
    const todo = owedTodoOf(run);
    if (todo === undefined) return undefined;
    return {
      ...(run.runId !== undefined ? { runId: run.runId } : {}),
      todoId: todo.id,
      title: todo.title,
      delivered: false,
      status: run.status,
      streamKey: run.streamKey,
      transcriptRef: run.transcriptRef,
      redriveAttempts: run.redriveAttempts,
      ...(todo.external != null ? { external: todo.external } : {}),
      startedAtMs: run.startedAtMs,
    };
  }

  /**
   * S3: tell the dispatcher that a continuation left its previous result
   * still owed. The obligation stays open and deliverable; the notice exists
   * because the worker's next report will not contain it.
   */
  function queueContinuationNotice(
    parentSessionId: string,
    workerId: string,
    todo: TodoItem,
  ): void {
    const queue = continuationNotices.get(parentSessionId) ?? [];
    queue.push({
      workerId,
      todoId: todo.id,
      title: todo.title,
      atMs: Date.now(),
    });
    continuationNotices.set(parentSessionId, queue);
  }

  /**
   * Every marker write goes through here so the single `prior` slot survives
   * a later settle/redrive write instead of being erased by the next
   * projection of the current run.
   */
  function markerOf(
    record: WorkerRecord,
    external?: TodoExternalOrigin | null,
    delivered = false,
  ) {
    return toDurableMarker(
      record,
      external,
      delivered,
      priorMarkerObligations.get(record.workerId),
    );
  }

  /**
   * Best-effort drop of a worker's durable obligation marker after delivery.
   * Dropping a marker that is already absent is a no-op, so this is safe to
   * repeat — which is what lets `markDelivered` retry a transient store
   * failure on an already-delivered item without re-firing its one-shot side
   * effects.
   */
  function dropObligationMarker(workerId: string | null): void {
    if (durability === undefined || workerId === null) return;
    // S3: the row now also carries a still-owed prior run. Deleting it would
    // erase that obligation; the delivered:true tombstone already written by
    // the caller keeps the current ack without dropping the prior slot.
    const prior = priorMarkerObligations.get(workerId);
    if (prior !== undefined && !prior.delivered) return;
    durabilityBestEffort(
      `worker marker for ${workerId} could not be dropped`,
      () => durability.deleteWorkerMarker(workerId),
    );
  }

  /**
   * S3 (review finding 9): an abort closes the CURRENT run's obligation, but
   * the same marker row can carry a prior run's still-owed result. Deleting
   * the row would drop that result on the next restart, so keep an aborted
   * row (rebuild skips an aborted current obligation but still restores
   * `prior`) whenever the prior slot is owed.
   */
  function closeAbortedMarker(record: WorkerRecord): void {
    if (durability === undefined) return;
    const prior = priorMarkerObligations.get(record.workerId);
    if (prior !== undefined && !prior.delivered) {
      durabilityBestEffort(
        `worker marker for ${record.workerId} could not be kept for its prior obligation`,
        () =>
          durability.writeWorkerMarker(
            markerOf(
              record,
              todoExternalOf(record.todoId),
              deliveredOf(record.todoId),
            ),
          ),
      );
      return;
    }
    durabilityBestEffort(
      `worker marker for ${record.workerId} could not be dropped`,
      () => durability.deleteWorkerMarker(record.workerId),
    );
  }

  /**
   * Auto-continue fix, Decision 1: upsert the delivered:true tombstone BEFORE
   * the obligation delete. Deletion alone acks durably only when it succeeds;
   * a failed delete used to leave an owed marker that resurrected on the next
   * activation. The tombstone is the failed-delete backstop: even if the delete
   * fails (or lands first), a lingering row reads delivered:true → no
   * obligation at rebuild. Best-effort like the delete; if BOTH fail the owed
   * marker resurrects once more, bounded by the durable redrive budget
   * (Decision 4). Callers hold the #301 current-run guard, so a prior-run ack
   * never writes the latest run's row.
   */
  function upsertDeliveredTombstone(workerId: string | null): void {
    if (durability === undefined || workerId === null) return;
    const record = workers.get(workerId);
    if (record === undefined) return;
    durabilityBestEffort(
      `worker marker for ${workerId} could not be acked`,
      () =>
        durability.writeWorkerMarker(
          markerOf(record, todoExternalOf(record.todoId), true),
        ),
    );
  }

  /**
   * Auto-continue fix, Decision 6a: the completed-before-abort refusal keeps
   * the obligation owed, so name the owed todo and its deliver_result close
   * path — the refusal becomes actionable instead of a dead end. Only when the
   * linked todo is genuinely owed (not already acked); an acked item owes
   * nothing and keeps the generic detail.
   */
  function alreadySettledDetail(record: WorkerRecord): string {
    const base = `worker ${record.workerId} is not running; it may already be done`;
    const todoId = record.todoId;
    if (todoId === null) return base;
    const todo = todoLedger.get(todoId);
    if (todo === undefined || todo.delivered) return base;
    return `${base}; todo ${todoId} still owes delivery; close it with deliver_result(todo_id="${todoId}")`;
  }

  /**
   * The stream-uniqueness map's composite key (ADR-0019): one dispatcher
   * session's stream keys never collide with a sibling's.
   */
  function liveStreamKeyId(
    parentSessionId: string,
    streamKey: string,
  ): string {
    return `${parentSessionId}\u0000${streamKey}`;
  }

  /** Apply a lifecycle event; returns the new status or undefined if ignored. */
  function transition(
    workerId: string,
    event: WorkerEvent,
  ): WorkerStatus | undefined {
    const record = workers.get(workerId);
    if (record === undefined) return undefined;
    const next = applyEvent(record.status, event);
    if (next === null) return undefined;
    record.status = next;
    if (isTerminalStatus(next)) {
      // Terminal frees the stream key for reuse (this session's only).
      const streamKeyId = liveStreamKeyId(record.parentSessionId, record.streamKey);
      if (liveByStreamKey.get(streamKeyId) === workerId) {
        liveByStreamKey.delete(streamKeyId);
      }
    }
    notifyRosterChanged(record.parentSessionId);
    return next;
  }

  /**
   * Ticket 190: the first-turn edge and its side effects, shared by the host
   * status handler and the rebuild's replay of an edge observed before the
   * adopted worker's record existed. Advancing the FSM also promotes the
   * linked todo (spawn → in_progress), exactly like `noteTurnStarted`.
   */
  function applyTurnStarted(workerId: string): void {
    const next = transition(workerId, { type: "turn-started" });
    if (next === undefined) return;
    const record = workers.get(workerId);
    if (record?.todoId != null) {
      todoLedger.markInProgress(record.todoId);
    }
  }

  /**
   * Lane V4: promote the linked item when a worker settles WITHOUT ever
   * emitting a running edge.
   *
   * The removed settle wake was the ledger's last promotion point for a
   * pending item (reconcileTodos step 1 ran on the drained wake). A worker
   * that finishes before its first `running` edge therefore left the item
   * `pending` forever: the obligation loop only charges `in_progress`
   * (todo-reconciler.ts step 2b), the worker-gone sweep needs `in_progress`,
   * and the stale-pending prune needs `workerId === null` — three ways to
   * never close it, while the bucket still reported it as running.
   *
   * Promoting HERE, in the settle path itself, makes the turn-end redrive see
   * a landed-undelivered item so it can charge an attempt and deliver it.
   * This is ledger state only: no wake is opened, and `completed` still means
   * DELIVERED, not "worker exited" (ADR-0007).
   *
   * Idempotent by construction: `markInProgress` moves `pending` only, so a
   * running edge that already promoted the item (or a delivery that already
   * closed it) is untouched. The structural link is checked first — an item
   * re-dispatched to a different worker is that worker's obligation (the
   * reconciler records the old result as superseded), so this settle must not
   * advance it.
   */
  function promoteSettledTodo(record: WorkerRecord): void {
    if (record.todoId === null) return;
    const todo = todoLedger.get(record.todoId);
    if (todo === undefined) return;
    if (todo.workerId !== null && todo.workerId !== record.workerId) return;
    todoLedger.markInProgress(record.todoId);
  }

  /** Close the linked todo when a worker is aborted for good. */
  function cancelLinkedTodo(record: WorkerRecord): void {
    if (record.todoId === null) return;
    // Read BEFORE the close: cancelled items are pruned below, and the
    // ticket-113 hook needs the inbox origin while it still exists.
    const todo = todoLedger.get(record.todoId);
    // Delivery is terminal. An abort can land AFTER deliver_result (the
    // dispatcher may deliver while the worker still runs), and such a late
    // abort must not rewrite a completed obligation as cancelled: that would
    // prune the delivered row and fire an inbox `cancelled` after `replied`.
    // Nothing is owed once the user has the result.
    if (todo?.delivered === true) return;
    todoLedger.markCancelled(record.todoId);
    if (todo !== undefined) rememberCancelledTodo(todo);
    // dsh has no cancelled status — drop the item so the list stays usable.
    todoLedger.prune(record.todoId);
    if (todo?.external?.kind === "inbox") {
      fireInboxHook({
        kind: "cancelled",
        todoId: todo.id,
        sessionId: todo.sessionId,
        jobId: todo.external.jobId,
        jobDir: todo.external.jobDir,
        reason: "worker-aborted",
      });
    }
  }

  /**
   * Ticket 198: reserve every todo id any durable marker still points at,
   * including a sibling dispatcher that has not been rebuilt yet. Recovery
   * is lazy and parent-scoped, while the generated id sequence is process-
   * local, so without this a new todo created after rebuilding A can take
   * the id B's marker owns; B's restore then finds a foreign row instead of
   * its own obligation. Best-effort: a store without the listing seam, or a
   * failed read, leaves restoreLedgerLink's collision path as the safety
   * net.
   */
  async function reserveDurableTodoIds(): Promise<void> {
    if (durableTodoIdsReserved || durability === undefined) return;
    try {
      const listed = durability.listWorkerMarkers?.();
      if (listed === undefined) return;
      for (const marker of await Promise.resolve(listed)) {
        if (marker.todoId !== null) todoLedger.reserveId(marker.todoId);
        if (marker.prior !== undefined) todoLedger.reserveId(marker.prior.todoId);
      }
      durableTodoIdsReserved = true;
    } catch (error) {
      warnBestEffort(
        "durable worker markers could not be listed for todo id reservation",
        error,
      );
    }
  }

  /**
   * Recreate the dispatcher ledger link for a worker restored from durable
   * state (ticket 59 / 142). The roster record alone is not enough: without
   * the item the ledger forgets what the worker was doing, so reconcile can
   * neither notice an undelivered result (S4) nor continue the item's redrive
   * budget (D-5). An existing item is never duplicated, and `aborted` workers
   * owe nothing — callers skip those before calling.
   */
  function restoreLedgerLink(args: {
    readonly workerId: string;
    readonly sessionId: string;
    readonly title: string;
    readonly streamKey: string;
    readonly todoId: string | null;
    /**
     * `pending` when the worker had not taken its first turn yet; every other
     * restored live state was already in progress.
     */
    readonly status: "pending" | "in_progress";
    readonly redriveAttempts: number;
    /**
     * Auto-continue fix, Decision 2: restore the durable delivery state.
     * delivered → flip the recreated item to completed/delivered (acked
     * tombstone or grandfathered legacy row); lost → flip to lost
     * ("max-redrives") when the durable budget is exhausted. Both default
     * false (owed). Flips use the EXISTING ledger methods — no reconciler edit.
     */
    readonly delivered?: boolean;
    readonly lost?: boolean;
    readonly external?: TodoExternalOrigin;
    readonly nowMs?: number;
    /**
     * S3 (review finding 8): the record this restored item belongs to, when it
     * is NOT `workers.get(workerId)`. A prior-slot obligation shares its
     * worker id with the CURRENT run, so resolving the re-link target by id
     * would move the current obligation instead of the prior one.
     */
    readonly record?: WorkerRecord;
    /** The prior slot being restored, updated in place when the id is re-linked. */
    readonly priorSlot?: DurablePriorObligation;
  }): void {
    if (args.todoId === null) return;
    const existing = todoLedger.get(args.todoId);
    // An item this same session already restored IS the link (ticket 151):
    // never duplicate it. An item owned by ANOTHER session is not (ticket
    // 198): that id is what the process-local sequence handed out before the
    // sibling recovered, and adopting it would silently move this worker's
    // obligation onto a foreign row. Fall through and re-link under a fresh
    // generated id instead.
    if (existing !== undefined && existing.sessionId === args.sessionId) return;
    const todo = todoLedger.create({
      sessionId: args.sessionId,
      ...(existing === undefined ? { id: args.todoId } : {}),
      title: args.title,
      status: args.status,
      streamKey: args.streamKey,
      // Continue the same budget across the restart (D-5); a missing durable
      // value reads as 0.
      redriveAttempts: args.redriveAttempts,
      ...(args.external !== undefined ? { external: args.external } : {}),
      ...(args.nowMs !== undefined ? { nowMs: args.nowMs } : {}),
    });
    todoLedger.linkWorker(todo.id, args.workerId, args.streamKey);
    // Decision 2: flip the recreated item to its durable delivery state via the
    // existing ledger methods (no todo-reconciler edit). The same-session early
    // return above already skipped; this is the fresh-create path.
    if (args.delivered === true) {
      todoLedger.markDelivered(todo.id, args.nowMs);
    } else if (args.lost === true) {
      todoLedger.markLost(todo.id, "max-redrives", args.nowMs);
    }
    if (todo.id === args.todoId) return;
    // The re-link changed the id this worker owns. Rewrite the corrected
    // marker (best-effort) so the next restart does not relink again.
    // A PRIOR-slot re-link must update the slot and re-project the CURRENT
    // run: writing the prior record as the row would overwrite the current
    // run's runId/title/status/todoId (review finding 8).
    const record = args.record ?? workers.get(args.workerId);
    if (record === undefined) return;
    record.todoId = todo.id;
    if (args.priorSlot !== undefined) {
      priorMarkerObligations.set(args.workerId, {
        ...args.priorSlot,
        todoId: todo.id,
      });
      const current = workers.get(args.workerId);
      if (current !== undefined && durability !== undefined) {
        durabilityBestEffort(
          `prior obligation of ${args.workerId} could not be re-linked to ${todo.id}`,
          () =>
            durability.writeWorkerMarker(
              markerOf(
                current,
                todoExternalOf(current.todoId),
                deliveredOf(current.todoId),
              ),
            ),
        );
      }
      return;
    }
    if (durability !== undefined) {
      durabilityBestEffort(
        `worker marker for ${args.workerId} could not be re-linked to ${todo.id}`,
        () =>
          durability.writeWorkerMarker(
            markerOf(record, args.external ?? null, args.delivered === true),
          ),
      );
    }
  }

  /**
   * S3: restore the single `prior` obligation carried on a marker row. The
   * prior run was terminal before the continuation, so its result is real
   * finished work even when the LATEST run was live at crash time (that one
   * becomes an unknown-state hold): the obligation must survive either way.
   */
  function restorePriorObligation(marker: DurableWorkerMarker): void {
    const prior = marker.prior;
    if (prior === undefined) return;
    const priorRecord: WorkerRecord = {
      workerId: marker.workerId,
      ...(prior.runId !== undefined ? { runId: prior.runId } : {}),
      parentSessionId: marker.parentSessionId,
      streamKey: prior.streamKey,
      title: prior.title,
      status: prior.status,
      startedAtMs: prior.startedAtMs,
      toolCallCount: 0,
      transcriptRef: prior.transcriptRef,
      todoId: prior.todoId,
      redriveAttempts: prior.redriveAttempts ?? 0,
    };
    let history = priorWorkerRuns.get(marker.workerId);
    if (history === undefined) {
      history = new Map<string, WorkerRecord>();
      priorWorkerRuns.set(marker.workerId, history);
    }
    history.set(prior.runId ?? "prior:" + prior.todoId, priorRecord);
    priorMarkerObligations.set(marker.workerId, prior);
    restoreLedgerLink({
      workerId: marker.workerId,
      sessionId: marker.parentSessionId,
      title: prior.title,
      streamKey: prior.streamKey,
      todoId: prior.todoId,
      status: "in_progress",
      redriveAttempts: prior.redriveAttempts ?? 0,
      ...(prior.delivered ? { delivered: true } : {}),
      ...(prior.external !== undefined ? { external: prior.external } : {}),
      nowMs: marker.updatedAtMs,
      record: priorRecord,
      priorSlot: prior,
    });
  }

  /** Pure-reconcile against the session roster. Does not apply mutations. */
  /**
   * The unknown-state hold on a stream key, if any (ticket 59). Scoped to the
   * requesting dispatcher session (ADR-0019) — a sibling session's unresolved
   * hold must never block this session's stream. A linear scan is deliberate:
   * holds are created only for workers that were live at crash time, so the
   * set is tiny and bounded by a single restart.
   */
  function findUnknownStateHold(
    parentSessionId: string,
    streamKey: string,
  ): UnknownStateWorker | undefined {
    for (const hold of unknownStateHolds.values()) {
      if (
        hold.parentSessionId === parentSessionId &&
        hold.streamKey === streamKey
      ) {
        return hold;
      }
    }
    return undefined;
  }

  function runReconcile(
    sessionId: string,
    wake: WakeEvent,
  ): ReconcileReport {
    return reconcileTodos({
      wake,
      todos: todoLedger.list(sessionId),
      maxRedrives: options?.maxRedrives ?? MAX_DELIVERY_REDRIVES,
      // Ticket 197: a delivery-redrive wake is the turn its already-spent
      // attempt paid for; its drain must not charge the same obligation again.
      redriveTurn: wake.deliveryRedrive === true,
      workers: [...[...priorWorkerRuns.values()].flatMap((runs) => [...runs.values()]), ...workers.values()]
        .filter((worker) => worker.parentSessionId === sessionId)
        .map((worker) => ({
          workerId: worker.workerId,
          parentSessionId: worker.parentSessionId,
          streamKey: worker.streamKey,
          title: worker.title,
          status: worker.status,
          startedAtMs: worker.startedAtMs,
          elapsedMs: 0,
          toolCallCount: worker.toolCallCount,
          transcriptRef: worker.transcriptRef,
          todoId: worker.todoId,
        })),
    });
  }

  /**
   * Auto-continue fix, Decision 4 (verdict item c): mirror spent redrive
   * attempts onto the roster records and persist them, so EVERY apply site
   * (reconcileTodos / drainWake / redriveUndelivered) makes its charges durable.
   * A drain-path charge that evaporated at restart was the 694-stuck-at-1 leak;
   * persisting it means exhaustion survives restart (rebuild restores
   * attempts>=max as lost). The charge is written BEFORE any wake fires, so a
   * crash cannot reset the budget — the durable budget, not an origin gate, is
   * the live-loop bound (isBusy is origin-blind). The record===current guard is
   * #301: a prior-run record mirrors in memory only; its marker row belongs to
   * the latest run. Best-effort writes (a store failure never breaks the pass).
   */
  /**
   * S3: the record a todo is linked to, live first and prior run second. A
   * continuation leaves the live map holding the NEW run, so consulting only
   * `workers` judged a previous run's owed item "not owed" and dropped its
   * paid redrive (a second charge). This is the one resolution both the
   * redrive mirror and the wake-drop probe use.
   */
  function workerRecordForTodo(todo: TodoItem): WorkerRecord | undefined {
    const current =
      todo.workerId !== null ? workers.get(todo.workerId) : undefined;
    if (current?.todoId === todo.id) return current;
    if (todo.workerId === null) return undefined;
    return [...(priorWorkerRuns.get(todo.workerId)?.values() ?? [])].find(
      (run) => run.todoId === todo.id,
    );
  }

  function persistRedriveCharges(toRedrive: readonly TodoItem[]): void {
    for (const todo of toRedrive) {
      const current = todo.workerId !== null ? workers.get(todo.workerId) : undefined;
      const record = workerRecordForTodo(todo);
      if (record === undefined) continue;
      record.redriveAttempts = todo.redriveAttempts;
      if (durability !== undefined && record === current) {
        durabilityBestEffort(
          `worker marker for ${record.workerId} could not be written`,
          () =>
            durability.writeWorkerMarker(
              markerOf(record, todoExternalOf(record.todoId), deliveredOf(record.todoId)),
            ),
        );
      }
    }
  }

  /**
   * S3 (review finding 10): make a worker-gone `lost` durable. Rebuild derives
   * `lost` from the marker's exhausted budget, so charge to the cap and write
   * the row from the ledger item (the roster record is gone by definition).
   * Without this the item re-appeared as owed after every restart.
   */
  function persistWorkerGoneLoss(todo: TodoItem): void {
    if (durability === undefined || todo.workerId === null) return;
    const max = options?.maxRedrives ?? MAX_DELIVERY_REDRIVES;
    const workerId = todo.workerId;
    const prior = priorMarkerObligations.get(workerId);
    durabilityBestEffort(
      `lost worker-gone obligation for ${workerId} could not be persisted`,
      () =>
        durability.writeWorkerMarker({
          workerId,
          parentSessionId: todo.sessionId,
          streamKey: todo.streamKey ?? workerId,
          title: todo.title,
          status: "error",
          transcriptRef: null,
          todoId: todo.id,
          redriveAttempts: max,
          delivered: false,
          ...(prior !== undefined ? { prior } : {}),
          ...(todo.external !== null ? { external: todo.external } : {}),
          startedAtMs: todo.createdAtMs,
          updatedAtMs: Date.now(),
        }),
    );
  }

  /**
   * Apply one host settle to a live roster record: the FSM transition plus
   * every side effect the terminal path owns (todo close, durable marker, wake
   * row, settle record, wake enqueue). Extracted from the host callback so the
   * rebuild path can replay a settle buffered during the adopt-before-rebuild
   * window through the exact same code.
   *
   * Returns false when the transition was illegal (double settle, post-abort
   * settle), which is also what makes a replay idempotent.
   */
  function applySettle(event: SettledEvent): boolean {
    const current = workers.get(event.workerId);
    if (current?.runId !== undefined && current.runId !== event.runId) return false;
    const next = transition(event.workerId, {
      type: "settled",
      status: event.status,
    });
    // Double settle and post-abort settles are ignored — never revive, never re-wake.
    if (next === undefined) return false;
    const record = workers.get(event.workerId);
    if (record === undefined) return false;
    if (event.transcriptRef !== undefined) {
      record.transcriptRef = event.transcriptRef;
    }
    // A settled worker has no delivery point left for a parked correction;
    // a retry timer for it must not fire against a terminal record.
    // S2: remember that the settle DISCARDED a correction, so the wake can say
    // the report does not contain it (the accept path already told the
    // dispatcher the steer was taken).
    if (steerQueue.peek(event.workerId) !== undefined) {
      record.steerDiscardedAtMs = Date.now();
    }
    steerQueue.clear(event.workerId);
    clearSteerRetry(event.workerId);
    undeliveredSteers.delete(event.workerId);
    steerBoundaryDeferred.delete(event.workerId);
    // Delivery may already have closed the ledger entry before this terminal
    // event landed (deliver_result can be called while the worker is still
    // running). Such a settle must neither write a fresh obligation marker nor
    // open a post-completion wake.
    const alreadyDelivered =
      record.todoId !== null &&
      todoLedger.get(record.todoId)?.delivered === true;
    // Aborted via settle: close the todo here; the wake still informs the dispatcher.
    // The marker obligation is closed too — nothing to reconstruct or deliver.
    if (event.status === "aborted") {
      cancelLinkedTodo(record);
      closeAbortedMarker(record);
    } else {
      // Lane V4: a worker can settle before any running edge ever lands (the
      // fixture that motivated this never emitted one). Promote the linked
      // item out of `pending` right here — the settle path, not a wake — so
      // the turn-end redrive can charge and deliver it instead of leaving it
      // pending forever behind a workerId the stale-pending prune won't
      // touch. The item stays OWED: this is not completion, and completed
      // still means delivered (ADR-0007). Pending-only, so a running edge
      // that already promoted it is a no-op.
      promoteSettledTodo(record);
      // Ticket 113: an inbox-origin worker's ERROR maps to a `failed` job
      // status. The todo itself stays open (the dispatcher still reports and
      // may re-plan), but the job dir gets its honest terminal signal from
      // the terminal path, delivery or not.
      if (event.status === "error" && !alreadyDelivered) {
        const external = todoExternalOf(record.todoId);
        if (external?.kind === "inbox") {
          fireInboxHook({
            kind: "failed",
            todoId: record.todoId ?? "",
            sessionId: record.parentSessionId,
            jobId: external.jobId,
            jobDir: external.jobDir,
            error: event.report,
          });
        }
      }
      if (durability !== undefined && !alreadyDelivered) {
        // Snapshot terminal status (+ transcript pointer) so a crash before
        // user delivery still lets a restart notice the undelivered result.
        // Ticket 113: the marker carries the inbox origin so a rebuild
        // re-creates the ledger link with it intact.
        //
        // Deliberately fire-and-forget, not awaited: `onWorkerSettled` is a
        // SYNCHRONOUS host callback, and the stock completion notice must keep
        // its current ordering relative to other settles. The
        // catch keeps a store failure from becoming an unhandled rejection;
        // the remaining window is a crash between a failed write and the
        // wake, which delivery redrive covers like any other undelivered
        // result.
        durabilityBestEffort(
          `worker marker for ${record.workerId} could not be written`,
          () =>
            durability.writeWorkerMarker(
              markerOf(record, todoExternalOf(record.todoId), deliveredOf(record.todoId)),
            ),
        );
      }
    }
    // Ticket 142: every settle is terminal, and a finished worker must not be
    // woken back (ticket 04: stop is for good). Drop the durable wake row and
    // the adapter's mirror. The worker OBLIGATION marker above is untouched —
    // a terminal result may still be owed a delivery (S4, ticket 58).
    forgetWorkerWake(record.workerId);
    // Ticket 115: the settle record is written BEFORE the wake is enqueued,
    // so a wait that races the wake still sees the record. Additive
    // bookkeeping read off this exact path — wake composition and ordering
    // are untouched.
    settleRecords.record(record.parentSessionId, {
      workerId: event.workerId,
      ...(record.runId !== undefined ? { runId: record.runId } : {}),
      status: event.status,
      resultText: clampReport(event.report, {
        transcriptRef: record.transcriptRef,
      }),
      settledAtMs: Date.now(),
    });
    // No plugin wake here: the host already pushes the stock completion
    // notice (source `subagent-settled`) to the parent, and that is the one
    // parent-visible result per settle. The settle record above is still
    // written so await_agent can read the result; delivery redrive stays the
    // separate, bounded lane.
    return true;
  }

  host.onWorkerSettled((event) => {
    // Ticket 142 race: the host adopted this worker back (a send landed
    // before the activation chain's rebuild finished), so the id is known but
    // its roster record does not exist yet. Losing the settle here would
    // rebuild the worker as live and keep its stream key occupied forever
    // even though it is provably done. Buffer it; the rebuild replays it as
    // soon as the record exists.
    if (
      workers.get(event.workerId) === undefined &&
      adoptedAwaitingMarker.has(event.workerId)
    ) {
      if (!pendingSettles.has(event.workerId)) {
        pendingSettles.set(event.workerId, event);
      }
      return;
    }
    applySettle(event);
  });

  /** Cancel a pending retry timer without touching the burst counter. */
  function cancelSteerRetryTimer(workerId: string): void {
    const cancel = steerRetryTimers.get(workerId);
    if (cancel === undefined) return;
    steerRetryTimers.delete(workerId);
    try {
      cancel();
    } catch {
      // A scheduler cancel failure must not break the delivery path.
    }
  }

  /** Cancel a pending retry timer and clear the burst counter for one worker. */
  function clearSteerRetry(workerId: string): void {
    cancelSteerRetryTimer(workerId);
    steerRetryAttempts.delete(workerId);
  }

  /**
   * Arm one bounded retry for a failed send. A worker that has gone idle emits
   * no further step boundary, so without this an accepted correction would
   * sit parked in `steering` forever. The bound is per failure burst; the next
   * real boundary (or the worker's next turn start) is still a fresh
   * opportunity after it is spent.
   *
   * Returns true when a retry is armed (or already armed), and false when the
   * burst budget is exhausted — the caller uses that to mark the ticket
   * undelivered for the dispatcher's per-turn reminder (ticket 296).
   */
  function scheduleSteerRetry(workerId: string): boolean {
    if (steerRetryTimers.has(workerId)) return true;
    const spent = steerRetryAttempts.get(workerId) ?? 0;
    if (spent >= steerMaxRetries) return false;
    steerRetryAttempts.set(workerId, spent + 1);
    const cancel = steerSchedule(() => {
      steerRetryTimers.delete(workerId);
      // `attemptSteerSend` owns its failure handling (no rejection escapes).
      // `fromRetry` keeps the burst counter: resetting it here would make the
      // bound infinite.
      void attemptSteerSend(workerId, true);
    }, steerRetryDelayMs);
    steerRetryTimers.set(workerId, cancel);
    return true;
  }

  /**
   * Deliver the latest parked steer at a step boundary (or on a retry).
   * PEEK + send + conditional pop: the correction survives until the send
   * resolves, so a rejected send never leaves the worker stuck in `steering`
   * with the accepted correction gone. On success only OUR message is popped —
   * a newer steer that replaced the slot mid-send stays parked and the worker
   * stays `steering`. It is delivered by the next boundary, or immediately
   * when its own boundary already arrived during this send (ticket 195).
   *
   * Re-entrant boundaries are skipped while a send is in flight: two
   * boundaries inside one send window are one delivery point, and sending
   * twice would deliver the same correction twice. A skipped boundary is
   * remembered so a newer correction parked during the window is not stranded.
   */
  function attemptSteerSend(
    workerId: string,
    fromRetry = false,
  ): Promise<void> | undefined {
    const record = workers.get(workerId);
    if (record === undefined || record.status !== "steering") {
      clearSteerRetry(workerId);
      // Nothing is pending for a non-steering worker: any earlier
      // "undelivered" mark is settled (ticket 296).
      undeliveredSteers.delete(workerId);
      steerSendInFlight.delete(workerId);
      steerBoundaryDeferred.delete(workerId);
      return undefined;
    }
    const pending = steerQueue.peek(workerId);
    if (pending === undefined) {
      clearSteerRetry(workerId);
      undeliveredSteers.delete(workerId);
      steerSendInFlight.delete(workerId);
      steerBoundaryDeferred.delete(workerId);
      return undefined;
    }
    if (steerSendInFlight.has(workerId)) {
      // Ticket 195: remember that this boundary was consumed inside the send
      // window. If a newer correction replaced the slot meanwhile, the
      // success continuation below must deliver it — no later boundary is
      // guaranteed to arrive.
      steerBoundaryDeferred.add(workerId);
      return undefined;
    }
    // A real boundary supersedes an armed retry and starts a fresh burst; a
    // timer-driven retry keeps the burst counter so the bound is finite.
    if (fromRetry) {
      cancelSteerRetryTimer(workerId);
    } else {
      clearSteerRetry(workerId);
    }
    steerSendInFlight.add(workerId);
    const onFailure = (error: unknown): void => {
      steerSendInFlight.delete(workerId);
      // The failed send keeps its parked correction, and the retry (or the
      // next boundary) is its delivery path; a deferred boundary is spent.
      steerBoundaryDeferred.delete(workerId);
      // The correction was never delivered, so it remains parked (or was
      // already replaced by a newer one — last-wins). The worker stays
      // `steering`; the retry below (and the next boundary) try again. Never
      // reject out of the callback: the host's boundary hook must not see an
      // unhandled rejection.
      warnBestEffort(
        `steer for ${workerId} could not be delivered; it stays parked`,
        error,
      );
      if (!scheduleSteerRetry(workerId)) {
        // Ticket 296: retries are spent and the correction is still parked.
        // Keep the ticket, but tell the dispatcher it is undelivered; the
        // worker's next turn start (or any later boundary) re-arms delivery.
        undeliveredSteers.add(workerId);
      }
    };
    let result: void | Promise<void>;
    try {
      result = host.sendMessage(workerId, wrapParentCorrection(pending));
    } catch (error) {
      onFailure(error);
      return undefined;
    }
    return Promise.resolve(result).then(
      () => {
        steerSendInFlight.delete(workerId);
        clearSteerRetry(workerId);
        const replaced = steerQueue.peek(workerId) !== pending;
        if (!replaced) steerQueue.pop(workerId);
        // A newer correction arrived while this send was in flight. Its step
        // boundary may already have arrived and been skipped: if so, this is
        // its delivery opportunity, so drain it now rather than stranding it
        // until an unrelated later boundary. With no newer correction the
        // worker is back to `running`.
        if (steerQueue.peek(workerId) === undefined) {
          // Ticket 296: the correction landed; the reminder line goes away.
          undeliveredSteers.delete(workerId);
          steerBoundaryDeferred.delete(workerId);
          transition(workerId, { type: "steer-injected" });
        } else if (steerBoundaryDeferred.delete(workerId)) {
          void attemptSteerSend(workerId);
        }
      },
      onFailure,
    );
  }

  host.onStepBoundary((workerId) => attemptSteerSend(workerId));

  /**
   * The one release implementation behind both public shapes. The boolean
   * shape cannot distinguish "nothing was held" from "the store refused the
   * drop"; that distinction is what lets `stop_worker` report a real store
   * failure instead of claiming the worker is unknown.
   */
  async function releaseHold(
    workerId: string,
  ): Promise<UnknownStateReleaseOutcome> {
    const hold = unknownStateHolds.get(workerId);
    if (hold === undefined) {
      return {
        ok: false,
        reason: "not-held",
        detail: `no unknown-state hold for worker ${workerId}`,
      };
    }
    // S3 (review finding 9): this row may be the prior run's only durable
    // trace. Releasing the hold deletes the row; refusing is honest and keeps
    // the finished-but-undelivered result recoverable.
    const prior = priorMarkerObligations.get(workerId);
    if (prior !== undefined && !prior.delivered) {
      return {
        ok: false,
        reason: "prior-obligation-owed",
        detail:
          `worker ${workerId} still carries a prior run's undelivered result (todo ${prior.todoId}); ` +
          "releasing the hold would delete its only durable row. Deliver that result first, then release.",
      };
    }
    // Drop the marker FIRST, while the in-memory hold still exists. The
    // in-memory release alone would unblock this boot but the marker would
    // rebuild the hold on the next activation — an unresolvable-remedy
    // loop, which is worse than the block it fixes. Deleting memory first
    // made a store failure leave exactly that disagreement (memory says
    // released, disk says held); on failure the hold is kept and
    // `hold-release-failed` reports that nothing was released.
    if (durability !== undefined) {
      try {
        await Promise.resolve(durability.deleteWorkerMarker(workerId));
      } catch (error) {
        warnBestEffort(
          `worker marker for ${workerId} could not be dropped; the hold was not released`,
          error,
        );
        return {
          ok: false,
          reason: "hold-release-failed",
          detail:
            `the durable marker for ${workerId} could not be dropped; ` +
            `the stream key is still held and the release can be retried`,
        };
      }
      // Ticket 142: the marker deletion answers "no delivery is owed"; the
      // wake row answers "this id is a worker we can wake" and must go too,
      // or the hold would be released while a send could still resurrect the
      // worker the dispatcher just abandoned.
      try {
        await Promise.resolve(durability.deleteWorkerSession?.(workerId));
      } catch (error) {
        warnBestEffort(
          `worker session row for ${workerId} could not be dropped`,
          error,
        );
      }
    }
    unknownStateHolds.delete(workerId);
    // The adapter's mirror goes with it, for the same reason.
    try {
      host.forgetWorkerWake?.(workerId);
    } catch {
      // Mirror failures never break the release.
    }
    return { ok: true };
  }

  /**
   * Lane A2c2 (ticket 142 follow-up): is this unknown-state hold
   * DORMANT-RESUMABLE, i.e. does the durable wake path still own it?
   *
   * The restart sweep exists to clear holds nobody can ever resolve. That is
   * only true of a BARE live-status marker: with no wake identity,
   * `steerWorker`/`message_agent` refuse the id and the child can never be
   * brought back. A hold with wake evidence is the opposite — the owner
   * ruling keeps children wake-able by send — and releasing it would delete
   * exactly the rows that cold resume needs.
   *
   * The discriminator is durable resumability evidence. Two probes, each one
   * something the dormant-wake path itself reads; either answering preserves
   * the hold:
   *
   * 1. `findDurableWorker` — the adapter's warm mirror of the
   *    `worker_sessions` table (`workerSessionMark`), which is the very
   *    question the send fence asks. Present means a send is ACCEPTED and
   *    `wakeDormantWorker` is issued.
   * 2. the durable `worker_sessions` ROW itself (`readWorkerSession`). The
   *    mirror is warmed by `refreshWorkerSessionMarks`, which the plugin
   *    starts AFTER this sweep, so on activation the mirror can still be
   *    cold while the row is durable. Store truth must be consulted directly
   *    or every restart would drop the row the wake path needs before the
   *    mirror ever sees it.
   *
   * A bare marker (neither answer) is stale and may be released. A store
   * read failure proves nothing, so it PRESERVES the hold (fail-safe: a
   * wrongly kept hold costs one stream key until the next sweep; a wrongly
   * dropped one destroys the worker for good). A store with no
   * `readWorkerSession` seam is the pre-142 shape: no wake identity exists,
   * so the marker really is bare.
   */
  async function holdIsDormantResumable(workerId: string): Promise<boolean> {
    // The synchronous fence evidence first: no store round-trip when the
    // adapter already answers, and this is the same authority a send uses.
    if (findDurableWorker?.(workerId) !== undefined) return true;
    if (durability === undefined) return false;
    if (durability.readWorkerSession === undefined) return false;
    try {
      const row = await Promise.resolve(
        durability.readWorkerSession(workerId),
      );
      return row !== undefined;
    } catch (error) {
      warnBestEffort(
        `worker session row for ${workerId} could not be read; the hold was kept`,
        error,
      );
      return true;
    }
  }

  /**
   * Close every queued wake owned by a just-delivered obligation.
   *
   * Delivery is the terminal event for these notices: a settle or redrive
   * queued before `deliver_result` must not open a turn after it. The redrive
   * flag is dropped only when no other landed-undelivered item remains, so
   * closing one obligation never strands another's retry.
   */
  function dropQueuedWakesForDelivered(todo: TodoItem): void {
    if (todo.workerId !== null) {
      wakeBus.dropSettledWorker(todo.sessionId, todo.workerId);
    }
    const otherOwed = todoLedger.list(todo.sessionId).some((item) => {
      if (item.status !== "in_progress" || item.delivered) return false;
      if (item.workerId === null) return false;
      const worker = workerRecordForTodo(item);
      return worker !== undefined && isTerminalStatus(worker.status);
    });
    if (!otherOwed) {
      wakeBus.dropPendingRedrive(todo.sessionId);
    }
  }

  return {
    async spawnWorker(request: SpawnRequest): Promise<SpawnResult> {
      const streamKeyId = liveStreamKeyId(
        request.parentSessionId,
        request.streamKey,
      );
      const existingId = liveByStreamKey.get(streamKeyId);
      if (existingId !== undefined) {
        return {
          ok: false,
          reason: "duplicate-stream-key",
          detail: `stream key "${request.streamKey}" already has a running worker (${existingId})`,
        };
      }
      // Ticket 109: reserve the key synchronously, BEFORE any await. Between
      // the check above and the registration below sits `await
      // host.spawnWorker`; without the reservation two concurrent spawns on
      // the same key could both pass the check (check-then-set window). A
      // concurrent duplicate is refused with the existing duplicate-stream-key
      // error, unchanged shape.
      if (inFlightStreamKeys.has(streamKeyId)) {
        return {
          ok: false,
          reason: "duplicate-stream-key",
          detail: `stream key "${request.streamKey}" already has a spawn in flight`,
        };
      }
      inFlightStreamKeys.add(streamKeyId);
      try {
        // Ticket 59 (register B-1): a stream key held by a worker that was live
        // at crash time is NOT free. We hold no interrupt handle for it, so we
        // cannot prove it stopped — and "cannot prove it stopped" must not
        // silently become "assume it stopped". Refusing is the safe half; the
        // surfacing half is the restart notice and `check_workers`.
        // ADR-0019: the check is session-scoped — the uniqueness domain of a
        // model-authored stream key is the dispatcher session.
        const hold = findUnknownStateHold(request.parentSessionId, request.streamKey);
        if (hold !== undefined) {
          return {
            ok: false,
            reason: "stream-key-held-by-unknown-state",
            detail:
              `stream key "${request.streamKey}" is still held by ${hold.workerId}, ` +
              `whose state is unknown since the restart; resolve that worker (or use a new stream key) before re-dispatching onto this stream`,
          };
        }
        // Ticket 120: the record must exist BEFORE the child can emit its
        // first `agent/status: running`, which the host delivers from inside
        // `startActivation` — i.e. before `host.spawnWorker` resolves. The
        // host commits its id through `onWorkerId` and the record lands there.
        //
        // `register` is the ONE place a worker record is created for this
        // spawn. It runs from the callback, or (for a host that commits no id
        // up front) from the post-resolve path below — never both for one id,
        // so an early `running` edge can never be overwritten by a second
        // `spawned` record.
        //
        // The todo↔worker link stays in the post-resolve path: it is not
        // needed for the FSM or for `noteTurnStarted` (which reads the
        // record's own `todoId`), and a failed spawn must leave the ledger
        // untouched.
        let announcedId: string | null = null;
        // The host reports the stock activation name after `startActivation`
        // resolves, which can be before this core registered the id on hosts
        // that do not call `onWorkerId` up front. Hold it here and apply it to
        // the record as soon as registration lands.
        const pendingNames = new Map<string, string>();
        const rememberName = (id: string, name: string): void => {
          const normalized = workerNameFromStock(id, name);
          if (normalized === null) return;
          const record = workers.get(id);
          if (record !== undefined) {
            workers.set(id, { ...record, name: normalized });
          } else {
            pendingNames.set(id, normalized);
          }
        };
        const register = (id: string): void => {
          if (id === "" || announcedId !== null) return;
          announcedId = id;
          workers.set(id, {
            workerId: id,
            parentSessionId: request.parentSessionId,
            streamKey: request.streamKey,
            title: request.title,
            status: "spawned",
            startedAtMs: Date.now(),
            toolCallCount: 0,
            transcriptRef: null,
            todoId: request.todoId ?? null,
            // Fresh obligation: the settle wake is its first delivery chance,
            // so no redrive has been spent yet (ticket 58).
            redriveAttempts: 0,
          });
          // NOTE: `liveByStreamKey` is deliberately NOT set here. Ticket 109's
          // in-flight reservation already guards the concurrent-spawn window
          // and is what the duplicate check must keep reporting ("spawn in
          // flight", not "already has a running worker"). The FSM does not
          // read that map; only the terminal transition does, and the
          // post-resolve path re-checks for a settle that won the race.
        };
        /**
         * Undo a registration whose spawn then failed: no worker, no roster
         * row, no stream-key hold. The previous code created none of these
         * before the spawn resolved; a reserved id must not change that.
         */
        const unregister = (): void => {
          if (announcedId === null) return;
          const id = announcedId;
          announcedId = null;
          workers.delete(id);
          if (liveByStreamKey.get(streamKeyId) === id) {
            liveByStreamKey.delete(streamKeyId);
          }
        };
        let workerId: string;
        try {
          workerId = await host.spawnWorker(request.prompt, {
            parentSessionId: request.parentSessionId,
            streamKey: request.streamKey,
            title: request.title,
            ...(request.credentialNames !== undefined
              ? { credentialNames: request.credentialNames }
              : {}),
            // Ticket 285: the resolved route for THIS worker, forwarded only
            // when the tool actually resolved one. Omitting the key keeps a
            // host that does not implement the option on exactly today's
            // inheritance path (the leader's worker default, then its own
            // live route).
            ...(request.model !== undefined ? { model: request.model } : {}),
            // Ticket 120: the host calls this the moment the worker id is fixed
            // — before the child can emit `agent/created` or its first
            // `agent/status: running` (both fire inside `startActivation`).
            onWorkerId: register,
            // Stock board identity (`ownerName`). The host reports the name the
            // activation actually received; the core never derives one.
            onWorkerName: rememberName,
          });
        } catch (error) {
          unregister();
          throw error;
        }
        // Hosts that commit no id up front land here; the state is exactly the
        // pre-120 one (nothing could have been observed before this point).
        register(workerId);
        const reportedName = pendingNames.get(workerId);
        if (reportedName !== undefined) {
          pendingNames.delete(workerId);
          const record = workers.get(workerId);
          if (record !== undefined) {
            workers.set(workerId, { ...record, name: reportedName });
          }
        }
        if (announcedId !== null && announcedId !== workerId) {
          // A host that announced one id and resolved another must not leave
          // the announced record behind as a phantom on the roster. Not
          // reachable through the documented contract; handled because a
          // live child exists and a throw here would report a failed spawn
          // for work that is running.
          const announced = announcedId;
          const moved = workers.get(announced);
          workers.delete(announced);
          if (moved !== undefined) {
            workers.set(workerId, { ...moved, workerId });
          }
          if (liveByStreamKey.get(streamKeyId) === announced) {
            liveByStreamKey.set(streamKeyId, workerId);
          }
          announcedId = workerId;
        }
        const record = workers.get(workerId);
        if (record === undefined) {
          throw new Error(
            `CordisDshHost: spawn resolved without a registered worker (${workerId})`,
          );
        }
        // Structural todo↔worker link at spawn (ADR-0007). Status stays
        // pending until the worker starts (noteTurnStarted), unless that
        // already happened while the spawn was in flight.
        if (request.todoId !== undefined) {
          todoLedger.linkWorker(request.todoId, workerId, request.streamKey);
        }
        // The stream key is held for a LIVE worker only. A worker that
        // settled while the spawn was in flight has already run the terminal
        // path (which could not see the mapping yet), so it must not take the
        // key now — the same outcome the pre-120 ordering had.
        if (!isTerminalStatus(record.status)) {
          liveByStreamKey.set(streamKeyId, workerId);
        }
        // Obligation marker (ADR-0006): minimum-to-reconstruct, written at
        // spawn through the host storage seam. Awaited so the marker exists
        // before the spawn resolves — but BEST-EFFORT: the host already
        // accepted the spawn, so a store failure is logged, never rethrown
        // as a failed spawn (which would also report a dead spawn for a live
        // child and hold the stream key). Ticket 113: the inbox origin rides
        // the marker so a rebuild can re-create the ledger link with it.
        //
        // A worker that already SETTLED while the spawn was in flight is
        // skipped: its settle path wrote the terminal marker, and rewriting
        // a live snapshot here would be a stale overwrite.
        //
        // The status comes from the CURRENT record: an early `running` edge
        // may already have advanced it while the spawn was in flight, and a
        // live snapshot still holds the stream key across a restart.
        if (durability !== undefined) {
          if (!isTerminalStatus(record.status)) {
            try {
              await Promise.resolve(
                durability.writeWorkerMarker(
                  markerOf(record, todoExternalOf(record.todoId), deliveredOf(record.todoId)),
                ),
              );
            } catch (error) {
              warnBestEffort(
                `worker marker for ${workerId} could not be written`,
                error,
              );
            }
          }
          // Ticket 142: the durable WAKE identity, beside the obligation
          // marker but a separate row with a separate lifecycle. Written at
          // the same moment (after the spawn resolved — there is no id to key
          // on before that) so a send to this worker can wake it after a
          // restart. A store without the table keeps the pre-142 refusal.
          //
          // The host mirror is fed FIRST, synchronously, so a send arriving
          // before the store write settles already sees the mark (same rule
          // as the dispatcher mark).
          //
          // A worker that already SETTLED while the spawn was in flight is
          // skipped: the settle path dropped its wake row, and re-writing it
          // here would make a finished worker wake-able again (ticket 04).
          if (!isTerminalStatus(record.status)) {
            try {
              host.rememberWorkerWake?.(workerId, request.parentSessionId);
            } catch {
              // A mirror failure must not break an accepted spawn.
            }
            try {
              await Promise.resolve(
                durability.writeWorkerSession?.({
                  sessionId: workerId,
                  parentSessionId: request.parentSessionId,
                }),
              );
            } catch (error) {
              // The host already accepted the spawn; a store failure must
              // never read as a refusal. The lost row is the accepted crash
              // window, one step wider.
              try {
                console.warn(
                  `[multitask-dispatcher] worker session row for ${workerId} could not be written:`,
                  error,
                );
              } catch {
                // A broken console must not break the spawn either.
              }
            }
          }
        }
        notifyRosterChanged(request.parentSessionId);
        return { ok: true, workerId };
      } finally {
        // Ticket 109: the reservation is a spawn-in-flight marker, not a
        // lease — released on every terminal path (success, hold refusal,
        // host error) so the key's state is exactly what the roster says.
        inFlightStreamKeys.delete(streamKeyId);
      }
    },

    async abortWorker(workerId: string): Promise<StopResult> {
      const record = workers.get(workerId);
      if (record === undefined) {
        throw new Error(`unknown worker: ${workerId}`);
      }
      if (isTerminalStatus(record.status)) {
        // Already settled (or previously stopped) — refuse without interrupting.
        // The completion that already arrived was delivered through the normal
        // settle path; this refusal does not undo it. Decision 6a: the owed
        // obligation is named so the refusal is actionable (deliver_result).
        return {
          ok: false,
          reason: "already-settled",
          detail: alreadySettledDetail(record),
        };
      }
      const next = transition(workerId, { type: "aborted" });
      if (next === undefined) {
        // Race: the worker became terminal between the check and the transition.
        return {
          ok: false,
          reason: "already-settled",
          detail: alreadySettledDetail(record),
        };
      }
      // Drop any parked steer — nothing is kept for a later revival.
      steerQueue.clear(workerId);
      clearSteerRetry(workerId);
      undeliveredSteers.delete(workerId);
      steerBoundaryDeferred.delete(workerId);
      // Aborted → cancelled on the ledger (and pruned; dsh has no cancelled).
      cancelLinkedTodo(record);
      // Marker obligation closed: nothing to deliver after a restart —
      // except a prior run still carried on the same row (finding 9).
      closeAbortedMarker(record);
      // Ticket 142: and the wake identity goes with it — a stopped worker is
      // not wake-able (ticket 04). Done BEFORE the interrupt so a settle that
      // races the stop cannot leave a row behind either.
      forgetWorkerWake(workerId);
      // Mark first, then interrupt: a late host settle must not revive the worker.
      // The stop path never sends a user-facing message.
      try {
        await host.interruptWorker(workerId);
      } catch (error) {
        // The abort is already COMMITTED (terminal status, parked steer
        // dropped, markers closed). A host interrupt failure cannot undo
        // that, and reporting a failed stop would be a lie about the state
        // the core now holds; it is logged instead.
        warnBestEffort(`interrupt for stopped worker ${workerId} failed`, error);
      }
      return { ok: true };
    },

    async steerWorker(workerId: string, message: string): Promise<SteerResult> {
      const record = workers.get(workerId);
      if (record === undefined) {
        // Ticket 142 (owner ruling 2026-10-22 — children half): a worker id
        // this plugin durably spawned is not unknown just because it carries
        // no roster record. It is dormant — a live marker became an
        // unknown-state hold at rebuild, or the child was never re-announced
        // this boot — so the correction is ACCEPTED and the host cold-resumes
        // the session through `wakeDormantWorker`. An id with NO durable row
        // keeps the shipped refusal, byte-identical to before this ticket.
        const durable = findDurableWorker?.(workerId);
        if (durable !== undefined) {
          const wake = host.wakeDormantWorker;
          if (wake !== undefined) {
            // Accepted either way: the mark is the whole permission. A wake
            // that cannot be issued is the host's to log (it keeps the text
            // parked for the next activation); it never becomes a refusal.
            await wake.call(host, workerId, wrapParentCorrection(message));
            return { ok: true, dormant: true };
          }
        }
        return {
          ok: false,
          reason: "unknown-worker",
          detail: `unknown worker: ${workerId}`,
        };
      }
      // Only a live mid-work worker can be steered. Spawned has not started;
      // terminal states may already be done. Never silently recreate.
      if (record.status !== "running" && record.status !== "steering") {
        return {
          ok: false,
          reason: "not-running",
          detail: `worker ${workerId} is not running; it may already be done`,
        };
      }

      // Single-slot last-wins: replaces any undelivered steer for this worker.
      steerQueue.park(workerId, message);

      if (record.status === "running") {
        transition(workerId, { type: "steer-received" });
        try {
          await host.interruptWorker(workerId);
        } catch (error) {
          // The steer is already ACCEPTED (parked, `steering`): the interrupt
          // only makes the delivery point arrive sooner, and the host's own
          // step boundary still delivers it. A rejected stop never turns an
          // accepted correction into a failed steer.
          warnBestEffort(
            `interrupt for steered worker ${workerId} failed; the correction stays parked`,
            error,
          );
        }
        // A settle may have raced the interrupt — a terminal worker keeps no
        // parked steer. A worker back in `running` is NOT terminal: that is a
        // successful delivery of an EARLIER steer, and this call's newer
        // correction must stay parked for the next boundary. Clearing on
        // "not steering" would drop that newer correction (the bug this
        // guard replaces).
        const current = workers.get(workerId);
        if (current !== undefined && isTerminalStatus(current.status)) {
          // S2: the parked correction has no delivery point left. Record the
          // discard (applySettle normally does it first) and tell the caller
          // the truth instead of returning a bare accepted.
          if (steerQueue.peek(workerId) !== undefined) {
            current.steerDiscardedAtMs = Date.now();
          }
          const discarded = current.steerDiscardedAtMs !== undefined;
          steerQueue.clear(workerId);
          clearSteerRetry(workerId);
          undeliveredSteers.delete(workerId);
          steerBoundaryDeferred.delete(workerId);
          if (discarded) return { ok: true, dropped: true };
        }
      }
      // Already steering: a delivery is pending; it will pick up this message.
      return { ok: true };
    },

    noteTurnStarted(workerId: string): void {
      if (!workers.has(workerId)) {
        // Ticket 190: the edge can land after the host adopted this worker but
        // before the rebuild's marker read resolves. Buffer it exactly like a
        // settle; the rebuild replays it onto the record it creates. An id with
        // no adoption evidence is still ignored.
        if (adoptedAwaitingMarker.has(workerId)) {
          pendingTurnStarts.add(workerId);
        }
        return;
      }
      applyTurnStarted(workerId);
      // Ticket 296: a correction whose bounded retries were exhausted gets
      // one more delivery attempt at the worker's next turn start. The
      // worker is live again, so a transient host refusal must not strand an
      // accepted correction for the rest of its life. `fromRetry` keeps the
      // spent burst counter: this is one re-armed attempt, not a new budget.
      if (workers.get(workerId)?.status === "steering") {
        void attemptSteerSend(workerId, true);
      }
    },

    reclaimWorker(workerId: string, parentSessionId: string): boolean {
      // Ticket 142: a host announcement brought this session back. Only a held
      // id is adopted — a worker already on the roster (or one this core never
      // saw) is left exactly as it is, so a re-announcement cannot reset a
      // live record's status, stream key, or redrive budget.
      const hold = unknownStateHolds.get(workerId);
      if (hold === undefined) {
        // A worker already on the roster needs nothing (the host re-announced
        // a live session). One this core has not seen yet may be a
        // send-before-rebuild: the host has just proved the worker live, so
        // remember it and let the pending rebuild restore a live record
        // instead of turning that evidence into a stream-key hold.
        if (!workers.has(workerId)) {
          adoptedAwaitingMarker.set(workerId, parentSessionId);
        }
        return false;
      }
      if (hold.parentSessionId !== parentSessionId) return false;
      adoptedAwaitingMarker.delete(workerId);
      unknownStateHolds.delete(workerId);
      workers.set(workerId, {
        workerId,
        parentSessionId,
        streamKey: hold.streamKey,
        title: hold.title,
        // The host re-created the session; it has not taken a turn yet in this
        // process, so `spawned` is the honest starting state — the first
        // `agent/status: running` advances it exactly like a fresh spawn.
        status: "spawned",
        // The hold carried no clock: elapsed time is measured from the new
        // activation rather than invented.
        startedAtMs: Date.now(),
        toolCallCount: 0,
        transcriptRef: hold.transcriptRef,
        todoId: hold.todoId,
        // The durable marker's spent budget rides the hold (D-5): a reclaim
        // must not hand the same obligation a fresh set of redrives.
        redriveAttempts: hold.redriveAttempts ?? 0,
        ...(hold.runId !== undefined ? { runId: hold.runId } : {}),
      });
      // The roster is back but the ledger is not: recreate the item the
      // marker links to, exactly like the terminal rebuild path. A worker
      // the hold reports as not-yet-started has a pending item; anything
      // later was already in progress.
      restoreLedgerLink({
        workerId,
        sessionId: parentSessionId,
        title: hold.title,
        streamKey: hold.streamKey,
        todoId: hold.todoId,
        status:
          hold.lastKnownStatus === "spawned" ? "pending" : "in_progress",
        redriveAttempts: hold.redriveAttempts ?? 0,
        // Ticket 113: the hold carried the marker's inbox origin, so the
        // reclaimed item keeps its delivery routing and re-present dedupe.
        ...(hold.external !== undefined ? { external: hold.external } : {}),
      });
      // The stream key is held again by a LIVE worker — the same invariant a
      // fresh spawn establishes, and the reason ticket 59 exists.
      liveByStreamKey.set(
        liveStreamKeyId(parentSessionId, hold.streamKey),
        workerId,
      );
      notifyRosterChanged(parentSessionId);
      return true;
    },

    /**
     * Lane A2a: put a STOCK-spawned child on the same contract a spawn
     * establishes. See the interface doc; every piece here reuses the spawn
     * path's internals (ledger create/link, roster map, marker projection,
     * wake-row mirror) rather than cloning them.
     */
    adoptSpawnedWorker(request: AdoptSpawnedWorkerRequest): boolean {
      const workerId = request.workerId;
      const parentSessionId = request.parentSessionId;
      if (workerId === "" || parentSessionId === "") return false;
      const previous = workers.get(workerId);
      const runId = request.runId;
      if (runId !== undefined && runId.length === 0) return false;
      if (priorWorkerRuns.get(workerId)?.has(runId ?? "")) return false;
      if (previous !== undefined) {
        if (previous.parentSessionId !== parentSessionId) return false;
        // agent/created adopts first; its first trusted native start binds identity.
        if (previous.runId === undefined && runId !== undefined && !isTerminalStatus(previous.status)) {
          previous.runId = runId;
          // The first adoption runs inside `agent/created`, before the stock
          // manager has published the child's activation, so its name read can
          // be null. `subagent/start` re-registers the same run once
          // `namesOf(child).self` is readable; adopt that native name now.
          const boundName = workerNameFromStock(workerId, request.name);
          if (boundName !== null) previous.name = boundName;
          if (durability !== undefined) {
            durabilityBestEffort(
              `worker marker for ${workerId} could not be tagged`,
              () => durability.writeWorkerMarker(markerOf(previous, todoExternalOf(previous.todoId), deliveredOf(previous.todoId))),
            );
            durabilityBestEffort(
              `worker session row for ${workerId} could not be tagged`,
              () => durability.writeWorkerSession?.({ sessionId: workerId, parentSessionId, runId }),
            );
          }
          return false;
        }
        // Only a verified DIFFERENT execution may replace a terminal projection.
        if (runId === undefined || previous.runId === runId || !isTerminalStatus(previous.status)) return false;
      }

      const label = request.label?.trim();
      const name = workerNameFromStock(workerId, request.name);
      const title =
        label !== undefined && label.length > 0
          ? label
          : `Worker ${workerId.slice(0, 8)}`;
      // The child session id IS this worker's identity, and a stock child has
      // no model-authored stream key to collide with: using the id keeps the
      // durable marker's / restart notice's identity truthful. Deliberately
      // NOT entered in `liveByStreamKey` — a stock child never went through
      // the spawn tool's stream reservation.
      const streamKey = workerId;
      // Ledger first: the record points at the item, and a ledger failure must
      // leave no half-registered worker behind.
      const todo = todoLedger.create({
        sessionId: parentSessionId,
        title,
        status: "pending",
      });
      const record: WorkerRecord = {
        workerId,
        parentSessionId,
        streamKey,
        title,
        status: "spawned",
        startedAtMs: Date.now(),
        toolCallCount: 0,
        transcriptRef: null,
        todoId: todo.id,
        redriveAttempts: 0,
        ...(name !== null ? { name } : {}),
        ...(runId !== undefined ? { runId } : {}),
      };
      if (previous !== undefined) {
        let history = priorWorkerRuns.get(workerId);
        if (history === undefined) {
          history = new Map<string, WorkerRecord>();
          priorWorkerRuns.set(workerId, history);
        }
        // An untagged prior run still owes its result: keep it under a
        // synthetic key so the slot/notice logic (and rebuild) never drop it
        // just because the native run id was never bound.
        history.set(
          previous.runId ?? "prior:" + (previous.todoId ?? previous.workerId),
          previous,
        );
        // S3: the marker row is keyed by workerId and is about to be
        // overwritten, so the single `prior` slot carries the oldest still-
        // owed prior obligation. A newer still-owed one (this `previous`)
        // keeps its own obligation open and is surfaced through the notice.
        const owed = [...history.values()]
          .map((run) => priorObligationOf(run))
          .filter((slot): slot is DurablePriorObligation => slot !== undefined)
          .sort((a, b) => a.startedAtMs - b.startedAtMs);
        const slot = owed[0];
        if (slot !== undefined) priorMarkerObligations.set(workerId, slot);
        const previousTodo = owedTodoOf(previous);
        if (previousTodo !== undefined) {
          queueContinuationNotice(parentSessionId, workerId, previousTodo);
        }
      }
      workers.set(workerId, record);
      // The structural link a spawn establishes at registration (ADR-0007).
      todoLedger.linkWorker(todo.id, workerId, streamKey);
      // The same two durable rows `spawnWorker` writes, best-effort: a store
      // failure must never turn the host's create path into an error (the
      // child is already live). Host mirror first, synchronously, so a send
      // arriving before the store write settles already sees the wake identity.
      if (durability !== undefined) {
        try {
          host.rememberWorkerWake?.(workerId, parentSessionId);
        } catch {
          // A mirror failure must not break the adoption.
        }
        durabilityBestEffort(
          `worker marker for ${workerId} could not be written`,
          () => durability.writeWorkerMarker(markerOf(record, null, deliveredOf(record.todoId))),
        );
        durabilityBestEffort(
          `worker session row for ${workerId} could not be written`,
          () =>
            durability.writeWorkerSession?.({
              sessionId: workerId,
              parentSessionId,
              ...(runId !== undefined ? { runId } : {}),
            }),
        );
      }
      notifyRosterChanged(parentSessionId);
      return true;
    },

    noteSteerReceived(workerId: string): void {
      transition(workerId, { type: "steer-received" });
    },

    noteSteerInjected(workerId: string): void {
      transition(workerId, { type: "steer-injected" });
    },

    noteToolCall(workerId: string): void {
      const record = workers.get(workerId);
      if (record === undefined) return;
      record.toolCallCount += 1;
    },

    listWorkers(parentSessionId: string): WorkerSummary[] {
      const now = Date.now();
      return [...workers.values()]
        .filter((worker) => worker.parentSessionId === parentSessionId)
        .map((worker) => ({
          workerId: worker.workerId,
          parentSessionId: worker.parentSessionId,
          streamKey: worker.streamKey,
          title: worker.title,
          ...(worker.name !== undefined ? { name: worker.name } : {}),
          status: worker.status,
          startedAtMs: worker.startedAtMs,
          elapsedMs: Math.max(0, now - worker.startedAtMs),
          toolCallCount: worker.toolCallCount,
          transcriptRef: worker.transcriptRef,
          todoId: worker.todoId,
          ...(worker.steerDiscardedAtMs !== undefined
            ? { steerDiscardedAtMs: worker.steerDiscardedAtMs }
            : {}),
        }));
    },

    takeContinuationNotices(
      parentSessionId: string,
    ): readonly ContinuationNotice[] {
      const queued = continuationNotices.get(parentSessionId);
      if (queued === undefined) return [];
      continuationNotices.delete(parentSessionId);
      return queued;
    },

    cancelledTodoOf(todoId: string): TodoItem | undefined {
      return cancelledTodoTombstones.get(todoId);
    },

    undeliveredSteerCorrections(
      parentSessionId: string,
    ): readonly UndeliveredSteerCorrection[] {
      const rows: UndeliveredSteerCorrection[] = [];
      for (const workerId of undeliveredSteers) {
        const record = workers.get(workerId);
        if (record === undefined || record.parentSessionId !== parentSessionId) {
          continue;
        }
        rows.push({ workerId, title: record.title });
      }
      return rows;
    },

    getWorker(workerId: string, runId?: string): WorkerRecord | undefined {
      const current = workers.get(workerId);
      if (runId === undefined || current?.runId === runId) return current;
      return priorWorkerRuns.get(workerId)?.get(runId);
    },

    durableWorkerParent(workerId: string): string | undefined {
      return findDurableWorker?.(workerId)?.parentSessionId;
    },

    createTodo(input: CreateTodoInput): TodoItem {
      return todoLedger.create(input);
    },

    enqueueExternalJob(
      input: EnqueueExternalJobInput,
    ): EnqueueExternalJobResult {
      // Idempotent per session (ticket 113): a ledger item for this job
      // means the job was already presented — never a duplicate todo, never
      // a second wake for one job. Re-presentation after a restart works
      // because the fresh core's ledger is empty (or the rebuilt item came
      // from the marker and dedupes here all the same).
      const existing = todoLedger
        .list(input.sessionId)
        .find(
          (todo) =>
            todo.external?.kind === "inbox" &&
            todo.external.jobId === input.jobId,
        );
      if (existing !== undefined) {
        return { ok: false, reason: "duplicate-job" };
      }
      const todo = todoLedger.create({
        sessionId: input.sessionId,
        title: input.title ?? `Inbox job ${input.jobId}`,
        status: "pending",
        external: { kind: "inbox", jobId: input.jobId, jobDir: input.jobDir },
      });
      // The wake carries the payload; the ledger is never sent into a
      // worker or the bus (ADR-0007). Background rank + coalescing apply
      // inside the bus exactly as they do for settles.
      wakeBus.enqueueExternalJob({
        sessionId: input.sessionId,
        job: {
          jobId: input.jobId,
          promptText: input.promptText,
          jobDir: input.jobDir,
        },
      });
      notifyRosterChanged(input.sessionId);
      return { ok: true, todoId: todo.id };
    },

    listTodos(sessionId: string): TodoItem[] {
      return todoLedger.list(sessionId);
    },

    markDelivered(todoId: string, replyText?: string): boolean {
      const before = todoLedger.get(todoId);
      if (before === undefined) return false;
      // A repeat call must be a no-op, not a second delivery: the ledger's
      // own markDelivered is not one-shot (it would log another delivered
      // event), and the side effects below (roster re-projection, the inbox
      // `replied` resolution) answer "this obligation just closed". Firing
      // them again for one obligation would publish a duplicate completion.
      // `true` because the item IS delivered — the second call changed
      // nothing and lost nothing.
      if (before.delivered) {
        // The marker drop IS idempotent and may have failed on the first call
        // (a transient store failure). Retrying it here is the difference
        // between a recoverable bookkeeping failure and an obligation that
        // resurrects on the next activation. No roster event and no second
        // `replied` resolution — those answer the close, not the cleanup.
        if (before.workerId === null || workers.get(before.workerId)?.todoId === before.id) {
          dropQueuedWakesForDelivered(before);
          // Decision 1: tombstone BEFORE the delete — the failed-delete backstop.
          upsertDeliveredTombstone(before.workerId);
          dropObligationMarker(before.workerId);
        }
        return true;
      }
      const ok = todoLedger.markDelivered(todoId);
      if (!ok) return false;
      // Ticket 27: the delivered flag flipped — presence must re-project.
      const todo = todoLedger.get(todoId);
      if (todo !== undefined) {
        // The obligation is delivered: any settle or redrive wake already
        // queued for it is now stale and must not open another turn.
        if (todo.workerId === null || workers.get(todo.workerId)?.todoId === todo.id) {
          dropQueuedWakesForDelivered(todo);
        }
        notifyRosterChanged(todo.sessionId);
        // S3: the delivered item may be the prior run's obligation carried on
        // the current marker row. Flip the slot's truthful flag and rewrite the
        // row so a restart does not resurrect it as owed.
        if (todo.workerId !== null) {
          const prior = priorMarkerObligations.get(todo.workerId);
          if (prior !== undefined && prior.todoId === todo.id && !prior.delivered) {
            priorMarkerObligations.set(todo.workerId, {
              ...prior,
              delivered: true,
            });
            const record = workers.get(todo.workerId);
            if (record !== undefined && durability !== undefined) {
              durabilityBestEffort(
                `prior obligation of ${todo.workerId} could not be acked`,
                () =>
                  durability.writeWorkerMarker(
                    markerOf(
                      record,
                      todoExternalOf(record.todoId),
                      deliveredOf(record.todoId),
                    ),
                  ),
              );
            }
          }
        }
      }
      // Delivery obligation closed — ack durably (tombstone) then drop the
      // marker for its worker. Decision 1: the tombstone precedes the delete so
      // a failed delete still leaves a delivered:true row, not an owed one.
      if (todo?.workerId == null || workers.get(todo.workerId)?.todoId === todo.id) {
        upsertDeliveredTombstone(todo?.workerId ?? null);
        dropObligationMarker(todo?.workerId ?? null);
      }
      // Ticket 113: an inbox-origin item's delivered completion is the
      // `replied` resolution — the settle AND delivery conditions are both
      // met exactly here.
      if (todo?.external?.kind === "inbox") {
        fireInboxHook({
          kind: "replied",
          todoId: todo.id,
          sessionId: todo.sessionId,
          jobId: todo.external.jobId,
          jobDir: todo.external.jobDir,
          replyText: replyText ?? "",
        });
      }
      return true;
    },

    reconcileTodos(sessionId: string, wake?: WakeEvent): ReconcileReport {
      const effectiveWake: WakeEvent =
        wake ??
        wakeBus.peek(sessionId) ?? {
          sessionId,
          source: "user",
          settledWorkers: [],
        };
      const report = runReconcile(sessionId, effectiveWake);
      todoLedger.apply(report.mutations);
      // Decision 4: reconcile charges are durable too (verdict item c).
      persistRedriveCharges(report.toRedrive);
      // Ledger shape feeds the panel's todo links (ticket 21): reconcile is
      // a roster-affecting transition per the ticket, so observe it too.
      notifyRosterChanged(sessionId);
      return report;
    },

    drainWake(sessionId: string): DrainedWake | undefined {
      const wake = wakeBus.drain(sessionId);
      if (wake === undefined) return undefined;
      const reconcile = runReconcile(sessionId, wake);
      todoLedger.apply(reconcile.mutations);
      // Decision 4: the drain-path charge is durable BEFORE any cancel/restart.
      persistRedriveCharges(reconcile.toRedrive);
      notifyRosterChanged(sessionId);
      return { wake, reconcile };
    },

    redriveUndelivered(sessionId: string): RedriveReport {
      // Reconcile against the background wake this session would deliver
      // next, not a fabricated empty one. A settle queued mid-turn is that
      // item's FIRST delivery opportunity: an empty wake would charge it as a
      // missed redrive before its own wake ever gets to open. When nothing
      // background is pending, the empty timer wake remains the honest view.
      const pendingWake = wakeBus.peekPending(sessionId);
      const effectiveWake: WakeEvent = pendingWake ?? {
        sessionId,
        source: "timer",
        settledWorkers: [],
      };
      const report = runReconcile(sessionId, effectiveWake);
      todoLedger.apply(report.mutations);
      // Decision 4: persist the charge BEFORE the wake fires (durable budget).
      persistRedriveCharges(report.toRedrive);
      // Notify only when something actually moved. This pass runs on every
      // dispatcher turn end, and an unconditional notify would publish an
      // identical snapshot every time — visible churn in the panel for no
      // change, and a second publish on an activation that changed nothing.
      let changed = report.mutations.length > 0;

      const lost: TodoItem[] = [...report.lost];

      // A linked worker we no longer hold can never settle, so its item can
      // never be delivered. Escalate instead of leaving it owed forever.
      for (const todo of todoLedger.list(sessionId)) {
        if (todo.status !== "in_progress" || todo.delivered) continue;
        if (todo.workerId === null || workers.has(todo.workerId)) continue;
        // Charge the remaining budget to the cap FIRST. Rebuild restores
        // "lost" only from an exhausted durable budget, so an in-memory
        // `markLost` alone resurrects the item as owed after a restart.
        const max = options?.maxRedrives ?? MAX_DELIVERY_REDRIVES;
        let attempts = todo.redriveAttempts;
        while (attempts < max) {
          const next = todoLedger.recordRedrive(todo.id);
          if (next < 0) break;
          attempts = next;
        }
        if (!todoLedger.markLost(todo.id, "worker-gone")) continue;
        persistWorkerGoneLoss({ ...todo, redriveAttempts: attempts });
        const after = todoLedger.get(todo.id);
        if (after !== undefined) lost.push(after);
        changed = true;
      }

      if (changed) notifyRosterChanged(sessionId);

      if (report.toRedrive.length > 0) {
        // Opening the turn is the delivery mechanism — queueing context would
        // repeat D-4, where the notice waited for a user who never spoke.
        wakeBus.enqueueDeliveryRedrive(sessionId);
      }

      return { redriven: report.toRedrive, lost };
    },

    /**
     * Rebuild the roster from durable markers after a host restart (ADR-0006).
     *
     * Terminal rows are restored; a worker that was live at crash time becomes
     * an honest `unknownState` entry. **This is deliberately richer than the
     * reference, and it is not a fidelity deviation to "fix" (ticket 57 R4):**
     * the reference reconstructs nothing about the worker either — on boot it
     * only re-wakes the parent with a synthetic "interrupted, result unknown"
     * notice. Neither implementation resumes or replays a worker.
     *
     * The host does offer continuable-session cold-resume; our non-use of it is
     * a core design decision, not an oversight. Reversing it is a separate
     * decision, not a side effect of this rebuild path.
     */
    async rebuildFromDurability(
      parentSessionId: string,
    ): Promise<RebuildReport> {
      const restored: WorkerRecord[] = [];
      const unknownState: UnknownStateWorker[] = [];
      if (durability === undefined) {
        return { restored, unknownState };
      }
      // Ticket 198: seed the generated todo id sequence from EVERY durable
      // marker before this parent's rebuild can hand out a new id. Recovery
      // is lazy and parent-scoped, so a sibling's marker is not otherwise
      // visible here until that sibling activates.
      await reserveDurableTodoIds();
      const markers = await Promise.resolve(
        durability.readWorkerMarkers(parentSessionId),
      );
      for (const marker of markers) {
        // Fresh-core assumption: never overwrite an in-memory entry.
        if (workers.has(marker.workerId)) continue;
        // Ticket 142: the host adopted this worker back while this rebuild was
        // still in flight (a send landed first). That is live evidence, so a
        // live marker restores a normal roster record instead of a hold —
        // which would otherwise block the stream key with a worker that is
        // provably running.
        if (adoptedAwaitingMarker.has(marker.workerId)) {
          adoptedAwaitingMarker.delete(marker.workerId);
          // Ticket 190: an observed first-turn running edge buffered while
          // this read was pending. Consumed here; replayed once the record
          // exists, before any buffered terminal settle.
          const observedRunning = pendingTurnStarts.delete(marker.workerId);
          const recovered: WorkerRecord = {
            workerId: marker.workerId,
            ...(marker.runId !== undefined ? { runId: marker.runId } : {}),
            parentSessionId: marker.parentSessionId,
            streamKey: marker.streamKey,
            title: marker.title,
            status: "spawned",
            startedAtMs: Date.now(),
            toolCallCount: 0,
            transcriptRef: marker.transcriptRef,
            todoId: marker.todoId,
            redriveAttempts: marker.redriveAttempts ?? 0,
          };
          workers.set(recovered.workerId, recovered);
          liveByStreamKey.set(
            liveStreamKeyId(marker.parentSessionId, marker.streamKey),
            recovered.workerId,
          );
          // The roster is back but the ledger is not: recreate the linked
          // item so reconcile sees the work and keeps the inbox origin, and
          // carry the spent redrive budget like the terminal path does.
          restoreLedgerLink({
            workerId: marker.workerId,
            sessionId: marker.parentSessionId,
            title: marker.title,
            streamKey: marker.streamKey,
            todoId: marker.todoId,
            status: marker.status === "spawned" ? "pending" : "in_progress",
            redriveAttempts: marker.redriveAttempts ?? 0,
            ...(marker.external !== undefined
              ? { external: marker.external }
              : {}),
            nowMs: marker.updatedAtMs,
          });
          // Ticket 190: replay the buffered running edge through the normal
          // first-turn path (status, todo promotion, roster publish). A
          // buffered settle is applied AFTER it, so a worker that finished in
          // this window still ends terminal — the settle wins.
          if (observedRunning) {
            applyTurnStarted(recovered.workerId);
          }
          // A settle that landed inside the adopt-before-rebuild window was
          // buffered because no roster record existed yet. The record exists
          // now, so replay it through the normal terminal path: status,
          // marker, wake identity, settle record and wake all land exactly
          // once. The stream key set above is freed by the terminal
          // transition, which is the point: a provably finished worker must
          // not keep its stream occupied.
          const buffered = pendingSettles.get(marker.workerId);
          if (buffered !== undefined) {
            pendingSettles.delete(marker.workerId);
            applySettle(buffered);
          }
          restorePriorObligation(marker);
          restored.push(recovered);
          continue;
        }
        if (!isTerminalStatus(marker.status)) {
          // Live at crash time: honest unknown-state. Never replayed,
          // never resumed, never invented. Stream key stays free so the
          // dispatcher may re-dispatch. Transcript pointer falls back to
          // the worker id (child session id) when no settle landed.
          // Ticket 59 (register B-1): the record keeps the stream key
          // occupied. The comment above used to end "stream key stays free so
          // the dispatcher may re-dispatch" — that is exactly the hazard: the
          // worker may still be alive, and we threw away the only handle.
          const hold: UnknownStateWorker = {
            workerId: marker.workerId,
            ...(marker.runId !== undefined ? { runId: marker.runId } : {}),
            parentSessionId: marker.parentSessionId,
            streamKey: marker.streamKey,
            title: marker.title,
            lastKnownStatus: marker.status,
            transcriptRef: marker.transcriptRef ?? marker.workerId,
            todoId: marker.todoId,
            // The hold must carry the spent budget so a later reclaim of
            // this id continues the same lifetime bound (D-5).
            redriveAttempts: marker.redriveAttempts ?? 0,
            // Ticket 113: and the inbox origin, or a reclaim would recreate
            // the ledger item with no delivery routing and let the same job
            // be presented again as a new one.
            ...(marker.external !== undefined
              ? { external: marker.external }
              : {}),
          };
          restorePriorObligation(marker);
          unknownState.push(hold);
          unknownStateHolds.set(hold.workerId, hold);
          continue;
        }
        // Terminal marker: restore onto the roster. toolCallCount is live
        // and deliberately not durable. Stream key stays free (terminal).
        const record: WorkerRecord = {
          workerId: marker.workerId,
          ...(marker.runId !== undefined ? { runId: marker.runId } : {}),
          parentSessionId: marker.parentSessionId,
          streamKey: marker.streamKey,
          title: marker.title,
          status: marker.status,
          startedAtMs: marker.startedAtMs,
          toolCallCount: 0,
          transcriptRef: marker.transcriptRef,
          todoId: marker.todoId,
          // Continue the same redrive budget across the restart (D-5). A
          // missing field means a marker written before ticket 58 → 0.
          redriveAttempts: marker.redriveAttempts ?? 0,
        };
        workers.set(record.workerId, record);
        // Recreate the dispatcher ledger link so reconcile can notice an
        // undelivered result and finish delivery (S4). Aborted workers
        // owe nothing — skip.
        if (marker.status !== "aborted") {
          // Decision 2 (auto-continue fix): restore what the marker durably says
          // about delivery instead of resurrecting every settled row as owed.
          const attempts = marker.redriveAttempts ?? 0;
          const max = options?.maxRedrives ?? MAX_DELIVERY_REDRIVES;
          let delivered = false;
          let lost = false;
          if (marker.delivered === true) {
            // Durably acked tombstone (Decision 1) — no obligation, no redrive.
            delivered = true;
          } else if (marker.delivered === undefined) {
            // LEGACY AMNESTY — pending owner ratification; flip here if rejected
            // (alternative: treat legacy as owed subject to the same durable
            // budget). A pre-fix row has no delivered field; grandfathering it
            // as presented stops the unbounded re-presentation loop with zero
            // store writes. Single adjustable branch — no config flag (ADR-0018).
            delivered = true;
          } else if (attempts >= max) {
            // delivered:false + budget exhausted → lost. Exhaustion is durable
            // THROUGH attempts; no new lost field on the marker.
            lost = true;
          }
          // else: delivered:false + under budget → owed (in_progress /
          // delivered:false), NOT auto-woken by rebuild (Decision 3 core half).
          restoreLedgerLink({
            workerId: marker.workerId,
            sessionId: marker.parentSessionId,
            title: marker.title,
            streamKey: marker.streamKey,
            todoId: marker.todoId,
            status: "in_progress",
            // Restore the spent budget too — otherwise every restart would
            // hand the obligation a fresh set of redrives (D-5).
            redriveAttempts: attempts,
            ...(delivered ? { delivered: true } : {}),
            ...(lost ? { lost: true } : {}),
            // Ticket 113: the inbox origin rides the marker so the rebuilt
            // item keeps its delivery routing (and re-present dedupe works).
            ...(marker.external !== undefined
              ? { external: marker.external }
              : {}),
            nowMs: marker.updatedAtMs,
          });
        }
        restorePriorObligation(marker);
        restored.push(record);
      }
      // Nothing restored means there is no record to replay a buffered settle
      // into; holding it would leak an event for a worker this boot cannot
      // represent. The buffer is shared by every dispatcher on this core
      // instance, so only THIS parent's phantoms are ours to drop: a sibling's
      // buffered settle must survive until that sibling's own rebuild replays
      // it (ticket 191). The adoption record is the buffer entry's ownership
      // proof — an entry is only ever buffered for an adopted worker.
      for (const workerId of [...pendingSettles.keys()]) {
        if (workers.has(workerId)) continue;
        if (adoptedAwaitingMarker.get(workerId) === parentSessionId) {
          pendingSettles.delete(workerId);
        }
      }
      // Ticket 190: the same ownership rule for a buffered running edge whose
      // marker never restored a record — it must not leak into a later
      // rebuild (or a sibling's) and revive an unrelated worker.
      for (const workerId of [...pendingTurnStarts]) {
        if (workers.has(workerId)) continue;
        if (adoptedAwaitingMarker.get(workerId) === parentSessionId) {
          pendingTurnStarts.delete(workerId);
        }
      }
      // Restored entries re-join the visible roster (ticket 21 observer);
      // unknown-state rows never land on the roster, so no notification.
      if (restored.length > 0) {
        notifyRosterChanged(parentSessionId);
      }
      return { restored, unknownState };
    },

    listUnknownStateHolds(
      parentSessionId?: string,
    ): readonly UnknownStateWorker[] {
      const holds = [...unknownStateHolds.values()];
      // Optional filter: a dispatcher normally asks for its own session only.
      if (parentSessionId === undefined) return holds;
      return holds.filter((hold) => hold.parentSessionId === parentSessionId);
    },

    async releaseUnknownStateHold(workerId: string): Promise<boolean> {
      const outcome = await releaseHold(workerId);
      return outcome.ok;
    },

    releaseUnknownStateHoldOutcome(
      workerId: string,
    ): Promise<UnknownStateReleaseOutcome> {
      return releaseHold(workerId);
    },

    async sweepUnknownStateHolds(
      parentSessionId: string,
    ): Promise<readonly UnknownStateHoldSweepEntry[]> {
      // Snapshot first: `releaseHold` deletes from the map as it goes. The
      // filter is the scope fence (ADR-0019) — this sweep can only ever see
      // holds owned by the activating dispatcher session.
      const held = [...unknownStateHolds.values()].filter(
        (hold) => hold.parentSessionId === parentSessionId,
      );
      const visited: UnknownStateHoldSweepEntry[] = [];
      for (const hold of held) {
        // Two re-checks at release time, because listing and releasing are
        // separated by awaits:
        // - a live roster record beats a stale hold (stock adoption can put a
        //   child back on the roster without going through reclaimWorker), and
        //   a live worker must never lose its marker to a sweep;
        // - a hold the host reclaimed on live evidence is no longer ours:
        //   reclaimWorker removed it, so there is nothing left to release.
        if (workers.has(hold.workerId)) continue;
        if (!unknownStateHolds.has(hold.workerId)) continue;
        // Lane A2c2: release only GENUINELY STALE holds. A hold whose durable
        // wake evidence still exists is a dormant-resumable child, not a
        // corpse: a send to it is accepted and cold-resumes it (ticket 142's
        // owner ruling — children stay wake-able by send), and this release
        // would delete the marker and `worker_sessions` row that resume path
        // needs. It is skipped silently — it stays listed through
        // `listUnknownStateHolds` and keeps fencing its stream — until the
        // worker is woken, reclaims the stream, or the evidence is gone and a
        // later sweep finds it stale.
        if (await holdIsDormantResumable(hold.workerId)) continue;
        // The evidence probe awaited a store read: a wake that landed in that
        // window may already have adopted the worker, which is the same
        // "live roster record beats a stale hold" rule one await later.
        if (workers.has(hold.workerId)) continue;
        if (!unknownStateHolds.has(hold.workerId)) continue;
        const outcome = await releaseHold(hold.workerId);
        visited.push({
          workerId: hold.workerId,
          streamKey: hold.streamKey,
          outcome,
        });
      }
      return visited;
    },

    wakeBus,
    dispose(): void {
      // Ticket 112: teardown reaches the bus so a pending coalesced drain
      // can never open a turn on a host that is going away. Idempotent, so a
      // repeated teardown is safe.
      wakeBus.dispose();
      // No steer retry may outlive the core either.
      for (const workerId of [...steerRetryTimers.keys()]) {
        clearSteerRetry(workerId);
      }
      steerBoundaryDeferred.clear();
      undeliveredSteers.clear();
    },
    todos: todoLedger,
    canSeePeer,
    sendPeer(sessionId: string, envelope: PeerEnvelope): PeerSendAck {
      // Ticket 70 §2 fences, BEFORE the inbox (whose lazy per-session state
      // would otherwise materialize a phantom target). Self-target is
      // unconditional: the sender's claimed session (the id the adapter
      // stamps from the registration closure) equal to the target session is
      // a self-loop with no reference warrant — refused as the honest
      // default. Unknown-target is produced only when the host wired the
      // liveness knob; absent callback keeps the shipped behavior.
      if (envelope.fromAgentId === sessionId) {
        return {
          ok: false,
          messageId: envelope.messageId,
          reason: "self-target",
          detail:
            "the target dispatcher session is the sender's own session; peer messages to yourself are refused",
        };
      }
      // The shared visibility fence (roster + peer lane). A hidden target is
      // refused with the SAME shape an unknown/unmarked target gets, so a
      // caller cannot distinguish "exists but hidden" from "does not exist".
      // Checked before liveness: a durably marked target that is also hidden
      // must not leak through the wake acceptance path.
      if (!canSeePeer(envelope.fromAgentId, sessionId)) {
        return {
          ok: false,
          messageId: envelope.messageId,
          reason: "unknown-target",
          detail: `no live dispatcher session "${sessionId}" — the message was not delivered`,
        };
      }
      if (isLiveDispatcherSession !== undefined && !isLiveDispatcherSession(sessionId)) {
        // Ticket 138 (owner ruling 2026-10-22): a target that carries our own
        // durable dispatcher mark is not a phantom. It is a spawned dispatcher
        // this process has not cold-resumed yet, so the send is accepted and
        // the wake path resumes it (the adapter reaches the host's
        // `subagents.sendMessage`, which cold-resumes an absent child). A
        // target with NO mark keeps ticket 70 §2's refusal — the fence still
        // holds for true phantoms.
        const durablyMarked =
          isDurablyMarkedDispatcher !== undefined &&
          isDurablyMarkedDispatcher(sessionId);
        if (!durablyMarked) {
          return {
            ok: false,
            messageId: envelope.messageId,
            reason: "unknown-target",
            detail: `no live dispatcher session "${sessionId}" — the message was not delivered`,
          };
        }
      }
      const result = peerInbox.send(sessionId, envelope);
      if (!result.ack.ok || !result.appended) {
        // Refusal or idempotent re-accept: never enqueue a second row.
        return result.ack;
      }
      // Lane placement uses the effective priority — the 1:1 flag itself
      // after the C14 retirement (ticket 70 §3).
      const priority = effectivePeerPriority(envelope);
      wakeBus.enqueuePeer({
        sessionId,
        notice: toPeerNotice(envelope, priority),
        effectivePriority: priority,
      });
      return result.ack;
    },
    listPendingPeers(sessionId: string): readonly PeerEnvelope[] {
      return peerInbox.listPending(sessionId);
    },
    peerInbox,
    settleRecords,
    cancelWaits(sessionId: string): void {
      settleRecords.cancelWaits(sessionId);
    },
    releaseWaits(sessionId: string, reason: AwaitReleasedReason): void {
      settleRecords.releaseWaits(sessionId, reason);
    },
    async awaitWorker(
      parentSessionId: string,
      workerId: string,
      timeoutMs: number | undefined,
      signal?: AbortSignal,
      _hooks?: AwaitWorkerHooks,
    ): Promise<AwaitWorkerOutcome> {
      // Order per ticket: bounds first, then the target resolution order
      // (self → own roster → live dispatcher → unknown), then the wait.
      const timeout = validateAwaitTimeout(timeoutMs);
      if (!timeout.ok) return timeout;
      const target = resolveAwaitTarget({
        callerSessionId: parentSessionId,
        targetId: workerId,
        getWorker: (id) => workers.get(id),
        ...(isLiveDispatcherSession !== undefined
          ? { isLiveDispatcherSession }
          : {}),
      });
      if (target.kind === "refused") return target.outcome;
      // A terminal roster record with no settle record is a known outcome, not
      // a pending wait: the worker settled before the ring existed (a stop
      // that dropped its late settle, a rebuild-restored terminal row) and
      // blocking the full timeout would end in a false `still-running`.
      // Report the terminal status with no result text — the honest answer:
      // the result, if any, was never captured here.
      const record = workers.get(workerId);
      if (
        record !== undefined &&
        isTerminalStatus(record.status) &&
        settleRecords.lookup(parentSessionId, workerId, record.runId) === undefined
      ) {
        return {
          ok: true,
          status: "settled",
          workerStatus: record.status,
          result: "",
          // No record survived, so the settle instant is unknown; the wait
          // observed it now and spent no time waiting.
          settledAtMs: Date.now(),
          waitedMs: 0,
        };
      }
      return settleRecords.wait(
        parentSessionId,
        workerId,
        timeout.timeoutMs,
        signal,
        record?.runId,
      );
    },
  };
}

export type {
  AwaitWorkerHooks,
  AwaitReleasedReason,
  AwaitWorkerOutcome,
  AwaitWorkerRefusal,
  CreateTodoInput,
  PeerEnvelope,
  PeerInbox,
  PeerInboxOptions,
  PeerSendAck,
  ReconcileReport,
  SettleRecord,
  SettleRecords,
  SpawnRequest,
  SpawnResult,
  SteerResult,
  StopResult,
  TodoExternalOrigin,
  TodoItem,
  TodoLedger,
  WorkerRecord,
  WorkerStatus,
  WorkerSummary,
};
export type { DurabilityPort, RebuildReport };
