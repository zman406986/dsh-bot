import type { SettledEvent, SpawnOptions } from "./types.js";






export interface DshHost {
  
  spawnWorker(prompt: string, opts: SpawnOptions): Promise<string>;
  
  interruptWorker(workerId: string): Promise<void>;
  



  sendMessage(workerId: string, message: string): Promise<void>;
  
  onWorkerSettled(cb: (event: SettledEvent) => void): void;
  



  onStepBoundary(cb: (workerId: string) => void | Promise<void>): void;
  
  requestDispatcherWakeup(sessionId: string): Promise<void>;
}
