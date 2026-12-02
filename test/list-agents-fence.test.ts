/**
 * Same-name `list_agents` fence (adapter/list-agents-fence.ts).
 *
 * A layered fake surface mirrors the live host registry: the stock global
 * map is INHERITED, an own-layer registration shadows it by name, and the
 * disposer puts the stock definition back. The helper is structural, so this
 * test needs no dsh package and no network (S8).
 *
 * Pinned here:
 * 1. the gate refuses when the scoped surface cannot be read, does not show
 *    stock `list_agents`, or lacks the agent/root/listing seams (capacity is
 *    optional and degrades);
 * 2. description, no parameters, and output schema are the stock 0.2.3
 *    bytes/shape, with `{ running, limit, agents }` and no id/label fields;
 * 3. a top-level dispatcher (rootOf(caller) === caller) passes the stock
 *    listing through: root row, every continuable descendant, one-shot
 *    dropped, diagnostics projected, live status from `agents.get`;
 * 4. a legacy parented dispatcher keeps only its DIRECT children, so the
 *    summoner root, a sibling dispatcher branch, and a grandchild are absent;
 * 5. a stale `scope` argument cannot widen that clamp;
 * 6. missing, empty, or failed capacity keeps the stock shape and reports
 *    `0/0` with a warning naming `ctx.subagents.capacityOf`;
 * 7. the disposer removes the wrapper and the stock definition is visible
 *    again.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  LIST_AGENTS_DESCRIPTION,
  LIST_AGENTS_ROOT_DESCRIPTION,
  LIST_AGENTS_ROOT_NAME,
  LIST_AGENTS_TOOL_NAME,
  LIST_AGENTS_UNKNOWN_CAPACITY,
  registerListAgentsFence,
  type ListAgentsFenceCapacity,
  type ListAgentsFenceOptions,
  type ListAgentsFenceToolSurface,
} from "../src/adapter/list-agents-fence.js";
import type { SubagentListEntryLike } from "../src/adapter/cordis-dsh-host.js";

const SELF = "session-self";
const OTHER = "session-other";
const PARENT = "session-parent";

/** Stock 0.2.3 description, byte-for-byte (`dsh-tool-subagent-control/lib/index.js:33`). */
const STOCK_DESCRIPTION =
  "List your entire subagent tree: the root agent and all reachable continuable descendants, including yourself. Shared capacity reports running/limit; do not spawn more agents when capacity is limited. Rows carry names, descriptions, and status. A descendant's name is its path from the root, such as reviewer/checker. You can message any other agent in the subagent tree. running means it is working; inactive means no turn is executing; it does not indicate task completion, success, or failure. corrupt, unsupported, or unavailable means this row's own descendants could not be read; the row itself is still a member you can message. While you remain active, you will be notified when a direct child finishes; there is no need to keep checking its status. Use send_message to continue the conversation.";

/** Stock 0.2.3 compiled output schema (`defineTool` output). */
const STOCK_OUTPUT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    running: { type: "integer" },
    limit: { type: "integer" },
    agents: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          name: { type: "string" },
          status: {
            type: "string",
            enum: [
              "running",
              "inactive",
              "corrupt",
              "unsupported",
              "unavailable",
            ],
          },
          description: { type: "string" },
        },
        required: ["name", "status"],
      },
    },
  },
  required: ["running", "limit", "agents"],
};

interface FakeTool {
  readonly name: string;
  readonly description: string;
  readonly parameters: unknown;
  readonly isConcurrencySafe?: () => boolean;
  readonly output: {
    schema: unknown;
    render: (
      args: unknown,
      value: unknown,
    ) => Array<{ readonly type: string; readonly text?: string }>;
    readonly presentationMeta?: unknown;
  };
  execute(args: unknown, exec?: unknown): Promise<unknown>;
}

/** The stock global registration every real dispatcher inherits. */
function stockListAgents(): FakeTool {
  return {
    name: LIST_AGENTS_TOOL_NAME,
    description: STOCK_DESCRIPTION,
    parameters: { type: "object", properties: {} },
    isConcurrencySafe: () => true,
    output: {
      schema: STOCK_OUTPUT_SCHEMA,
      render: () => [{ type: "text", text: "stock" }],
    },
    execute: async () => ({ running: 0, limit: 0, agents: [] }),
  };
}

function otherStockTool(name: string): FakeTool {
  return {
    name,
    description: "some other stock verb",
    parameters: {},
    output: { schema: { type: "object" }, render: () => [] },
    execute: async () => ({}),
  };
}

