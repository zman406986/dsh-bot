































import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { FileBlobStore, SqliteLedger } from "@racoons/core";
import type { Clock, Ledger, RecallId, RecallRecord } from "@racoons/core";
import type { DshToolHost } from "racoons-dsh";
import {
  createRacoonsPlugin,
  defaultStorageRoot,
  registerPluginTools,
  resolveSessionStorage,
} from "racoons-dsh/plugin";
import type {
  DshLlmService,
  DshMountContext,
  RacoonsEnforcement,
  RacoonsJournalRecord,
  RacoonsPluginConfig,
} from "racoons-dsh/plugin";






export interface RacoonsHostContext {
  on(name: string, callback: (...args: never[]) => unknown): unknown;
  
  get?(name: string): unknown;
}


export interface RacoonsMountOptions {
  




  readonly enforcement: RacoonsEnforcement;
  
  readonly racoonsStorageRoot?: string;
  
  readonly contextWindowTokens?: number | null;
}


export interface RacoonsRecallToolSurface {
  register?(definition: unknown): () => void;
}






export interface RacoonsMountHandle {
  




  ledgerOf(sessionId: string): Ledger;
  
  ledgerFor(sessionId: string): Promise<Ledger>;
  
  recallFor(sessionId: string): (id: string) => Promise<RecallRecord>;
  



  recallTools(surface: RacoonsRecallToolSurface | undefined, sessionId: string): () => void;
  





  recallToolDefs(sessionId: string): readonly unknown[];
  
  dispose(): Promise<void>;
}


const NOOP_TOOL_HOST: DshToolHost = Object.freeze({
  register: () => () => {},
});





function warnLine(message: string): void {
  try {
    console.warn(message.startsWith("racoons:") ? message : `racoons: ${message}`);
  } catch {
    
  }
}






export const RACOONS_JOURNAL_FULL_TEXT_ENV = "DSH_RACOONS_JOURNAL_FULL_TEXT";


export interface JournalSinkOptions {
  





  readonly includeText?: boolean;
}







function metadataOnlyJournalFields(
  record: RacoonsJournalRecord,
): Record<string, unknown> {
  const fields: Record<string, unknown> = { ...record };
  delete fields["raw"];
  for (const key of ["replacements", "appendRecords"]) {
    const value = fields[key];
    if (!Array.isArray(value)) continue;
    fields[key] = value.map((entry) => {
      if (entry === null || typeof entry !== "object") return entry;
      const copy: Record<string, unknown> = { ...(entry as Record<string, unknown>) };
      delete copy["text"];
      return copy;
    });
  }
  return fields;
}











export function createJournalSink(
  write: (line: string) => void = (line) => {
    console.info(line);
  },
  options: JournalSinkOptions = {},
): (record: RacoonsJournalRecord) => void {
  const includeText =
    options.includeText ??
    (() => {
      try {
        return process.env[RACOONS_JOURNAL_FULL_TEXT_ENV] === "1";
      } catch {
        return false;
      }
    })();
  return (record) => {
    try {
      const fields = includeText
        ? { ...record }
        : metadataOnlyJournalFields(record);
      delete fields["kind"];
      write(`racoons: ${record.kind} ${JSON.stringify(fields)}`);
    } catch {
      try {
        write(`racoons: ${record.kind}`);
      } catch {
        
      }
    }
  };
}


function readLlm(ctx: RacoonsHostContext): DshLlmService | undefined {
  try {
    const value = ctx.get?.("llm");
    if (
      value !== null &&
      typeof value === "object" &&
      typeof (value as { stream?: unknown }).stream === "function"
    ) {
      return value as DshLlmService;
    }
  } catch {
    
    
  }
  return undefined;
}










function mountContextFor(
  ctx: RacoonsHostContext,
  offs: Array<() => void>,
  cleanups: unknown[],
): DshMountContext {
  const mountCtx: DshMountContext = {
    on(event, listener) {
      const off = ctx.on(event, listener as (...args: never[]) => void);
      if (typeof off === "function") offs.push(off as () => void);
      return off;
    },
    effect(register) {
      
      
      
      cleanups.push(register());
      return undefined;
    },
    logger: { warn: warnLine },
    tools: NOOP_TOOL_HOST,
    get(name) {
      try {
        return ctx.get?.(name);
      } catch {
        return undefined;
      }
    },
  };
  const llm = readLlm(ctx);
  if (llm !== undefined) mountCtx.llm = llm;
  return mountCtx;
}













