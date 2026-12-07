



























import type { AgentLike } from "./cordis-dsh-host.js";
import {
  resolveSessionProjections,
  type SessionProjectionReadHostLike,
} from "./session-kind-projection.js";


export type AgentTeamworkState = "off" | "on" | "unknown";


export interface TeamworkGuardHostLike extends SessionProjectionReadHostLike {
  readonly agents?: { get?(id: unknown): AgentLike | undefined };
  readonly subagents?: { rootOf?(caller: AgentLike): AgentLike };
}


export const AGENT_TEAMWORK_CONFLICT_SUMMARY =
  "Agent teamwork and dsh-bot cannot both be enabled in this dispatcher; " +
  "turn one off.";


export const AGENT_TEAMWORK_CONFLICT_NOTICE =
  "Agent teamwork is enabled for this dispatcher, and dsh-bot is active in " +
  "the same tree. Agent teamwork and dsh-bot cannot both be enabled in this " +
  "dispatcher today: dsh-bot workers are denied the Agent teamwork tools, so " +
  "task-board items cannot be listed or claimed by them. Turn one off: " +
  "disable Agent teamwork for this chat, or run Agent teamwork in a plain " +
  "chat. dsh-bot 0.2.1 adds this warning; it does not make the team-task board usable by its workers. Full Agent teamwork integration is reserved for dsh-bot 0.3.0.";


interface AgentTeamworkServiceLike {
  isEnabled(caller: unknown): boolean;
}

function recordOf(value: unknown): Record<string, unknown> | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  return value as Record<string, unknown>;
}

function readService(ctx: SessionProjectionReadHostLike):
  | AgentTeamworkServiceLike
  | undefined {
  if (typeof ctx.get !== "function") return undefined;
  try {
    const candidate = ctx.get("agentTeams");
    const record = recordOf(candidate);
    if (record !== undefined && typeof record.isEnabled === "function") {
      return candidate as AgentTeamworkServiceLike;
    }
  } catch {
    
  }
  return undefined;
}


function enabledOf(view: unknown): boolean | undefined {
  const record = recordOf(view);
  if (record === undefined) return undefined;
  if (record.enabled === true) return true;
  if (record.enabled === false) return false;
  return undefined;
}











export function readDispatcherTeamworkState(
  ctx: TeamworkGuardHostLike,
  agent: AgentLike,
): AgentTeamworkState {
  const service = readService(ctx);
  if (service !== undefined) {
    try {
      return service.isEnabled(agent) === true ? "on" : "off";
    } catch {
      
    }
  }
  const projections = resolveSessionProjections(ctx);
  if (projections === undefined) return service === undefined ? "off" : "unknown";
  const session = resolveRootSession(ctx, agent);
  if (session === undefined) return "unknown";
  if (typeof projections.snapshot === "function") {
    try {
      const snapshot = recordOf(projections.snapshot(session, ["agentTeam"]));
      const values = recordOf(snapshot?.values);
      if (values !== undefined) {
        const view = values.agentTeam;
        const enabled = enabledOf(view);
        if (enabled !== undefined) return enabled ? "on" : "off";
        if (view !== undefined) return "unknown";
      }
    } catch {
      
    }
  }
  if (typeof projections.stateOf === "function") {
    try {
      const state = recordOf(projections.stateOf(session, "agentTeam"));
      if (state !== undefined) {
        if (state.enabled === true) return "on";
        if (state.enabled === false || state.enabled === undefined) return "off";
        return "unknown";
      }
    } catch {
      
    }
  }
  return service === undefined ? "off" : "unknown";
}


function parentSessionOf(session: AgentLike["session"]): string | undefined {
  const parent = session?.header?.parentSession;
  return typeof parent === "string" && parent.length > 0 ? parent : undefined;
}











function resolveRootSession(
  ctx: TeamworkGuardHostLike,
  agent: AgentLike,
): AgentLike["session"] | undefined {
  const subagents = ctx.subagents;
  const rootOf = subagents?.rootOf;
  if (typeof rootOf === "function") {
    try {
      const root = rootOf.call(subagents, agent) as AgentLike | undefined;
      if (root !== undefined && root !== null && root.session != null) {
        return root.session;
      }
    } catch {
      
    }
  }
  const firstParent = parentSessionOf(agent.session);
  if (firstParent === undefined) return agent.session;
  const agents = ctx.agents;
  const getAgent = agents?.get;
  if (typeof getAgent !== "function") return undefined;
  try {
    const seen = new Set<string>();
    let current = agent;
    for (;;) {
      const parent = parentSessionOf(current.session);
      if (parent === undefined) return current.session;
      if (seen.has(parent)) return undefined;
      seen.add(parent);
      const next = getAgent.call(agents, parent);
      if (next === undefined || next === null || next === current) return undefined;
      current = next;
    }
  } catch {
    return undefined;
  }
}