/**
 * Layered scoped surface: inherited (stock/global) map + OWN map. A name in
 * the own map shadows the inherited one; removing it restores the inherited
 * definition. `getAll` reports the union (own names once).
 */
function createLayeredSurface(
  stock: readonly FakeTool[],
  listing: "getAll" | "schemas" = "getAll",
) {
  const inherited = new Map<string, FakeTool>(
    stock.map((tool) => [tool.name, tool]),
  );
  const own = new Map<string, FakeTool>();
  const listingScopes: unknown[] = [];
  const register = (definition: unknown) => {
    const def = definition as FakeTool;
    if (own.has(def.name)) {
      throw new Error(`tool "${def.name}" is already registered in this scope`);
    }
    own.set(def.name, def);
    let disposed = false;
    return () => {
      if (disposed) return;
      disposed = true;
      own.delete(def.name);
    };
  };
  const tools: ListAgentsFenceToolSurface =
    listing === "getAll"
      ? {
          getAll(scope?: unknown) {
            listingScopes.push(scope);
            const names = new Set([...inherited.keys(), ...own.keys()]);
            return [...names].map((name) => ({ name }));
          },
          register,
        }
      : {
          schemas(scope?: unknown) {
            listingScopes.push(scope);
            const names = new Set([...inherited.keys(), ...own.keys()]);
            return [...names].map((name) => ({ name }));
          },
          register,
        };
  const visible = (name: string): FakeTool | undefined =>
    own.get(name) ?? inherited.get(name);
  return { inherited, own, tools, visible, listingScopes, register };
}

type ListSeam = (
  rootSessionId: string,
  signal?: AbortSignal,
) => Promise<readonly SubagentListEntryLike[]>;

/** Minimal options; callers override only what a case exercises. */
function optionsFor(
  tools: ListAgentsFenceToolSurface,
  overrides: Partial<ListAgentsFenceOptions> = {},
): ListAgentsFenceOptions {
  return {
    tools,
    // The scope is the activated agent; the gate must ask for ITS surface.
    scope: { session: { id: SELF } },
    sessionId: SELF,
    agent: { id: SELF },
    agents: { get: () => undefined },
    rootOf: () => ({ id: SELF }),
    capacityOf: () => ({ running: 0, limit: 4 }),
    listDescendants: async () => [],
    ...overrides,
  };
}

function child(
  id: string,
  path: string,
  label: string,
  parentId = SELF,
  depth = 1,
): SubagentListEntryLike {
  return { id, path, label, mode: "continuable", parentId, depth };
}

function diagnostic(
  id: string,
  path: string,
  reason: "corrupt" | "unsupported" | "unavailable",
  parentId = SELF,
  depth = 1,
): SubagentListEntryLike {
  return { id, path, kind: "diagnostic", reason, parentId, depth };
}

/** A fence over a fresh layered surface, plus the seams' own call log. */
function createFence(options: {
  readonly descendants?: readonly SubagentListEntryLike[];
  readonly statuses?: ReadonlyMap<string, string>;
  readonly rootId?: string;
  readonly capacity?: ListAgentsFenceCapacity;
  readonly capacitySeam?: "present" | "missing" | "undefined" | "throws";
} = {}) {
  const stock = stockListAgents();
  const surface = createLayeredSurface([stock, otherStockTool("send_message")]);
  const descendantCalls: Array<{ root: string; signal?: AbortSignal }> = [];
  const rootCalls: unknown[] = [];
  const capacityCalls: unknown[] = [];
  const warnings: Array<{ message: string; error: unknown }> = [];
  const capacitySeam = options.capacitySeam ?? "present";
  const agent = { id: SELF };
  const statuses = options.statuses ?? new Map<string, string>();
  const listDescendants: ListSeam = async (rootSessionId, signal) => {
    descendantCalls.push(
      signal === undefined
        ? { root: rootSessionId }
        : { root: rootSessionId, signal },
    );
    return options.descendants ?? [];
  };
  const overrides: Partial<ListAgentsFenceOptions> = {
    agent,
    agents: {
      get: (id: unknown) => {
        const status = statuses.get(String(id));
        return status === undefined ? undefined : { status };
      },
    },
    rootOf: (caller: unknown) => {
      rootCalls.push(caller);
      return { id: options.rootId ?? SELF };
    },
    capacityOf: (caller: unknown) => {
      capacityCalls.push(caller);
      if (capacitySeam === "throws") {
        throw new Error("capacity seam is down");
      }
      if (capacitySeam === "undefined") return undefined;
      return options.capacity ?? { running: 0, limit: 4 };
    },
    listDescendants,
    logWarning: (message: string, error?: unknown) => {
      warnings.push({ message, error });
    },
  };
  const fenceOptions = { ...optionsFor(surface.tools, overrides) };
  if (capacitySeam === "missing") delete fenceOptions.capacityOf;
  const dispose = registerListAgentsFence(fenceOptions);
  assert.notEqual(dispose, null, "fence must register on a qualifying surface");
  const wrapper = surface.own.get(LIST_AGENTS_TOOL_NAME);
  assert.ok(wrapper, "wrapper is registered on the own layer");
  return {
    surface,
    stock,
    wrapper,
    dispose: dispose as () => void,
    descendantCalls,
    rootCalls,
    capacityCalls,
    warnings,
    agent,
  };
}

