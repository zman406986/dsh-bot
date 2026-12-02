/**
 * The 0.2.1 P0 Agent teamwork coexistence guard (adapter read side).
 *
 * Activation-time wiring is typechecked in `parent-agent.ts`; these pins cover
 * the decision function: service first, then the root Session projection, and
 * `unknown` for anything that cannot be proved (never a silent `off`).
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { AgentLike } from "../src/adapter/cordis-dsh-host.js";
import {
  AGENT_TEAMWORK_CONFLICT_NOTICE,
  AGENT_TEAMWORK_CONFLICT_SUMMARY,
  readDispatcherTeamworkState,
  type TeamworkGuardHostLike,
} from "../src/adapter/teamwork-guard.js";

function agent(id: string, parentSession?: string): AgentLike {
  return {
    session: {
      id,
      header:
        parentSession === undefined
          ? { delegationDepth: 0 }
          : { parentSession, delegationDepth: 1 },
    },
    followup() {},
  } as AgentLike;
}

/** A host stub whose `get` answers the named services and nothing else. */
function hostOf(
  services: Record<string, unknown>,
  extra: { agents?: TeamworkGuardHostLike["agents"]; subagents?: TeamworkGuardHostLike["subagents"] } = {},
): TeamworkGuardHostLike {
  return {
    get: (name: string) => services[name],
    ...(extra.agents === undefined ? {} : { agents: extra.agents }),
    ...(extra.subagents === undefined ? {} : { subagents: extra.subagents }),
  } as TeamworkGuardHostLike;
}

const teamService = (isEnabled: (caller: unknown) => boolean) => ({ isEnabled });

describe("teamwork guard — the root Session Team selection", () => {
  it("reads the public service with the exact dispatcher agent", () => {
    const dispatcher = agent("disp-1");
    let probed: unknown;
    const ctx = hostOf({
      agentTeams: teamService((caller) => {
        probed = caller;
        return true;
      }),
    });
    assert.equal(readDispatcherTeamworkState(ctx, dispatcher), "on");
    assert.equal(probed, dispatcher);
  });

  it("reads a registered service that says off as off", () => {
    const ctx = hostOf({ agentTeams: teamService(() => false) });
    assert.equal(readDispatcherTeamworkState(ctx, agent("disp-2")), "off");
  });

  it("falls back to the root projection before an agent is published", () => {
    // The summoned path activates in `setup`, before `agents.enter`; the
    // service throws for that agent. The root is the dispatcher itself.
    const dispatcher = agent("disp-spawned");
    const seen: Array<unknown> = [];
    const ctx = hostOf({
      agentTeams: teamService(() => {
        throw new Error("agent has no active runtime owner");
      }),
      sessionProjections: {
        stateOf(session: { id?: unknown } | null, key: string) {
          assert.equal(key, "agentTeam");
          seen.push(session?.id);
          return { enabled: true };
        },
      },
    });
    assert.equal(readDispatcherTeamworkState(ctx, dispatcher), "on");
    assert.deepEqual(seen, ["disp-spawned"]);
  });

  it("resolves a child through rootOf instead of reading the child cell", () => {
    const root = agent("root-team-on");
    const child = agent("child-team-off", "root-team-on");
    const ctx = hostOf(
      {
        sessionProjections: {
          stateOf(session: { id?: unknown } | null) {
            return { enabled: session?.id === "root-team-on" };
          },
        },
      },
      { subagents: { rootOf: (caller: AgentLike) => {
        assert.equal(caller, child);
        return root;
      } } },
    );
    assert.equal(readDispatcherTeamworkState(ctx, child), "on");
  });

  it("walks the durable parent chain when rootOf is absent", () => {
    const root = agent("root-team-on");
    const child = agent("child-team-off", "root-team-on");
    const agents = {
      get(id: unknown) {
        return id === "root-team-on" ? root : undefined;
      },
    };
    const ctx = hostOf(
      {
        sessionProjections: {
          stateOf(session: { id?: unknown } | null) {
            return { enabled: session?.id === "root-team-on" };
          },
        },
      },
      { agents },
    );
    assert.equal(readDispatcherTeamworkState(ctx, child), "on");
  });

  it("reports an unresolvable child root as unknown, never off", () => {
    const ctx = hostOf(
      {
        sessionProjections: {
          stateOf() {
            return { enabled: false };
          },
        },
      },
      { agents: { get: () => undefined } },
    );
    assert.equal(
      readDispatcherTeamworkState(ctx, agent("child-orphan", "missing-root")),
      "unknown",
    );
  });

  it("reads the 0.2.3 wire view from a projection snapshot", () => {
    const ctx = hostOf({
      sessionProjections: {
        snapshot(_session: unknown, keys: readonly string[]) {
          assert.deepEqual(keys, ["agentTeam"]);
          return { values: { agentTeam: { enabled: true } } };
        },
      },
    });
    assert.equal(readDispatcherTeamworkState(ctx, agent("disp-snapshot")), "on");
  });

  it("treats an unreadable registered service as unknown", () => {
    const ctx = hostOf({
      agentTeams: teamService(() => {
        throw new Error("unreadable");
      }),
    });
    assert.equal(readDispatcherTeamworkState(ctx, agent("disp-unreadable")), "unknown");
  });

  it("treats an absent service and absent projection unit as off", () => {
    assert.equal(readDispatcherTeamworkState(hostOf({}), agent("disp-off")), "off");
  });
});

describe("teamwork guard — the conflict notice is accurate for 0.2.1", () => {
  it("names the conflict and does not claim the team-task board works", () => {
    const copy = `${AGENT_TEAMWORK_CONFLICT_NOTICE} ${AGENT_TEAMWORK_CONFLICT_SUMMARY}`;
    assert.ok(copy.includes("Agent teamwork"));
    assert.ok(copy.includes("cannot both be enabled"));
    assert.ok(copy.includes("turn one off"));
    assert.ok(copy.includes("does not make the team-task board usable"));
    assert.match(
      AGENT_TEAMWORK_CONFLICT_NOTICE,
      /dsh-bot 0\.2\.1 adds this warning/,
      "the notice names the version that ships the warning",
    );
    assert.match(
      AGENT_TEAMWORK_CONFLICT_NOTICE,
      /Full Agent teamwork integration is reserved for dsh-bot 0\.3\.0/,
      "the notice reserves full integration for 0.3.0",
    );
  });
});
