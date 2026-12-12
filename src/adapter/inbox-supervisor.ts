/**
 * Round C item 1(b): keep the opt-in inbox watcher live against the Config.
 *
 * The host commits a settings write as a volatile-only commit: it updates the
 * running Volatile references and does NOT remount the entry, so `apply()`
 * never re-runs. The watcher used to be started once from apply-time
 * constants, which made the card's own promise ("changes apply to new
 * chats") false for the inbox. This supervisor is the small seam that fixes
 * it: it re-reads the three inbox fields on a short timer and reconciles one
 * watcher against them.
 *
 * Rules:
 *  - OFF (or an empty root) means NO watcher: an active one is stopped
 *    gracefully, so the in-flight pass releases its claims and no timer
 *    stays armed.
 *  - ON starts one, and a changed root or rescan interval replaces it — the
 *    watcher's fs handle and re-arm period are fixed at start.
 *  - The check runs once immediately (apply's initial construction) and then
 *    every supervision interval, so a saved write takes effect within one
 *    interval without a restart.
 *  - Every error path is reported through `onError`, never thrown: the inbox
 *    is opportunistic and must never take the dispatcher down.
 */
import { startInboxWatcher, type InboxWatcherHandle } from "./inbox-watcher.js";

/** The three live Config reads the supervisor reconciles against. */
export interface InboxSupervisorSettings {
  readonly enabled: boolean;
  /** Resolved absolute watch root; "" when the setting is empty/unset. */
  readonly root: string;
  /** Rescan fallback interval in ms (already floored by the caller). */
  readonly rescanIntervalMs: number;
}

export interface InboxSupervisorOptions {
  /** Read the CURRENT settings; called once per check. */
  readonly read: () => InboxSupervisorSettings;
  /** Start one watcher for the given target. */
  readonly start: (target: {
    readonly root: string;
    readonly rescanIntervalMs: number;
  }) => InboxWatcherHandle;
  /** Report a failure; never throws out of the supervisor. */
  readonly onError: (
    error: unknown,
    context: string,
    severity?: "warn" | "error",
  ) => void;
  /**
   * How often the live settings are re-read. Default 1000 ms — one schema
   * minimum for the rescan interval, so turning the inbox off stops intake
   * within one configured interval even at the tightest setting.
   */
  readonly supervisionIntervalMs?: number;
  /** Injectable timer for tests. Returns a cancel function. */
  readonly schedule?: (fn: () => void, ms: number) => () => void;
}

export interface InboxSupervisorHandle {
  /** Run one reconcile now (the timer calls this too). Idempotent per tick. */
  check(): void;
  /** Stop the watcher (if any) and cancel the timer. Idempotent. */
  stop(): void;
  /** The live watcher, or null while the inbox is off/empty. */
  current(): InboxWatcherHandle | null;
}

/** Default supervision cadence: one schema minimum of the rescan interval. */
export const INBOX_SUPERVISION_INTERVAL_MS = 1000;

function defaultSchedule(fn: () => void, ms: number): () => void {
  const timer = setTimeout(fn, ms);
  // A supervision tick must never hold the host process open.
  const unref = (timer as { unref?: () => void }).unref;
  if (typeof unref === "function") unref.call(timer);
  return () => clearTimeout(timer);
}

interface InboxTarget {
  readonly root: string;
  readonly rescanIntervalMs: number;
  /** Identity of the watcher configuration: a change means replace it. */
  readonly key: string;
}

/**
 * Start the supervisor. It checks once synchronously (apply's initial
 * construction) and arms the next check; the caller owns `stop()`.
 */
export function startInboxSupervisor(
  options: InboxSupervisorOptions,
): InboxSupervisorHandle {
  const interval = Math.max(250, options.supervisionIntervalMs ?? INBOX_SUPERVISION_INTERVAL_MS);
  const schedule = options.schedule ?? defaultSchedule;
  let stopped = false;
  let cancelTick: (() => void) | null = null;
  let watcher: InboxWatcherHandle | null = null;
  let activeKey: string | null = null;

  function targetOf(settings: InboxSupervisorSettings): InboxTarget | null {
    if (!settings.enabled || settings.root.length === 0) return null;
    return {
      root: settings.root,
      rescanIntervalMs: settings.rescanIntervalMs,
      key: `${settings.root}\u0000${settings.rescanIntervalMs}`,
    };
  }

  function report(error: unknown, context: string): void {
    try {
      options.onError(error, context, "warn");
    } catch {
      // A broken error sink must never escape the supervisor.
    }
  }

  function stopWatcher(): void {
    const current = watcher;
    watcher = null;
    activeKey = null;
    if (current === null) return;
    // `stop()` is the watcher's graceful path (the inbox fix worker's
    // contract): it cancels timers, closes fs.watch and waits behind an
    // in-flight pass so that pass rolls its claims back instead of leaving
    // jobs stranded.
    try {
      current.stop();
    } catch (error) {
      report(error, "inbox supervisor stop");
    }
  }

  function arm(): void {
    if (stopped) return;
    cancelTick = schedule(() => {
      cancelTick = null;
      check();
    }, interval);
  }

  function check(): void {
    if (stopped) return;
    let settings: InboxSupervisorSettings;
    try {
      settings = options.read();
    } catch (error) {
      report(error, "inbox supervisor read");
      arm();
      return;
    }
    const target = targetOf(settings);
    const nextKey = target?.key ?? null;
    if (nextKey !== activeKey) {
      stopWatcher();
      if (target !== null) {
        try {
          watcher = options.start({
            root: target.root,
            rescanIntervalMs: target.rescanIntervalMs,
          });
          activeKey = nextKey;
        } catch (error) {
          report(error, "inbox supervisor start");
        }
      }
    }
    arm();
  }

  function stop(): void {
    if (stopped) return;
    stopped = true;
    if (cancelTick !== null) {
      const cancel = cancelTick;
      cancelTick = null;
      try {
        cancel();
      } catch (error) {
        report(error, "inbox supervisor timer");
      }
    }
    stopWatcher();
  }

  check();
  return { check, stop, current: () => watcher };
}