import type { DshHost } from "./dsh-host.js";
import type { AgentMessageWakeOrigin } from "./peer-types.js";
import type {
  DispatcherSpawnOptions,
  DispatcherSpawnResult,
  SettledEvent,
  SpawnOptions,
} from "./types.js";

export interface SpawnCall {
  prompt: string;
  opts: SpawnOptions;
  workerId: string;
}






export interface DispatcherSpawnCall {
  opts: DispatcherSpawnOptions;
  dispatcherId: string;
}

export interface SendMessageCall {
  workerId: string;
  message: string;
}









export interface InterruptCall {
  workerId: string;
  authorityAvailable: boolean;
}


export interface WakeOriginCall {
  sessionId: string;
  origin: AgentMessageWakeOrigin | undefined;
}







export class FakeDshHost implements DshHost {
  readonly spawnCalls: SpawnCall[] = [];
  




  readonly dispatcherSpawnCalls: DispatcherSpawnCall[] = [];
  readonly interruptCalls: string[] = [];
  




  readonly interruptAuthorityCalls: InterruptCall[] = [];
  





  readonly noInterruptAuthority = new Set<string>();
  readonly sendMessageCalls: SendMessageCall[] = [];
  
  readonly sendMessageFailures: Array<SendMessageCall & { error: unknown }> = [];
  readonly wakeCalls: string[] = [];
  






  readonly wakeOrigins: WakeOriginCall[] = [];
  readonly interruptDispatcherCalls: string[] = [];
  





  readonly dormantWakeCalls: SendMessageCall[] = [];
  




  readonly workerWakes = new Map<string, string>();

  #settledCallbacks: Array<(event: SettledEvent) => void> = [];
  #stepBoundaryCallbacks: Array<(workerId: string) => void | Promise<void>> = [];
  
  #nextSendMessageFailure: { error: unknown } | null = null;
  #nextId = 1;
  




  #nextDispatcherId = 1;

  async spawnWorker(prompt: string, opts: SpawnOptions): Promise<string> {
    const workerId = `fake-worker-${this.#nextId++}`;
    
    
    
    opts.onWorkerId?.(workerId);
    this.spawnCalls.push({ prompt, opts, workerId });
    return workerId;
  }

  



  async spawnDispatcher(
    opts: DispatcherSpawnOptions,
  ): Promise<DispatcherSpawnResult> {
    
    
    
    
    if (
      typeof opts?.parentSessionId !== "string" ||
      opts.parentSessionId.trim() === ""
    ) {
      throw new Error(
        "FakeDshHost: spawnDispatcher requires a non-empty parentSessionId " +
          "(the core type forbids a missing parent)",
      );
    }
    const dispatcherId = `fake-dispatcher-${this.#nextDispatcherId++}`;
    this.dispatcherSpawnCalls.push({ opts, dispatcherId });
    return { dispatcherId };
  }

  async interruptWorker(workerId: string): Promise<void> {
    this.interruptCalls.push(workerId);
    const authorityAvailable = !this.noInterruptAuthority.has(workerId);
    this.interruptAuthorityCalls.push({ workerId, authorityAvailable });
    
    
    
    
    
    if (!authorityAvailable) {
      throw new Error(
        `CordisDshHost: no parent agent bound for worker ${workerId}; the interrupt was not issued`,
      );
    }
  }

  async sendMessage(workerId: string, message: string): Promise<void> {
    const call: SendMessageCall = { workerId, message };
    this.sendMessageCalls.push(call);
    const failure = this.#nextSendMessageFailure;
    if (failure !== null) {
      this.#nextSendMessageFailure = null;
      this.sendMessageFailures.push({ ...call, error: failure.error });
      throw failure.error;
    }
  }

  





  failNextSendMessage(
    error: unknown = new Error(
      "CordisDshHost: no parent agent bound; cannot send",
    ),
  ): void {
    this.#nextSendMessageFailure = { error };
  }

  
  async wakeDormantWorker(workerId: string, message: string): Promise<void> {
    this.dormantWakeCalls.push({ workerId, message });
  }

  
  rememberWorkerWake(workerId: string, parentSessionId: string): void {
    this.workerWakes.set(workerId, parentSessionId);
  }

  
  forgetWorkerWake(workerId: string): void {
    this.workerWakes.delete(workerId);
  }

  onWorkerSettled(cb: (event: SettledEvent) => void): void {
    this.#settledCallbacks.push(cb);
  }

  onStepBoundary(cb: (workerId: string) => void | Promise<void>): void {
    this.#stepBoundaryCallbacks.push(cb);
  }

  




  async requestDispatcherWakeup(
    sessionId: string,
    origin?: AgentMessageWakeOrigin,
  ): Promise<void> {
    this.wakeCalls.push(sessionId);
    this.wakeOrigins.push({ sessionId, origin });
  }

  async requestDispatcherInterrupt(sessionId: string): Promise<void> {
    this.interruptDispatcherCalls.push(sessionId);
  }

  
  fireSettled(event: SettledEvent): void {
    for (const cb of [...this.#settledCallbacks]) {
      cb(event);
    }
  }

  
  async fireStepBoundary(workerId: string): Promise<void> {
    for (const cb of [...this.#stepBoundaryCallbacks]) {
      await cb(workerId);
    }
  }
}