export function createRacoonsMountHandle(
  ctx: RacoonsHostContext,
  options: RacoonsMountOptions,
): RacoonsMountHandle {
  const root = options.racoonsStorageRoot ?? defaultStorageRoot();
  const clock: Clock = { nowMs: () => Date.now() };
  const offs: Array<() => void> = [];
  
  const cleanups: unknown[] = [];
  const ledgers = new Map<string, Ledger>();
  const opening = new Map<string, Promise<Ledger>>();
  let disposed = false;

  async function openNow(sessionId: string): Promise<Ledger> {
    const target = resolveSessionStorage(root, sessionId);
    mkdirSync(dirname(target.databasePath), { recursive: true });
    mkdirSync(target.blobRoot, { recursive: true });
    const ledger = await SqliteLedger.open({
      databasePath: target.databasePath,
      blobStore: new FileBlobStore(target.blobRoot),
      clock,
    });
    if (disposed) {
      
      await ledger.close().catch(() => {});
      throw new Error(`racoons: the mount for session ${sessionId} is disposed`);
    }
    ledgers.set(sessionId, ledger);
    return ledger;
  }

  function ledgerFor(sessionId: string): Promise<Ledger> {
    const known = ledgers.get(sessionId);
    if (known !== undefined) return Promise.resolve(known);
    const inFlight = opening.get(sessionId);
    if (inFlight !== undefined) return inFlight;
    const started = openNow(sessionId);
    opening.set(sessionId, started);
    
    
    started.catch(() => {
      if (opening.get(sessionId) === started) opening.delete(sessionId);
    });
    return started;
  }

  function ledgerOf(sessionId: string): Ledger {
    const ledger = ledgers.get(sessionId);
    if (ledger === undefined) {
      throw new Error(
        `racoons: no ledger is open for session ${sessionId}; ` +
          "the session has not reached a step boundary since the mount started",
      );
    }
    return ledger;
  }

  









  function recallFor(sessionId: string): (id: string) => Promise<RecallRecord> {
    return async (id: string) => ledgerOf(sessionId).recall(id as RecallId);
  }

  const config: RacoonsPluginConfig = {
    enforcement: options.enforcement,
    racoonsStorageRoot: root,
    contextWindowTokens: options.contextWindowTokens ?? null,
  };
  const plugin = createRacoonsPlugin({
    config,
    openLedger: ledgerFor,
    journal: createJournalSink(),
    tools: NOOP_TOOL_HOST,
  });
  
  
  
  const applied = plugin.apply(mountContextFor(ctx, offs, cleanups), {});
  applied.catch((error: unknown) => {
    warnLine(`mount: ${error instanceof Error ? error.message : String(error)}`);
  });

  let disposing: Promise<void> | undefined;
  return {
    ledgerOf,
    ledgerFor,
    recallFor,
    recallToolDefs(sessionId) {
      const captured: unknown[] = [];
      registerPluginTools(
        {
          register: (definition) => {
            captured.push(definition);
            return () => {};
          },
        },
        { recall: recallFor(sessionId) },
      );
      return captured;
    },
    recallTools(surface, sessionId) {
      if (surface === undefined || typeof surface.register !== "function") {
        return () => {};
      }
      return registerPluginTools(
        { register: (definition) => (surface.register as (d: unknown) => () => void)(definition) },
        { recall: recallFor(sessionId) },
      );
    },
    dispose() {
      disposing ??= (async () => {
        disposed = true;
        for (const off of offs.splice(0).reverse()) {
          try {
            off();
          } catch {
            
          }
        }
        
        await applied.catch(() => {});
        
        
        for (const cleanup of cleanups.splice(0).reverse()) {
          try {
            if (typeof cleanup === "function") await (cleanup as () => unknown)();
          } catch {
            
          }
        }
        const open = [...ledgers.values()];
        ledgers.clear();
        opening.clear();
        await Promise.all(open.map((ledger) => ledger.close().catch(() => {})));
      })();
      return disposing;
    },
  };
}






export function registerRacoonsMount(
  ctx: RacoonsHostContext,
  options: RacoonsMountOptions,
): RacoonsMountHandle {
  return createRacoonsMountHandle(ctx, options);
}
