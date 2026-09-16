import z from "@deepseek-ai/schemastery";
import { createMultitask, type Multitask } from "./core/multitask.js";
import {
  bindDispatcherLifecycle,
  createCordisDshHost,
  createStorageDomainDurability,
  type AdapterContext,
  type CordisDshHost,
  type StorageDomainDurability,
} from "./adapter/index.js";
import { createWorkerAgentDef } from "./worker/agent-def.js";





export const Config = z.object({
  enabled: z.boolean().default(true),
});

export const name = "multitask-dispatcher";








export const inject: string[] = [
  "subagents",
  "agents",
  "jobs",
  "storageDomain",
  "tools",
];

export interface PluginConfig {
  enabled: boolean;
}





type CordisContext = AdapterContext & {
  effect: (dispose: () => void) => void;
};





export function apply(ctx: CordisContext, config: PluginConfig): void {
  if (!config.enabled) {
    return;
  }

  const markers: StorageDomainDurability = createStorageDomainDurability(
    ctx.storageDomain,
  );
  
  const host: CordisDshHost = createCordisDshHost(ctx, {
    markers,
    workerAgentDef: createWorkerAgentDef(),
  });
  const multitask: Multitask = createMultitask(host, { durability: markers });

  
  const lifecycle = bindDispatcherLifecycle(ctx, host, multitask);

  ctx.effect(() => () => {
    lifecycle.unbind();
    host.dispose();
    void markers.dispose();
  });
}