describe("registerListAgentsFence gate", () => {
  it("returns null when the scoped surface does not show stock list_agents", () => {
    const surface = createLayeredSurface([otherStockTool("send_message")]);
    assert.equal(registerListAgentsFence(optionsFor(surface.tools)), null);
  });

  it("returns null when the surface cannot be read", () => {
    const tools: ListAgentsFenceToolSurface = {
      getAll() {
        throw new Error("listing is unreadable");
      },
      schemas() {
        throw new Error("listing is unreadable");
      },
      register() {
        throw new Error("must not register");
      },
    };
    assert.equal(registerListAgentsFence(optionsFor(tools)), null);
  });

  it("returns null without the agent and each required root/listing seam", () => {
    const surface = createLayeredSurface([stockListAgents()]);
    assert.equal(
      registerListAgentsFence(optionsFor(surface.tools, { agent: undefined })),
      null,
    );
    const withoutRootOf = { ...optionsFor(surface.tools) };
    delete withoutRootOf.rootOf;
    assert.equal(registerListAgentsFence(withoutRootOf), null);

    const withoutListDescendants = { ...optionsFor(surface.tools) };
    delete withoutListDescendants.listDescendants;
    assert.equal(registerListAgentsFence(withoutListDescendants), null);
  });

  it("reads the scoped listing with the given agent scope", () => {
    const surface = createLayeredSurface([stockListAgents()]);
    const scope = { session: { id: SELF } };
    const dispose = registerListAgentsFence(
      optionsFor(surface.tools, { scope }),
    );
    assert.notEqual(dispose, null);
    assert.deepEqual(surface.listingScopes, [scope]);
  });

  it("registers from the schemas fallback when getAll is absent", () => {
    const surface = createLayeredSurface([stockListAgents()], "schemas");
    const dispose = registerListAgentsFence(optionsFor(surface.tools));
    assert.notEqual(dispose, null);
    assert.equal(surface.own.has(LIST_AGENTS_TOOL_NAME), true);
  });
});

describe("registerListAgentsFence stock contract", () => {
  it("uses the stock description and root row constants", () => {
    const { wrapper } = createFence();
    assert.equal(wrapper.description, STOCK_DESCRIPTION);
    assert.equal(LIST_AGENTS_DESCRIPTION, STOCK_DESCRIPTION);
    assert.equal(LIST_AGENTS_ROOT_NAME, "lead");
    assert.equal(LIST_AGENTS_ROOT_DESCRIPTION, "root agent");
  });

  it("takes no parameters and advertises no scope", () => {
    const { wrapper } = createFence();
    assert.deepEqual(wrapper.parameters, { type: "object", properties: {} });
    const properties = (wrapper.parameters as { properties: Record<string, unknown> })
      .properties;
    assert.deepEqual(properties, {});
    assert.equal(Object.hasOwn(properties, "scope"), false);
  });

  it("publishes the stock output schema with no id or label fields", () => {
    const { wrapper } = createFence();
    assert.deepEqual(wrapper.output.schema, STOCK_OUTPUT_SCHEMA);
    const row = (wrapper.output.schema as {
      properties: { agents: { items: { properties: Record<string, unknown> } } };
    }).properties.agents.items.properties;
    assert.deepEqual(Object.keys(row).sort(), [
      "description",
      "name",
      "status",
    ]);
    assert.equal(Object.hasOwn(row, "id"), false);
    assert.equal(Object.hasOwn(row, "label"), false);
  });

  it("keeps the stock concurrency flag and adds no presentation meta", () => {
    const { wrapper } = createFence();
    assert.equal(wrapper.isConcurrencySafe?.(), true);
    assert.equal(wrapper.output.presentationMeta, undefined);
  });
});

