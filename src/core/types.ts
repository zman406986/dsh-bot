/** Worker lifecycle status. Terminal states never transition out. */
export type WorkerStatus =
  | "spawned"
  | "running"
  | "steering"
  | "completed"
  | "error"
  | "aborted";

export type TerminalWorkerStatus = Extract<
  WorkerStatus,
  "completed" | "error" | "aborted"
>;

export function isTerminalStatus(status: WorkerStatus): status is TerminalWorkerStatus {
  return status === "completed" || status === "error" || status === "aborted";
}

/** Live worker roster entry held by the multitask core. */
export interface WorkerRecord {
  workerId: string;
  parentSessionId: string;
  streamKey: string;
  title: string;
  /**
   * The stock Agent teamwork name (`subagents.namesOf(...).self`), exactly the
   * value the board persists as `ownerName`. Absent when the stock service
   * echoed only the Session id: the board then displays `ownerId`, and so does
   * dsh-bot. Never invented.
   */
  name?: string;
  status: WorkerStatus;
  startedAtMs: number;
  toolCallCount: number;
  transcriptRef: string | null;
  todoId: string | null;
  /**
   * Delivery redrive attempts spent on this worker's result (ticket 58).
   * Mirrored from the ledger item so the durable marker can persist it and a
   * restart continues the same budget instead of restarting it.
   */
  redriveAttempts: number;
  /** Native stock execution identity; absent on legacy/untagged records. */
  runId?: string;
  /**
   * Ticket 301 (S2): set when a terminal settle cleared a parked correction
   * for this run. Delivery was impossible (the worker had no later boundary),
   * so the correction is gone; the roster and the settle wake name it rather
   * than letting the dispatcher assume its report carried the correction.
   * In-memory only — a terminal run has nothing left to correct.
   */
  steerDiscardedAtMs?: number;
}

/**
 * Listing view of a roster entry: the record fields plus elapsed time
 * computed at list time. Terminal entries stay listed but are not running.
 */
export interface WorkerSummary {
  workerId: string;
  parentSessionId: string;
  streamKey: string;
  title: string;
  /** Stock board name (`ownerName`), when it differs from the Session id. */
  name?: string;
  status: WorkerStatus;
  startedAtMs: number;
  elapsedMs: number;
  toolCallCount: number;
  transcriptRef: string | null;
  todoId: string | null;
  /** Present when a terminal settle discarded a parked correction (S2). */
  steerDiscardedAtMs?: number;
}

/**
 * Ticket 296: an accepted correction the host refused on every bounded
 * retry. The ticket stays parked (last-wins) and is retried once more at the
 * worker's next turn start; this row is what the dispatcher's per-turn
 * reminder renders until a delivery attempt actually lands, so a transient
 * host refusal is never silently stranded.
 */
export interface UndeliveredSteerCorrection {
  readonly workerId: string;
  readonly title: string;
}

/**
 * Ticket 285: an explicit provider/model route for an opt-in spawn model
 * choice. Provider/model is the route's identity; the optional
 * `reasoningEffort` rides along as a per-route preference (the model menu and
 * the plugin settings store it) and is resolved against that model's own
 * offered levels at spawn. maxTokens is still deliberately not part.
 */
export interface ModelRoute {
  readonly provider: string;
  readonly model: string;
  /** Stored level id from the model's offered reasoning levels. */
  readonly reasoningEffort?: string;
}

/** Options the core passes to the host when spawning a worker. */
export interface SpawnOptions {
  parentSessionId: string;
  streamKey: string;
  title: string;
  /**
   * Env/credential *names* this worker may later resolve (scoped injection).
   * Values never appear here, in the prompt, or in any core log.
   */
  credentialNames?: readonly string[];
  /**
   * Ticket 120: called by the host with this worker's id the moment the id is
   * fixed — SYNCHRONOUSLY, before the child can emit `agent/created` or
   * `agent/status` (both fire inside `startActivation`). The core registers
   * its worker record here so the child's first `agent/status: running` is
   * not ignored as an unknown id.
   *
   * Contract: called at most once per spawn, and the host must resolve
   * `spawnWorker` with the same id. A host that resolves a different id is
   * followed by the core (the record is re-keyed, status included), never
   * duplicated. Hosts that cannot commit to an id up front may omit the call;
   * the record is then created after the spawn resolves, exactly as before.
   */
  onWorkerId?: (workerId: string) => void;
  /**
   * Called by the host with the stock activation name the moment the spawn
   * resolves, before `spawnWorker` returns. The core normalizes it with
   * {@link workerNameFromStock}; a name equal to the Session id is dropped.
   * Omitted by hosts that cannot report one — the roster then falls back to
   * the Session id, exactly like the stock board.
   */
  onWorkerName?: (workerId: string, name: string) => void;
  /**
   * Ticket 285: model route for this worker. Omitted means the host keeps
   * today's inheritance behavior (the team leader's worker default, then the
   * team leader's own live route).
   */
  model?: ModelRoute;
}

