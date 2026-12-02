/**
 * 0.2.1 P0: the activation-time Agent teamwork coexistence guard.
 *
 * Agent teamwork is a root-Session selection inherited by the whole tree
 * (`@deepseek-ai/dsh-agent-team` `TeamService.isEnabled`, 0.2.3-alpha.3).
 * dsh-bot's worker barrier denies the four `team_task_*` tools, so a
 * dispatcher root with Team mode on creates a shared board its own workers
 * cannot list or claim. That used to fail silently.
 *
 * The public read is `ctx.agentTeams.isEnabled(agent)`. It resolves the
 * caller's root with `ctx.subagents.rootOf` and returns
 * `projection.stateOf(root.session).enabled === true`. A summoned dispatcher
 * is activated from the create `setup` callback, BEFORE the agent is published
 * (`dsh-agent-loop/lib/index.js:1585-1590`: `setup` runs before
 * `agents.enter`/`announce`), and `rootOf` refuses an unpublished agent. The
 * same selection is stored in the `agentTeam` projection registered by the
 * service (`lib/index.js:347-356`, key `agentTeam`, wire view `enabled`), so
 * the guard falls back to that projection on the caller's ROOT Session.
 *
 * Reading `agent.session` blindly is NOT root coverage. The projection ignores
 * the root's inherited `team/mode` event in a child: `applyProjectionEvent`
 * skips every event at `seq < state.inheritedEventCount` (`lib/index.js:249`),
 * so a child's own cell starts empty and reports `enabled: false` while the
 * root is on. The fallback therefore resolves the root first: `rootOf` when it
 * answers (published agent), else the durable `parentSession` chain through the
 * live agents map. A top-level dispatcher (every summoned dispatcher,
 * ADR-0032) is its own root. An unresolvable root is `unknown`, never `off`.
 */
import type { AgentLike } from "./cordis-dsh-host.js";
import {
  resolveSessionProjections,
  type SessionProjectionReadHostLike,
} from "./session-kind-projection.js";

/** What the guard could prove about this dispatcher root's Team selection. */
export type AgentTeamworkState = "off" | "on" | "unknown";

/** The structural services root resolution needs, all optional for stubs. */
export interface TeamworkGuardHostLike extends SessionProjectionReadHostLike {
  readonly agents?: { get?(id: unknown): AgentLike | undefined };
  readonly subagents?: { rootOf?(caller: AgentLike): AgentLike };
}

/** The collapsed chat row for the conflict notice. */
export const AGENT_TEAMWORK_CONFLICT_SUMMARY =
  "Agent teamwork and dsh-bot cannot both be enabled in this dispatcher; " +
  "turn one off.";

/** The full conflict notice: model-visible, visible in the dispatcher chat. */
export const AGENT_TEAMWORK_CONFLICT_NOTICE =
  "Agent teamwork is enabled for this dispatcher, and dsh-bot is active in " +
  "the same tree. Agent teamwork and dsh-bot cannot both be enabled in this " +
  "dispatcher today: dsh-bot workers are denied the Agent teamwork tools, so " +
  "task-board items cannot be listed or claimed by them. Turn one off: " +
  "disable Agent teamwork for this chat, or run Agent teamwork in a plain " +
  "chat. dsh-bot 0.2.1 adds this warning; it does not make the team-task board usable by its workers. Full Agent teamwork integration is reserved for dsh-bot 0.3.0.";

/** The documented public read of the service, structurally. */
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
    // Service absent, or not active yet; the projection fallback still answers.
  }
  return undefined;
}

/** `true`/`false` when the wire view carries a boolean, else undefined. */
function enabledOf(view: unknown): boolean | undefined {
  const record = recordOf(view);
  if (record === undefined) return undefined;
  if (record.enabled === true) return true;
  if (record.enabled === false) return false;
  return undefined;
}

/**
 * Read the dispatcher root's Agent teamwork selection.
 *
 * Order: the public service API when the agent is already published; then the
 * `agentTeam` projection on the resolved ROOT Session (complete, synchronous,
 * and valid before publication). A missing projection unit means the feature
 * is not mounted -> off. A registered service whose state could not be read at
 * all, or a child whose root cannot be resolved, is `unknown`, never a silent
 * `off`: the caller can warn instead of pretending the guard ran.
 */
export function readDispatcherTeamworkState(
  ctx: TeamworkGuardHostLike,
  agent: AgentLike,
): AgentTeamworkState {
  const service = readService(ctx);
  if (service !== undefined) {
    try {
      return service.isEnabled(agent) === true ? "on" : "off";
    } catch {
      // The spawned path activates before `agents.enter`; fall back below.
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
      // A throwing snapshot falls through to `stateOf` (0.2.2-shaped hosts).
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
      // Fall through to the honest unknown below.
    }
  }
  return service === undefined ? "off" : "unknown";
}

/** The `parentSession` edge of one session header, if it is a real session id. */
function parentSessionOf(session: AgentLike["session"]): string | undefined {
  const parent = session?.header?.parentSession;
  return typeof parent === "string" && parent.length > 0 ? parent : undefined;
}

/**
 * Resolve the live Session that owns the caller's subagent tree.
 *
 * `ctx.subagents.rootOf` is authoritative when it answers, but it throws for an
 * unpublished agent, which is exactly when the projection fallback is needed.
 * The durable lineage then decides: walk `header.parentSession` through the
 * live agents map until the top-level session. A top-level dispatcher is its
 * own root. Anything unresolved is undefined so the caller reports `unknown`
 * rather than reading a child's blind spot.
 */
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
      // Unpublished: no active runtime owner. Fall through to lineage.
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
