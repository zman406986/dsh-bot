import type { DshHost } from "./dsh-host.js";
import {
  isTerminalStatus,
  type SpawnRequest,
  type SteerResult,
  type StopResult,
  type WorkerRecord,
  type WorkerStatus,
} from "./types.js";
import {
  createSteerQueue,
  type SteerQueue,
  wrapParentCorrection,
} from "./steer-queue.js";
import { applyEvent, type WorkerEvent } from "./worker-fsm.js";






export interface Multitask {
  
  spawnWorker(request: SpawnRequest): Promise<string>;
  








  abortWorker(workerId: string): Promise<StopResult>;
  




  steerWorker(workerId: string, message: string): Promise<SteerResult>;
  
  noteTurnStarted(workerId: string): void;
  
  noteSteerReceived(workerId: string): void;
  
  noteSteerInjected(workerId: string): void;
  listWorkers(parentSessionId: string): WorkerRecord[];
  getWorker(workerId: string): WorkerRecord | undefined;
}

export function createMultitask(host: DshHost): Multitask {
  const workers = new Map<string, WorkerRecord>();
  const steerQueue: SteerQueue = createSteerQueue();

  
  function transition(
    workerId: string,
    event: WorkerEvent,
  ): WorkerStatus | undefined {
    const record = workers.get(workerId);
    if (record === undefined) return undefined;
    const next = applyEvent(record.status, event);
    if (next === null) return undefined;
    record.status = next;
    return next;
  }

  host.onWorkerSettled((event) => {
    const next = transition(event.workerId, {
      type: "settled",
      status: event.status,
    });
    
    if (next === undefined) return;
    const record = workers.get(event.workerId);
    if (record === undefined) return;
    void host.requestDispatcherWakeup(record.parentSessionId);
  });

  
  
  
  host.onStepBoundary((workerId) => {
    const record = workers.get(workerId);
    if (record === undefined || record.status !== "steering") return;
    const latest = steerQueue.pop(workerId);
    if (latest === undefined) return;
    return host.sendMessage(workerId, wrapParentCorrection(latest)).then(() => {
      transition(workerId, { type: "steer-injected" });
    });
  });

  return {
    async spawnWorker(request: SpawnRequest): Promise<string> {
      const workerId = await host.spawnWorker(request.prompt, {
        parentSessionId: request.parentSessionId,
        streamKey: request.streamKey,
        title: request.title,
      });
      const record: WorkerRecord = {
        workerId,
        parentSessionId: request.parentSessionId,
        streamKey: request.streamKey,
        title: request.title,
        status: "spawned",
        startedAtMs: Date.now(),
        transcriptRef: null,
        todoId: null,
      };
      workers.set(workerId, record);
      return workerId;
    },

    async abortWorker(workerId: string): Promise<StopResult> {
      const record = workers.get(workerId);
      if (record === undefined) {
        throw new Error(`unknown worker: ${workerId}`);
      }
      if (isTerminalStatus(record.status)) {
        
        
        
        return {
          ok: false,
          reason: "already-settled",
          detail: `worker ${workerId} is not running; it may already be done`,
        };
      }
      const next = transition(workerId, { type: "aborted" });
      if (next === undefined) {
        
        return {
          ok: false,
          reason: "already-settled",
          detail: `worker ${workerId} is not running; it may already be done`,
        };
      }
      
      steerQueue.clear(workerId);
      
      
      await host.interruptWorker(workerId);
      return { ok: true };
    },

    async steerWorker(workerId: string, message: string): Promise<SteerResult> {
      const record = workers.get(workerId);
      if (record === undefined) {
        return {
          ok: false,
          reason: "unknown-worker",
          detail: `unknown worker: ${workerId}`,
        };
      }
      
      
      if (record.status !== "running" && record.status !== "steering") {
        return {
          ok: false,
          reason: "not-running",
          detail: `worker ${workerId} is not running; it may already be done`,
        };
      }

      
      steerQueue.park(workerId, message);

      if (record.status === "running") {
        transition(workerId, { type: "steer-received" });
        await host.interruptWorker(workerId);
        
        
        if (workers.get(workerId)?.status !== "steering") {
          steerQueue.clear(workerId);
        }
      }
      
      return { ok: true };
    },

    noteTurnStarted(workerId: string): void {
      transition(workerId, { type: "turn-started" });
    },

    noteSteerReceived(workerId: string): void {
      transition(workerId, { type: "steer-received" });
    },

    noteSteerInjected(workerId: string): void {
      transition(workerId, { type: "steer-injected" });
    },

    listWorkers(parentSessionId: string): WorkerRecord[] {
      return [...workers.values()].filter(
        (worker) => worker.parentSessionId === parentSessionId,
      );
    },

    getWorker(workerId: string): WorkerRecord | undefined {
      return workers.get(workerId);
    },
  };
}

export type {
  SpawnRequest,
  SteerResult,
  StopResult,
  WorkerRecord,
  WorkerStatus,
};
