










































export interface GracefulStopProcessLike {
  listeners(event: string): Array<(...args: unknown[]) => unknown>;
  removeListener(event: string, listener: (...args: unknown[]) => unknown): unknown;
  on?(event: string, listener: (...args: unknown[]) => unknown): unknown;
  prependListener?(event: string, listener: (...args: unknown[]) => unknown): unknown;
  emit(event: string, ...args: unknown[]): boolean;
}


export type GracefulStopRestoreWarn = (message: string, error?: unknown) => void;


export interface GracefulStopRestoreOptions {
  



  restore: () => Promise<void>;
  
  signals?: readonly string[];
  
  timeoutMs?: number;
  
  process?: GracefulStopProcessLike;
  
  warn?: GracefulStopRestoreWarn;
}


export interface GracefulStopRestoreHook {
  
  dispose(): void;
}







export const GRACEFUL_STOP_RESTORE_TIMEOUT_MS = 2500;


const GRACEFUL_STOP_SIGNALS: readonly string[] = ["SIGTERM", "SIGINT"];

type Listener = (...args: unknown[]) => unknown;







export function installGracefulStopRestore(
  options: GracefulStopRestoreOptions,
): GracefulStopRestoreHook {
  const target =
    options.process ?? (globalThis as { process?: GracefulStopProcessLike }).process;
  if (
    target === undefined ||
    typeof target.listeners !== "function" ||
    typeof target.removeListener !== "function" ||
    typeof target.emit !== "function"
  ) {
    return { dispose() {} };
  }
  const timeoutMs =
    typeof options.timeoutMs === "number" && Number.isFinite(options.timeoutMs) && options.timeoutMs >= 0
      ? options.timeoutMs
      : GRACEFUL_STOP_RESTORE_TIMEOUT_MS;
  const signals = options.signals ?? GRACEFUL_STOP_SIGNALS;
  const owned = new Map<string, Listener>();
  
  
  
  
  
  const held = new Map<string, Listener[]>();
  let handling: string | undefined;
  let handedOver = false;
  let disposed = false;

  const releaseHeld = (signal: string): void => {
    const taken = held.get(signal);
    if (taken === undefined) return;
    held.delete(signal);
    for (const other of taken) {
      if (typeof target.on === "function") target.on(signal, other);
    }
  };

  const handOver = (signal: string, args: unknown[]): void => {
    if (disposed || handedOver) return;
    handedOver = true;
    
    
    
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