/**
 * Lane A2a: host → core adoption of a child the STOCK `subagent` tool spawned.
 *
 * The stock tool starts the child through `ctx.subagents.startActivation`
 * without a reserved `childId`, so the host learns the identity only at
 * `agent/created`. By then the child is already live; this request is the one
 * narrow seam that puts it on the same roster / todo / obligation contract
 * `spawnWorker` establishes.
 */
export interface AdoptSpawnedWorkerRequest {
  /** The child's session id — the stock runtime's only worker identity. */
  readonly workerId: string;
  /** The bound dispatcher session whose child this is. */
  readonly parentSessionId: string;
  /**
   * `subagent.label` read from the child's session projection at
   * `agent/created`, or null when unreadable/absent. The core falls back to
   * `Worker <short id>`; it never invents a label.
   */
  readonly label?: string | null;
  /**
   * The stock board identity read through `subagents.namesOf(child).self`, or
   * null when the host could not read it. The core drops a value that equals
   * the Session id, matching the board's `ownerName` omission rule.
   */
  readonly name?: string | null;
  /** Trusted native stock execution identity, when the host has observed it. */
  readonly runId?: string;
}

/**
 * Ticket 285: which spawn argument a model value came from. Drives the
 * fallback warning's wording and the tool-result notice.
 */
export type ModelOptionPurpose = "leader" | "worker" | "worker-default";

/** Ticket 285: why a non-empty model option fell back to the inherited route. */
export type ModelResolutionFailure =
  | "unknown-model"
  | "ambiguous-model"
  | "catalog-unavailable"
  | "catalog-error";

/**
 * Ticket 285: result of validating one model option against the live model
 * catalog. A fallback is not a refusal — the spawn still succeeds on the
 * normal route and only carries a notice.
 */
export type ModelOptionResolution =
  | { kind: "absent" }
  | { kind: "resolved"; route: ModelRoute }
  | {
      kind: "fallback";
      requested: string;
      reason: ModelResolutionFailure;
      /** Optional display detail (for example a partial catalog read). */
      detail?: string;
    };

/**
 * Ticket 285: structured tool-result note that a requested model was not
 * used. Absent on both success results when the option resolved or was
 * omitted.
 */
export interface ModelFallbackNotice {
  readonly option: "model" | "worker_model";
  readonly requested: string;
  readonly reason: ModelResolutionFailure;
}

/**
 * Ticket 118 (ADR-0025 mitosis): what the core/host passes to spawn ANOTHER
 * DISPATCHER. Deliberately not `SpawnOptions`: there is no stream key (a
 * dispatcher is not a work stream) and no credential list, and the spawned
 * child is a peer with its own state, not a worker.
 */
export interface DispatcherSpawnOptions {
  /** The spawning dispatcher's session — the authority agent resolves from it. */
  parentSessionId: string;
  /**
   * Activation label; the adapter now writes it through the host title service
   * as the child's stored session title at spawn (durable, ticket 286), so
   * the sidebar shows it instead of "Untitled". Workers are unaffected.
   */
  title: string;
  /** Problem and outcome handoff; the child's first user turn. */
  prompt: string;
  /**
   * Ticket 285: model route for the summoned team leader. Omitted means the
   * leader uses the route the human chose for this chat's dispatcher class;
   * with no human choice it inherits the summoner's current live route. An
   * explicit route outside the human's allowed set is REFUSED, never swapped.
   */
  model?: ModelRoute;
  /**
   * Ticket 285: default model route for every worker this team leader later
   * spawns. Omitted means the human's worker choice wins, else workers inherit
   * the leader's own live route; an explicit model on a worker spawn still wins
   * over this default, and a route outside the human's set is REFUSED.
   */
  workerModel?: ModelRoute;
  /**
   * Cancellation BEFORE publication only (same rule as a worker spawn: once
   * the activation is live, its signal does nothing). Optional — the host
   * mints its own controller when a caller supplies none.
   */
  signal?: AbortSignal;
}

