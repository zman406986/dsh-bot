/**
 * Runs the model-choice settings restore BEFORE a graceful process stop hands
 * the app to dsh's shutdown controller.
 *
 * Why this hook exists (confirmed E2E defect): the restore used to run from the
 * plugin's own Cordis disposer, but dsh tears the tree down in dependency order.
 * dsh-settings injects the host's `profileContext`, so it unloads before the
 * loader disposes this plugin's entry, and the settings write path itself is
 * unusable during that teardown: `configEditor.edit` first awaits
 * `reconcileProfilePatches`, whose `loader.await()` waits for every entry's
 * unload — including the settings entry that is already unloading. The observed
 * result was either `cannot get required service "configEditor" in inactive
 * context` (service gone) or a write that never settles (service still
 * committed but the tree is going down). A restore through the settings service
 * is therefore only possible while the app is still up.
 *
 * dsh exposes no pre-dispose hook, and dsh's graceful-stop paths (SIGTERM ->
 * `shutdown.interrupt`, SIGINT -> 130) invoke the process listeners
 * synchronously before disposing on a microtask. Adding a listener at signal
 * time cannot help either: EventEmitter snapshots its listener list before
 * invoking it, so removing dsh's controller from inside a handler would not
 * stop it in that same emission. This hook therefore takes dsh's signal
 * listeners over WHEN THE PLUGIN LOADS and holds them for the plugin's
 * lifetime, so it is the only listener on each graceful-stop signal. When one
 * fires it runs the bounded restore with the app still fully up, puts the held
 * listeners back and re-emits the same signal, so dsh's controller disposes
 * exactly as before. A repeated signal during the restore hands over at once,
 * so an impatient second Ctrl+C still shuts the process down; disposing the
 * hook (plugin unload/HMR) gives the listeners straight back.
 *
 * Residual: a stop that never raises these signals cannot run a restore
 * through the settings service; the plugin's own disposer still attempts it
 * and reports the row as untouched when the service is already inactive. A
 * force-kill is one such stop; the non-signal graceful path is `ctx.appExit`,
 * which every dsh surface uses to request a bounded exit (the one-shot runner
 * after its session flush, stdin EOF, and cmdline help/version/parse-error).
 * appExit calls the launcher's `shutdown.shutdown(code)`, which queues
 * `fiber.dispose` on a microtask: no event or callback runs before disposal,
 * and the exit function is captured by its consumers before this plugin mounts,
 * so it cannot be wrapped here.
 */

/** The slice of `process` this hook uses; injectable for tests. */
export interface GracefulStopProcessLike {
  listeners(event: string): Array<(...args: unknown[]) => unknown>;
  removeListener(event: string, listener: (...args: unknown[]) => unknown): unknown;
  on?(event: string, listener: (...args: unknown[]) => unknown): unknown;
  prependListener?(event: string, listener: (...args: unknown[]) => unknown): unknown;
  emit(event: string, ...args: unknown[]): boolean;
}

/** Handler for a graceful stop that could not restore the row. */
export type GracefulStopRestoreWarn = (message: string, error?: unknown) => void;

/** Wiring for the graceful-stop restore hook. */
export interface GracefulStopRestoreOptions {
  /**
   * The plugin's memoized teardown restore. It must never reject and resolves
   * once the row is back (or the bounded attempt is over).
   */
  restore: () => Promise<void>;
  /** Signals treated as a graceful stop. Defaults to SIGTERM and SIGINT. */
  signals?: readonly string[];
  /** Upper bound on the pre-dispose restore. Defaults to 2500 ms. */
  timeoutMs?: number;
  /** Process seam; defaults to globalThis.process. */
  process?: GracefulStopProcessLike;
  /** Reports a restore that failed or timed out before hand-over. */
  warn?: GracefulStopRestoreWarn;
}

/** The registered hook. */
export interface GracefulStopRestoreHook {
  /** Remove the listeners (idempotent); any taken-over signal is handed back. */
  dispose(): void;
}

/**
 * Default pre-dispose bound. This is a shutdown-latency policy, not a proof
 * the restore finished: the restore's own writes are individually bounded at
 * 5 s, so a slow settings service is handed over to dsh after this wait (the
 * timeout is logged) instead of delaying the stop further.
 */
export const GRACEFUL_STOP_RESTORE_TIMEOUT_MS = 2500;

/** Default graceful-stop signals. */
const GRACEFUL_STOP_SIGNALS: readonly string[] = ["SIGTERM", "SIGINT"];

type Listener = (...args: unknown[]) => unknown;

/**
 * Install the pre-dispose restore hook and return its disposer.
 *
 * Never throws: a process object without the required seats makes the hook a
 * no-op, so an unusual host keeps its previous shutdown behaviour.
 *
 * A seat is required for BOTH halves of the takeover: `on` (or
 * `prependListener`) to install our own listener, and `prependListener` (or
 * `on`) to put dsh's held listeners back. Installing over a seam that can
 * only remove listeners would leave Ctrl-C/SIGTERM silently dead after one
 * signal, so such a seam is refused instead.
 */
