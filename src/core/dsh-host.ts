import type { AccessRequestEvent } from "./access-types.js";
import type { AgentMessageWakeOrigin } from "./peer-types.js";
import type {
  DispatcherSpawnOptions,
  DispatcherSpawnResult,
  SettledEvent,
  SpawnOptions,
} from "./types.js";






export interface DshHost {
  









  spawnWorker(prompt: string, opts: SpawnOptions): Promise<string>;
  











  spawnDispatcher(opts: DispatcherSpawnOptions): Promise<DispatcherSpawnResult>;
  
  interruptWorker(workerId: string): Promise<void>;
  



  sendMessage(workerId: string, message: string): Promise<void>;
  













  wakeDormantWorker?(workerId: string, message: string): Promise<void>;
  





  rememberWorkerWake?(workerId: string, parentSessionId: string): void;
  





  forgetWorkerWake?(workerId: string): void;
  
  onWorkerSettled(cb: (event: SettledEvent) => void): void;
  



  onStepBoundary(cb: (workerId: string) => void | Promise<void>): void;
  










  requestDispatcherWakeup(
    sessionId: string,
    origin?: AgentMessageWakeOrigin,
  ): Promise<void>;
  





  requestDispatcherInterrupt?(sessionId: string): Promise<void>;
  



  onAccessRequest(cb: (event: AccessRequestEvent) => void): void;
  









  resolveCredential?(
    credentialName: string,
  ): Promise<{ value: string; source: string } | undefined>;
}