/** Host answer for a dispatcher spawn: the child's session id, branded out. */
export interface DispatcherSpawnResult {
  /** Child session id — the identity the activation path binds and scopes. */
  readonly dispatcherId: string;
  /**
   * Set when the child WAS created but its first turn could not be queued:
   * the dispatcher is live and taskless. The core surfaces this as a warning
   * in the `spawn_dispatcher` result, because "created but never started" is
   * not a host refusal (the id exists) but must not read as success either.
   */
  readonly warning?: string;
  /**
   * Finding 3 (round C): an explicit route that was valid when the tool
   * resolved it but could not be applied at create time. The spawn still
   * succeeds, so this is a NOTE on the ok result, not a refusal: it names the
   * route that was used instead and why.
   */
  readonly modelFallbacks?: readonly DispatcherSpawnFallback[];
}

/**
 * Why an explicit `spawn_dispatcher` route lost after validation. The copy for
 * each reason lives in `tool-results.ts`; the host only names the halves.
 */
export interface DispatcherSpawnFallback {
  readonly option: "model" | "worker_model";
  /** The refused value as it was written, sanitized by the core formatter. */
  readonly requested: string;
  /** `provider/model` actually used, or "" for "the inherited route". */
  readonly used: string;
  readonly reason: "human-choice" | "unusable-route";
}

/** Host → core notification that a worker reached a terminal state. */
export interface SettledEvent {
  workerId: string;
  status: TerminalWorkerStatus;
  report: string;
  /** Transcript pointer the host knows at settle time, when available. */
  transcriptRef?: string;
  /** Native execution identity; used to reject stale same-session events. */
  runId?: string;
}

/** Public spawn request on the multitask core surface. */
export interface SpawnRequest {
  parentSessionId: string;
  streamKey: string;
  title: string;
  prompt: string;
  /** Linked todo id, when the spawn is driven by a todo. */
  todoId?: string;
  /** Env/credential names this worker may resolve. Values never appear here. */
  credentialNames?: readonly string[];
  /**
   * Ticket 285: explicit model route for this worker, already validated by
   * the host's resolver. Omitted means "use today's inheritance behavior".
   */
  model?: ModelRoute;
}

/**
 * Result of a spawn request.
 * A refusal never creates a worker and never talks to the host.
 */
export type SpawnResult =
  | { readonly ok: true; readonly workerId: string }
  | {
      readonly ok: false;
      readonly reason: "duplicate-stream-key";
      readonly detail: string;
    }
  | {
      /**
       * Ticket 59 (register B-1): a worker that was live at crash time still
       * holds this stream key. We cannot prove it is gone, so we refuse to put
       * a second live worker on the same stream. Distinct from
       * `duplicate-stream-key` on purpose — this one is resolvable, and the
       * remedy is a decision the dispatcher makes, not a blind retry.
       */
      readonly ok: false;
      readonly reason: "stream-key-held-by-unknown-state";
      readonly detail: string;
    };

/**
 * Result of a steer request.
 * A refusal never creates a replacement worker.
 */
export type SteerResult =
  | {
      readonly ok: true;
      /**
       * Ticket 142: present when the worker had NO roster record and the
       * correction was accepted through its durable wake row — the host was
       * asked to cold-resume the session, so the text becomes that session's
       * next message instead of folding in at a step boundary that does not
       * exist yet. Absent on the normal live path, so existing exact-shape
       * assertions (`deepEqual(result, { ok: true })`) stay valid.
       */
      readonly dormant?: true;
      /**
       * S2: the correction was accepted into the single slot, but the
       * interrupt raced the worker's terminal settle and the parked text was
       * discarded. Additive, like `dormant`; callers must not read this as a
       * delivery — it is an explicit "dropped because the worker finished".
       */
      readonly dropped?: true;
    }
  | {
      readonly ok: false;
      readonly reason: "unknown-worker" | "not-running";
      readonly detail: string;
    };

/**
 * Result of a stop request.
 * A refusal never interrupts and never undoes an already-delivered completion.
 */
export type StopResult =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly reason: "already-settled";
      readonly detail: string;
    };