describe("registerListAgentsFence degraded capacity", () => {
  const rootRow = {
    name: LIST_AGENTS_ROOT_NAME,
    status: "inactive",
    description: LIST_AGENTS_ROOT_DESCRIPTION,
  };

  it("keeps the stock wrapper, schema, and rows on the normal capacity path", async () => {
    const { wrapper, agent, capacityCalls, warnings } = createFence({
      capacity: { running: 3, limit: 7 },
    });

    const result = (await wrapper.execute({}, { agent })) as {
      running: number;
      limit: number;
      agents: readonly unknown[];
    };

    assert.deepEqual(Object.keys(result).sort(), ["agents", "limit", "running"]);
    assert.equal(result.running, 3);
    assert.equal(result.limit, 7);
    assert.deepEqual(result.agents, [rootRow]);
    assert.deepEqual(wrapper.output.schema, STOCK_OUTPUT_SCHEMA);
    assert.equal(wrapper.description, STOCK_DESCRIPTION);
    assert.deepEqual(capacityCalls, [agent]);
    assert.deepEqual(warnings, []);
  });

  it("degrades a missing capacity seam to 0/0 and warns once, keeping rows", async () => {
    const { wrapper, agent, capacityCalls, warnings } = createFence({
      capacitySeam: "missing",
      statuses: new Map([
        [SELF, "running"],
        ["child-1", "running"],
      ]),
      descendants: [child("child-1", "child-1", "Child One")],
    });

    const first = (await wrapper.execute({}, { agent })) as {
      running: number;
      limit: number;
      agents: readonly unknown[];
    };
    const second = await wrapper.execute({}, { agent });

    assert.deepEqual(first, {
      ...LIST_AGENTS_UNKNOWN_CAPACITY,
      agents: [
        { name: LIST_AGENTS_ROOT_NAME, status: "running", description: "root agent" },
        { name: "child-1", status: "running", description: "Child One" },
      ],
    });
    assert.deepEqual(second, first);
    assert.equal(capacityCalls.length, 0, "no seam is called when absent");
    assert.equal(warnings.length, 1, "missing seam warns once, not per list");
    assert.match(warnings[0]!.message, /ctx\.subagents\.capacityOf/);
    assert.match(warnings[0]!.message, /unknown capacity \(running=0, limit=0\)/);
    assert.deepEqual(wrapper.output.render({}, first), [
      {
        type: "text",
        text: "Subagent capacity: running=0, limit=0\nlead [running] — root agent\nchild-1 [running] — Child One",
      },
    ]);
  });

  it("degrades an empty capacity answer to 0/0 and warns once", async () => {
    const { wrapper, agent, capacityCalls, warnings } = createFence({
      capacitySeam: "undefined",
    });

    const first = await wrapper.execute({}, { agent });
    await wrapper.execute({}, { agent });

    assert.equal((first as { running: number }).running, 0);
    assert.equal((first as { limit: number }).limit, 0);
    assert.equal(capacityCalls.length, 2);
    assert.equal(warnings.length, 1);
    assert.match(warnings[0]!.message, /returned no value/);
    assert.match(warnings[0]!.message, /ctx\.subagents\.capacityOf/);
  });

  it("degrades a throwing capacity seam to 0/0 and warns once", async () => {
    const { wrapper, agent, warnings } = createFence({
      capacitySeam: "throws",
    });

    const result = (await wrapper.execute({}, { agent })) as {
      running: number;
      limit: number;
      agents: readonly unknown[];
    };

    assert.equal(result.running, 0);
    assert.equal(result.limit, 0);
    assert.deepEqual(result.agents, [rootRow]);
    assert.equal(warnings.length, 1);
    assert.match(warnings[0]!.message, /failed/);
    assert.ok(warnings[0]!.error instanceof Error);
  });
});

