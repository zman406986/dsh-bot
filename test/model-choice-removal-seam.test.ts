/**
 * Removal seam contract (ticket 305 / model-choice removal).
 *
 * Drives the REAL plugin through `apply()` and the collected effect disposers
 * ("disable" = run the disposers LIFO). The only doubles are host services: a
 * settings service that behaves like dsh-settings (revision-guarded update,
 * describe rows), a minimal llm catalog, and a session/agent double used to
 * prove the dispose path never re-writes a live session route.
 *
 * Contracts:
 *   A. valid pre-existing row R -> unlock widens -> dispose restores R exactly.
 *   B. no row -> unlock -> dispose ends neutral {enabled:false, allowedModels:[]}.
 *   C. external edit after the plugin's last write -> dispose leaves it, warns.
 *   D. invalid pre-existing row -> healed neutral before a native-style reader
 *      throws; an absent row is never created.
 *   E. only the "subagent-model-selection-settings" entry changes.
 *   F. dispose performs no session route writes.
 *   G. deliberately NOT asserted: lock may retain the widened row.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  MODEL_CHOICE_COMMAND,
  type AdapterContext,
  type AgentLike,
  type CommandDefinitionLike,
} from "../src/adapter/index.js";
import { apply } from "../src/plugin.js";
import { volatileConfig } from "./support/plugin-config.js";

const NS = "subagent-model-selection-settings";

interface ModelRoute {
  readonly provider: string;
  readonly model: string;
}
interface SelectionPayload {
  readonly enabled: boolean;
  readonly allowedModels: readonly ModelRoute[];
}

const ROUTE_A: ModelRoute = { provider: "prov-a", model: "alpha" };
const ROUTE_B: ModelRoute = { provider: "prov-b", model: "beta" };
const NEUTRAL: SelectionPayload = { enabled: false, allowedModels: [] };

interface SettingsRow {
  readonly value: unknown;
  readonly revision: number;
}
interface UpdateCall {
  readonly namespace: string;
  readonly patch: unknown;
  readonly expectedRevision: number | undefined;
}

/**
 * Settings service double: one row per namespace, monotonic revisions, and the
 * real conflict rule (a stale/absent `expectedRevision` rejects with
 * SettingsConflictError). Every update is recorded.
 */
class FakeSettingsService {
  private readonly rows = new Map<string, SettingsRow>();
  private nextRevision = 1;
  readonly updateCalls: UpdateCall[] = [];

  constructor(entries: ReadonlyArray<readonly [string, unknown]> = []) {
    for (const [namespace, value] of entries) this.writeExternal(namespace, value);
  }

  describe(_options?: unknown): Array<{
    ns: string;
    value: unknown;
    revision: number;
  }> {
    return [...this.rows.entries()].map(([ns, row]) => ({
      ns,
      value: structuredClone(row.value),
      revision: row.revision,
    }));
  }

  read(namespace: string): SettingsRow | undefined {
    return this.rows.get(namespace);
  }

  hasRow(namespace: string): boolean {
    return this.rows.has(namespace);
  }

  /** Another actor edits the row: bumps the revision, records no plugin call. */
  writeExternal(namespace: string, value: unknown): number {
    const revision = this.nextRevision;
    this.nextRevision += 1;
    this.rows.set(namespace, { value: structuredClone(value), revision });
    return revision;
  }

  updatesFor(namespace: string): UpdateCall[] {
    return this.updateCalls.filter((call) => call.namespace === namespace);
  }

