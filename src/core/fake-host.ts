import type { DshHost } from "./dsh-host.js";
import type { AccessRequestEvent } from "./access-types.js";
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


export interface WakeOriginCall {
  sessionId: string;
  origin: AgentMessageWakeOrigin | undefined;
}







export class FakeDshHost implements DshHost {
  readonly spawnCalls: SpawnCall[] = [];
  




  readonly dispatcherSpawnCalls: DispatcherSpawnCall[] = [];
  readonly interruptCalls: string[] = [];
  readonly sendMessageCalls: SendMessageCall[] = [];
  readonly wakeCalls: string[] = [];
  






  readonly wakeOrigins: WakeOriginCall[] = [];
  readonly interruptDispatcherCalls: string[] = [];
  





  readonly dormantWakeCalls: SendMessageCall[] = [];
  




  readonly workerWakes = new Map<string, string>();

  #settledCallbacks: Array<(event: SettledEvent) => void> = [];
  #stepBoundaryCallbacks: Array<(workerId: string) => void | Promise<void>> = [];
  #accessRequestCallbacks: Array<(event: AccessRequestEvent) => void> = [];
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
    const dispatcherId = `fake-dispatcher-${this.#nextDispatcherId++}`;
    this.dispatcherSpawnCalls.push({ opts, dispatcherId });
    return { dispatcherId };
  }

  async interruptWorker(workerId: string): Promise<void> {
    this.interruptCalls.push(workerId);
  }

  async sendMessage(workerId: string, message: string): Promise<void> {
    this.sendMessageCalls.push({ workerId, message });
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

  onAccessRequest(cb: (event: AccessRequestEvent) => void): void {
    this.#accessRequestCallbacks.push(cb);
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

  
  fireAccessRequest(event: AccessRequestEvent): void {
    for (const cb of [...this.#accessRequestCallbacks]) {
      cb(event);
    }
  }
}