describe("registerListAgentsFence top-level dispatcher", () => {
  it("passes the stock tree through, drops one-shot, and projects diagnostics", async () => {
    const controller = new AbortController();
    const { wrapper, agent, descendantCalls, rootCalls, capacityCalls } =
      createFence({
        statuses: new Map([
          [SELF, "running"],
          ["child-1", "running"],
          ["child-2", "inactive"],
          ["grand-1", "running"],
        ]),
        capacity: { running: 2, limit: 4 },
        descendants: [
          child("child-1", "child-1", "Child One"),
          child("child-2", "child-2", "Child Two"),
          {
            id: "child-3",
            path: "child-3",
            label: "One shot",
            mode: "one-shot",
            parentId: SELF,
            depth: 1,
          },
          diagnostic("diag-1", "diag-1", "corrupt"),
          child("grand-1", "child-1/grand-1", "Grandchild", "child-1", 2),
        ],
      });

    const result = await wrapper.execute({}, { agent, signal: controller.signal });
    assert.deepEqual(result, {
      running: 2,
      limit: 4,
      agents: [
        {
          name: "lead",
          status: "running",
          description: "root agent",
        },
        { name: "child-1", status: "running", description: "Child One" },
        { name: "child-2", status: "inactive", description: "Child Two" },
        { name: "diag-1", status: "corrupt" },
        {
          name: "child-1/grand-1",
          status: "running",
          description: "Grandchild",
        },
      ],
    });
    assert.equal(rootCalls[0], agent);
    assert.equal(capacityCalls[0], agent);
    assert.equal(descendantCalls.length, 1);
    assert.equal(descendantCalls[0]?.root, SELF);
    assert.equal(descendantCalls[0]?.signal, controller.signal);
  });

  it("renders the stock capacity line and rows, including an em dash only when described", async () => {
    const { wrapper, agent } = createFence({
      statuses: new Map([[SELF, "inactive"], ["diag-1", "unavailable"]]),
      capacity: { running: 0, limit: 4 },
      descendants: [diagnostic("diag-1", "diag-1", "unavailable")],
    });
    const result = await wrapper.execute({}, { agent });
    assert.deepEqual(wrapper.output.render({}, result), [
      {
        type: "text",
        text: "Subagent capacity: running=0, limit=4\nlead [inactive] — root agent\ndiag-1 [unavailable]",
      },
    ]);
  });

  it("returns the root row and capacity when there are no workers", async () => {
    const { wrapper } = createFence({ capacity: { running: 0, limit: 8 } });
    const result = await wrapper.execute({});
    assert.deepEqual(result, {
      running: 0,
      limit: 8,
      agents: [
        { name: "lead", status: "inactive", description: "root agent" },
      ],
    });
    assert.deepEqual(wrapper.output.render({}, result), [
      {
        type: "text",
        text: "Subagent capacity: running=0, limit=8\nlead [inactive] — root agent",
      },
    ]);
  });
});

describe("registerListAgentsFence legacy parented dispatcher", () => {
  it("keeps only its direct children, not the summoner root, siblings, or grandchildren", async () => {
    const { wrapper, agent, descendantCalls } = createFence({
      rootId: PARENT,
      capacity: { running: 3, limit: 8 },
      statuses: new Map([
        [PARENT, "running"],
        ["own-1", "running"],
        ["sib-1", "running"],
      ]),
      descendants: [
        child("sib-dispatcher", "dispatcher-b", "Sibling dispatcher", PARENT, 1),
        child("sib-1", "dispatcher-b/sib-1", "Sibling worker", OTHER, 2),
        child("own-1", "dispatcher-a/own-1", "Own worker", SELF, 2),
        child("own-grand", "dispatcher-a/own-1/grand", "Grandchild", "own-1", 3),
      ],
    });

    const result = await wrapper.execute({}, { agent });
    assert.deepEqual(result, {
      running: 3,
      limit: 8,
      agents: [
        {
          name: "dispatcher-a/own-1",
          status: "running",
          description: "Own worker",
        },
      ],
    });
    assert.equal(descendantCalls[0]?.root, PARENT);
    assert.equal(JSON.stringify(result).includes("dispatcher-b"), false);
    assert.equal(JSON.stringify(result).includes("own-grand"), false);
    assert.equal(JSON.stringify(result).includes('"lead"'), false);
  });

  it("ignores a stale scope argument and cannot widen the clamp", async () => {
    const { wrapper, agent } = createFence({
      rootId: PARENT,
      descendants: [
        child("sib-1", "dispatcher-b/sib-1", "Sibling worker", OTHER, 2),
        child("own-1", "dispatcher-a/own-1", "Own worker", SELF, 2),
      ],
    });
    const base = await wrapper.execute({}, { agent });
    const stale = await wrapper.execute(
      { scope: "descendants" },
      { agent },
    );
    assert.deepEqual(stale, base);
    assert.deepEqual(
      (stale as { agents: Array<{ name: string }> }).agents.map((row) => row.name),
      ["dispatcher-a/own-1"],
    );
  });
});

describe("registerListAgentsFence disposal", () => {
  it("removes the wrapper and makes the stock definition visible again", () => {
    const { surface, stock, wrapper, dispose } = createFence();
    assert.equal(surface.visible(LIST_AGENTS_TOOL_NAME), wrapper);
    dispose();
    assert.equal(surface.own.has(LIST_AGENTS_TOOL_NAME), false);
    assert.equal(surface.visible(LIST_AGENTS_TOOL_NAME), stock);
  });

  it("is idempotent", () => {
    const { surface, stock, dispose } = createFence();
    dispose();
    dispose();
    assert.equal(surface.visible(LIST_AGENTS_TOOL_NAME), stock);
  });
});