  update = async (
    namespace: string,
    patch: unknown,
    expectedRevision?: number,
  ): Promise<void> => {
    this.updateCalls.push({
      namespace,
      patch: structuredClone(patch),
      expectedRevision,
    });
    const current = this.rows.get(namespace);
    if (expectedRevision !== undefined && expectedRevision !== current?.revision) {
      const error = new Error(
        "settings conflict for " +
          namespace +
          ": expected revision " +
          String(expectedRevision) +
          ", actual " +
          String(current?.revision ?? "absent"),
      ) as Error & { code?: string };
      error.name = "SettingsConflictError";
      error.code = "SETTINGS_CONFLICT";
      throw error;
    }
    const merged = {
      ...((current?.value as Record<string, unknown> | undefined) ?? {}),
      ...(patch as Record<string, unknown>),
    };
    this.rows.set(namespace, { value: merged, revision: this.nextRevision });
    this.nextRevision += 1;
  };
}

type Listener = (payload: unknown) => unknown;

interface StubOptions {
  readonly services?: Readonly<Record<string, unknown>>;
  readonly agentsById?: ReadonlyMap<string, unknown>;
}

/**
 * Minimal Cordis-like host. Mirrors test/plugin-scaffold.test.ts:createStubCtx
 * (that helper is local to its test file, so the pattern is repeated here):
 * `effect` collects the returned disposer, `disposeAll` runs them LIFO and
 * AWAITS async disposers.
 */
function createRemovalStubCtx(options: StubOptions = {}) {
  const disposers: Array<() => unknown> = [];
  const listeners = new Map<string, Listener[]>();
  const commands = new Map<string, CommandDefinitionLike>();
  const registeredTools: string[] = [];
  const tableRows = new Map<string, unknown>();
  const services = options.services ?? {};
  const agentsById = options.agentsById ?? new Map<string, unknown>();

  const ctx = {
    disposers,
    registeredTools,
    effect(execute: () => unknown) {
      const result = execute();
      if (typeof result === "function") {
        disposers.push(result as () => unknown);
        return;
      }
      if (
        typeof result === "object" &&
        result !== null &&
        Symbol.iterator in result
      ) {
        for (const item of result as Iterable<unknown>) {
          if (typeof item === "function") disposers.push(item as () => unknown);
        }
      }
    },
    inject() {
      /* Services resolve through get(); nothing is injected eagerly. */
    },
    get(name: string): unknown {
      return services[name];
    },
    on(name: string, listener: Listener, opts?: { prepend?: boolean }): () => void {
      const bucket = listeners.get(name) ?? [];
      if (opts?.prepend === true) bucket.unshift(listener);
      else bucket.push(listener);
      listeners.set(name, bucket);
      return () => {
        const at = bucket.indexOf(listener);
        if (at >= 0) bucket.splice(at, 1);
      };
    },
    commands: {
      register(definition: CommandDefinitionLike): () => void {
        if (commands.has(definition.name)) {
          throw new Error(`command already registered: ${definition.name}`);
        }
        commands.set(definition.name, definition);
        return () => {
          commands.delete(definition.name);
        };
      },
    },
    tools: {
      register(definition: { name: string }): () => void {
        if (registeredTools.includes(definition.name)) {
          throw new Error(`tool already registered: ${definition.name}`);
        }
        registeredTools.push(definition.name);
        return () => {
          const at = registeredTools.indexOf(definition.name);
          if (at >= 0) registeredTools.splice(at, 1);
        };
      },
      get(name: string): unknown {
        return registeredTools.includes(name) ? { name } : undefined;
      },
    },
    agents: {
      get(id: string): unknown {
        return agentsById.get(id);
      },
      create: async (): Promise<never> => {
        throw new Error("agents.create is outside this removal-seam scaffold");
      },
    },
    subagents: {
      startActivation: async () => ({ kind: "rejected", reason: "stub" }),
    },
    jobs: {
      get: () => undefined,
      list: () => [],
      cancel: () => false,
    },
    storageDomain: {
      open() {
        return {
          table() {
            return {
              get: (key: string) => tableRows.get(key),
              entries: () => tableRows.entries(),
              put: async (key: string, value: unknown) => {
                tableRows.set(key, value);
              },
              delete: async (key: string) => {
                tableRows.delete(key);
              },
            };
          },
          close: async () => undefined,
        };
      },
    },
    hasCommand(name: string): boolean {
      return commands.has(name);
    },
    async invokeCommand(
      commandId: string,
      rawInput: string,
      agent: unknown,
    ): Promise<unknown> {
      const definition = commands.get(commandId);
      if (definition === undefined) {
        throw new Error(`command not registered: ${commandId}`);
      }
      return await definition.handler({ commandId, rawInput, agent } as never);
    },
    async disposeAll(): Promise<void> {
      const failures: unknown[] = [];
      for (let index = disposers.length - 1; index >= 0; index -= 1) {
        try {
          await disposers[index]();
        } catch (error) {
          failures.push(error);
        }
      }
      if (failures.length > 0) {
        throw new AggregateError(failures, "one or more plugin disposers rejected");
      }
    },
  };
  return ctx;
}