export function installGracefulStopRestore(
  options: GracefulStopRestoreOptions,
): GracefulStopRestoreHook {
  const target =
    options.process ?? (globalThis as { process?: GracefulStopProcessLike }).process;
  if (
    target === undefined ||
    typeof target.listeners !== "function" ||
    typeof target.removeListener !== "function" ||
    typeof target.emit !== "function" ||
    (typeof target.prependListener !== "function" &&
      typeof target.on !== "function")
  ) {
    return { dispose() {} };
  }
  const timeoutMs =
    typeof options.timeoutMs === "number" && Number.isFinite(options.timeoutMs) && options.timeoutMs >= 0
      ? options.timeoutMs
      : GRACEFUL_STOP_RESTORE_TIMEOUT_MS;
  const signals = options.signals ?? GRACEFUL_STOP_SIGNALS;
  const owned = new Map<string, Listener>();
  // Listeners that were already installed (dsh's shutdown controller) are held
  // here for the plugin's lifetime: EventEmitter snapshots its listener list
  // before invoking it, so removing a listener DURING a signal emission would
  // not stop it. Only this hook may see the signal, and it puts the held
  // listeners back (and re-emits) once the restore is done.
  const held = new Map<string, Listener[]>();
  let handling: string | undefined;
  let handedOver = false;
  let disposed = false;

  /**
   * Register a listener ahead of any that appeared meanwhile.
   * `prependListener` keeps the original position a held listener had; a seam
   * without it can only append, which is still a working listener — never a
   * dropped one.
   */
  const addListener = (signal: string, listener: Listener): boolean => {
    if (typeof target.prependListener === "function") {
      target.prependListener(signal, listener);
      return true;
    }
    if (typeof target.on === "function") {
      target.on(signal, listener);
      return true;
    }
    return false;
  };

  const releaseHeld = (signal: string): void => {
    const taken = held.get(signal);
    if (taken === undefined) return;
    held.delete(signal);
    // Reverse order + prepend restores the original relative order: a b held,
    // c added meanwhile -> prepend b, prepend a -> a b c.
    for (const other of [...taken].reverse()) {
      if (addListener(signal, other)) continue;
      // Never drop a held listener silently: a missing seat means the process
      // may now ignore this signal.
      options.warn?.(
        `could not restore a held ${signal} listener; graceful stop handling may be incomplete`,
      );
    }
  };

  const handOver = (signal: string, args: unknown[]): void => {
    if (disposed || handedOver) return;
    handedOver = true;
    // Release every signal this hook still owns, not just the one being handed
    // over: after one graceful stop a later SIGINT must reach dsh's own
    // listener instead of being swallowed here.
    for (const [ownedSignal, listener] of [...owned]) {
      target.removeListener(ownedSignal, listener);
      owned.delete(ownedSignal);
      releaseHeld(ownedSignal);
    }
    target.emit(signal, ...args);
  };

  const onSignal = (signal: string, args: unknown[]): void => {
    if (disposed || handedOver) return;
    if (handling !== undefined) {
      // A second signal means the human wants out now: stop waiting for the
      // restore and let dsh's controller dispose.
      handOver(handling, []);
      return;
    }
    handling = signal;
    const restore = Promise.resolve()
      .then(() => options.restore())
      .catch((error: unknown) => {
        options.warn?.("model-choice settings restore before shutdown failed", error);
      });
    let timer: ReturnType<typeof setTimeout> | undefined;
    const bound = new Promise<void>((resolve) => {
      timer = setTimeout(() => {
        options.warn?.(
          "model-choice settings restore before shutdown timed out after " +
            String(timeoutMs) +
            " ms; continuing the stop",
        );
        resolve();
      }, timeoutMs);
    });
    void Promise.race([restore, bound]).finally(() => {
      if (timer !== undefined) clearTimeout(timer);
      handOver(signal, args);
    });
  };

  for (const signal of signals) {
    const listener: Listener = (...args: unknown[]) => {
      onSignal(signal, args);
    };
    const existing = target.listeners(signal).filter((other) => other !== listener);
    for (const other of existing) target.removeListener(signal, other);
    held.set(signal, existing);
    owned.set(signal, listener);
    if (typeof target.prependListener === "function") {
      target.prependListener(signal, listener);
    } else if (typeof target.on === "function") {
      target.on(signal, listener);
    }
  }

  return {
    dispose() {
      if (disposed) return;
      // A restore in flight still owes the process its signal: hand it over
      // rather than dropping it (the held listeners are released either way).
      if (handling !== undefined && !handedOver) handOver(handling, []);
      disposed = true;
      for (const [signal, listener] of owned) {
        target.removeListener(signal, listener);
        releaseHeld(signal);
      }
      owned.clear();
    },
  };
}