type StubCtx = ReturnType<typeof createRemovalStubCtx>;

const AGENT = {
  session: { id: "session-removal-seam", header: {} },
} as unknown as AgentLike;

const FAKE_LLM = {
  listProviders: () => [{ id: "prov-a" }, { id: "prov-b" }],
  listModels: async (provider: string) =>
    provider === "prov-a"
      ? [{ id: "alpha" }]
      : provider === "prov-b"
        ? [{ id: "beta" }]
        : [],
};

/** Let fire-and-forget boot wiring (whenReady -> heal -> reconcile) settle. */
async function drainAsync(ticks = 60): Promise<void> {
  for (let index = 0; index < ticks; index += 1) {
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
}

async function waitFor(predicate: () => boolean, timeoutMs = 1000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return true;
    await new Promise<void>((resolve) => setTimeout(resolve, 5));
  }
  return predicate();
}

function snapshotRow(settings: FakeSettingsService, namespace = NS): SelectionPayload {
  const row = settings.read(namespace);
  assert.ok(row !== undefined, `expected settings row ${namespace} to exist`);
  return row.value as SelectionPayload;
}

function captureWarnings(): { warnings: string[]; restore(): void } {
  const original = console.warn;
  const warnings: string[] = [];
  console.warn = (...args: unknown[]) => {
    warnings.push(args.map((entry) => String(entry)).join(" "));
  };
  return {
    warnings,
    restore() {
      console.warn = original;
    },
  };
}

/** What native DSH does when it reads the row at top-level session creation. */
function nativeStyleReadValue(value: unknown): SelectionPayload {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("native DSH: malformed subagent model-selection row");
  }
  const record = value as Record<string, unknown>;
  if (typeof record.enabled !== "boolean" || !Array.isArray(record.allowedModels)) {
    throw new Error("native DSH: malformed subagent model-selection row");
  }
  const allowedModels = record.allowedModels.map((entry) => {
    if (typeof entry !== "object" || entry === null) {
      throw new Error("native DSH: malformed allowedModels entry");
    }
    const route = entry as Record<string, unknown>;
    if (typeof route.provider !== "string" || typeof route.model !== "string") {
      throw new Error("native DSH: malformed allowedModels entry");
    }
    return { provider: route.provider, model: route.model };
  });
  if (record.enabled && allowedModels.length === 0) {
    throw new Error("native DSH: subagent model selection enabled with no routes");
  }
  return { enabled: record.enabled, allowedModels };
}

async function boot(settings: FakeSettingsService, extra: Partial<StubOptions> = {}) {
  const ctx = createRemovalStubCtx({
    ...extra,
    services: { settings, llm: FAKE_LLM, ...(extra.services ?? {}) },
  });
  apply(ctx as unknown as AdapterContext, volatileConfig({ enabled: true }));
  assert.equal(ctx.hasCommand(MODEL_CHOICE_COMMAND), true, "model-choice command registered");
  await drainAsync();
  return ctx;
}

async function unlockThroughPlugin(ctx: StubCtx, agent: unknown = AGENT): Promise<void> {
  const result = (await ctx.invokeCommand(MODEL_CHOICE_COMMAND, "unlock", agent)) as {
    kind?: string;
    text?: string;
  };
  assert.equal(
    result.kind,
    "success",
    `unlock through the real command failed: ${String(result.text)}`,
  );
}

describe("model-choice removal seam (ticket 305)", () => {
  it("A: removal restores the pre-plugin valid row exactly", async () => {
    const original: SelectionPayload = { enabled: true, allowedModels: [ROUTE_A] };
    const settings = new FakeSettingsService([[NS, original]]);
    const ctx = await boot(settings);
    assert.equal(settings.updateCalls.length, 0, "boot must not write a valid row");

    await unlockThroughPlugin(ctx);
    const widened = snapshotRow(settings);
    assert.deepEqual(
      widened,
      { enabled: true, allowedModels: [ROUTE_A, ROUTE_B] },
      "precondition: unlock widens the row",
    );
    const revisionAfterUnlock = settings.read(NS)!.revision;
    const callsAfterUnlock = settings.updateCalls.length;

    await ctx.disposeAll();

    assert.deepEqual(snapshotRow(settings), original, "row restored to R exactly");
    assert.equal(settings.updateCalls.length, callsAfterUnlock + 1, "exactly one restore write");
    const restore = settings.updateCalls.at(-1)!;
    assert.equal(restore.namespace, NS);
    assert.equal(
      restore.expectedRevision,
      revisionAfterUnlock,
      "restore is revision-guarded against the row it overwrites",
    );
    assert.ok(settings.read(NS)!.revision > revisionAfterUnlock);
  });

  it("B: removal of a plugin-created row ends neutral, never enabled+empty", async () => {
    const settings = new FakeSettingsService();
    const ctx = await boot(settings);
    assert.equal(settings.hasRow(NS), false, "absent row is not created at boot");
    assert.equal(settings.updateCalls.length, 0);

    await unlockThroughPlugin(ctx);
    assert.deepEqual(snapshotRow(settings), {
      enabled: true,
      allowedModels: [ROUTE_A, ROUTE_B],
    });
    const revisionAfterUnlock = settings.read(NS)!.revision;
    const callsAfterUnlock = settings.updateCalls.length;

    await ctx.disposeAll();

    const final = snapshotRow(settings);
    assert.deepEqual(final, NEUTRAL, "last write is the neutral payload");
    assert.equal(
      final.enabled && final.allowedModels.length === 0,
      false,
      "never leave enabled with an empty route list",
    );
    assert.equal(settings.updateCalls.length, callsAfterUnlock + 1);
    assert.equal(settings.updateCalls.at(-1)!.expectedRevision, revisionAfterUnlock);
  });

  it("C: removal leaves an externally edited row untouched and warns", async () => {
    const settings = new FakeSettingsService([
      [NS, { enabled: true, allowedModels: [ROUTE_A] }],
    ]);
    const ctx = await boot(settings);
    await unlockThroughPlugin(ctx);

    const edited: SelectionPayload = { enabled: true, allowedModels: [ROUTE_A, ROUTE_B, { provider: "prov-c", model: "gamma" }] };
    settings.writeExternal(NS, edited);
    const callsBeforeDispose = settings.updateCalls.length;
    const warnings = captureWarnings();
    try {
      await ctx.disposeAll();
      assert.equal(
        settings.updateCalls.length,
        callsBeforeDispose,
        "dispose must not overwrite a row edited after the last plugin write",
      );
      assert.deepEqual(snapshotRow(settings), edited, "edited row left exactly as found");
      assert.ok(
        warnings.warnings.some((line) => line.includes("changed after the plugin's last write")),
        `expected an explanatory warning; got: ${JSON.stringify(warnings.warnings)}`,
      );
    } finally {
      warnings.restore();
    }
  });

  it("D1: boot heals an invalid enabled-empty row before a native reader reads it", async () => {
    const invalid: SelectionPayload = { enabled: true, allowedModels: [] };
    assert.throws(
      () => nativeStyleReadValue(invalid),
      /enabled with no routes/,
      "the native reader double really rejects enabled+empty",
    );
    const settings = new FakeSettingsService([[NS, invalid]]);
    await boot(settings);

    const healed = await waitFor(() => {
      const row = settings.read(NS);
      return row !== undefined && row.value !== null && typeof row.value === "object" &&
        (row.value as SelectionPayload).enabled === false;
    });
    assert.equal(healed, true, "boot heal must neutralise the invalid row");
    assert.deepEqual(snapshotRow(settings), NEUTRAL);
    assert.doesNotThrow(() => nativeStyleReadValue(settings.read(NS)!.value));
  });

  it("D2: boot does not create an absent row", async () => {
    const settings = new FakeSettingsService();
    await boot(settings);
    await waitFor(() => false, 25);
    await drainAsync();
    assert.equal(settings.hasRow(NS), false, "absent row stays absent");
    assert.equal(settings.updateCalls.length, 0, "no settings writes for an absent row");
  });

  it("E: removal touches only the model-selection namespace", async () => {
    const otherRows: ReadonlyArray<readonly [string, unknown]> = [
      ["unrelated-plugin-defaults", { model: "keep-me", temperature: 0.2 }],
      ["ui-theme", { mode: "dark", accent: "blue" }],
    ];
    const settings = new FakeSettingsService([
      [NS, { enabled: true, allowedModels: [ROUTE_A] }],
      ...otherRows,
    ]);
    const before = new Map(
      otherRows.map(([namespace]) => [namespace, structuredClone(settings.read(namespace)!)]),
    );
    const ctx = await boot(settings);
    await unlockThroughPlugin(ctx);
    await ctx.disposeAll();

    assert.ok(settings.updateCalls.length >= 1, "removal actually wrote the target row");
    assert.deepEqual(
      [...new Set(settings.updateCalls.map((call) => call.namespace))],
      [NS],
      "only the model-selection namespace was written",
    );
    for (const [namespace] of otherRows) {
      assert.deepEqual(
        settings.read(namespace),
        before.get(namespace),
        `unrelated settings row ${namespace} is untouched (value and revision)`,
      );
    }
  });

  it("F: removal performs no session route writes", async () => {
    const sessionCalls: string[] = [];
    const sessionTarget: Record<string, unknown> = {
      id: "session-live",
      header: { id: "session-live" },
      route: { provider: "prov-a", model: "alpha" },
    };
    const sessionDouble = new Proxy(sessionTarget, {
      get(target, property, receiver) {
        const value = Reflect.get(target, property, receiver);
        if (typeof value === "function") {
          return (..._args: unknown[]) => {
            sessionCalls.push(`call:${String(property)}`);
            return undefined;
          };
        }
        return value;
      },
      set(target, property, value, receiver) {
        sessionCalls.push(`set:${String(property)}`);
        return Reflect.set(target, property, value, receiver);
      },
    });
    const agentDouble = {
      session: sessionDouble,
      sessionId: "session-live",
    } as unknown as AgentLike;

    const settings = new FakeSettingsService([
      [NS, { enabled: true, allowedModels: [ROUTE_A] }],
    ]);
    const ctx = await boot(settings, {
      agentsById: new Map<string, unknown>([["session-live", agentDouble]]),
    });
    await unlockThroughPlugin(ctx, agentDouble);
    await ctx.disposeAll();

    assert.deepEqual(
      sessionCalls,
      [],
      `dispose must not mutate a live session route; calls: ${JSON.stringify(sessionCalls)}`,
    );
    assert.deepEqual(sessionTarget.route, { provider: "prov-a", model: "alpha" });
  });
});
