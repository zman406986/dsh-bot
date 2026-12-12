/**
 * The activation-time Agent teamwork guard (0.2.1 warning, 0.3.0 cooperative).
 *
 * Agent teamwork is a root-Session selection inherited by the whole tree
 * (`@deepseek-ai/dsh-agent-team` `TeamService.isEnabled`, 0.2.3-alpha.3).
 * 0.2.1's worker barrier denied the four `team_task_*` tools, so a dispatcher
 * root with Team mode on created a shared board its own workers could not list
 * or claim; activation warned about that conflict. 0.3.0 lets the same four
 * tools through `src/worker/preset.ts`'s live guard whenever the stock
 * `agentTeams` task service is mounted. The notice now fires only when the
 * board is genuinely unavailable to this host (service missing or lacking the
 * task API), never merely because dsh-bot is in the tree.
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

/** The collapsed chat row for the unsupported-board notice. */
export const AGENT_TEAMWORK_BOARD_UNAVAILABLE_SUMMARY =
  "Agent teamwork is on, but its shared task board is unavailable; workers " +
  "cannot use it.";

/** Why the stock task service cannot serve the worker board. */
export type AgentTeamworkBoardFailure = "service-missing" | "service-incomplete";

/**
 * The full notice for the one remaining unsupported case: Team mode is on, but
 * this host cannot serve the shared board to ANY caller. Model-visible and
 * visible in the dispatcher chat; activation is still allowed.
 */
export function agentTeamworkBoardUnavailableNotice(
  failure: AgentTeamworkBoardFailure,
): string {
  const reason =
    failure === "service-missing"
      ? "the stock `agentTeams` task service is not mounted in this profile"
      : "the mounted `agentTeams` service does not expose the createTask/getTask/listTasks/updateTask board API";
  return (
    "Agent teamwork is enabled for this dispatcher, but its shared task board " +
    `cannot be used from dsh-bot workers: ${reason}. dsh-bot 0.3.0 lets workers ` +
    "create, list, get and update team tasks whenever that service is " +
    "available; this warning appears only when it is not. Turn Agent teamwork " +
    "off for this chat, or mount the stock Agent teamwork plugin and restart " +
    "the dispatcher."
  );
}

/** The documented public read of the service, structurally. */
interface AgentTeamworkServiceLike {
  isEnabled(caller: unknown): boolean;
}

/** The menu's structural view: the same service, plus the stock toggle. */
export interface AgentTeamworkMenuServiceLike extends AgentTeamworkServiceLike {
  setEnabled?(caller: AgentLike, enabled: boolean): Promise<void>;
}

/**
 * The mounted stock `agentTeams` service, or undefined when the profile does
 * not carry it. Unlike {@link readDispatcherTeamworkState}, absence is NOT
 * reported as `off`: the menu must say "not available" rather than pretend the
 * selection is disabled.
 */
export function readAgentTeamworkMenuService(
  ctx: SessionProjectionReadHostLike,
): AgentTeamworkMenuServiceLike | undefined {
  return readService(ctx) as AgentTeamworkMenuServiceLike | undefined;
}

/**
 * True when this Agent is the root of its own subagent tree. The stock
 * `setEnabled` verb authorizes the root only; every other menu position must
 * stay status-only.
 */
export function isAgentTeamworkRoot(
  ctx: TeamworkGuardHostLike,
  agent: AgentLike,
): boolean {
  const rootOf = ctx.subagents?.rootOf;
  if (typeof rootOf === "function") {
    try {
      return rootOf.call(ctx.subagents, agent) === agent;
    } catch {
      // An unpublished agent falls through to the durable header shape.
    }
  }
  try {
    const header = agent.session?.header;
    return header?.parentSession === undefined && header?.origin !== "subagent";
  } catch {
    return false;
  }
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

/**
 * Proof that the stock shared-task board can serve this dispatcher's tree.
 * `off`/`unknown` pass the team-state answers through; the two failure kinds
 * are the only cases in which the activation notice is still warranted.
 */
export type AgentTeamworkBoardSupport =
  | "available"
  | "off"
  | "unknown"
  | AgentTeamworkBoardFailure;

const TEAM_BOARD_METHODS = [
  "createTask",
  "getTask",
  "listTasks",
  "updateTask",
] as const;

/** The raw `agentTeams` service record, without assuming its read API exists. */
function readAgentTeamsRecord(
  ctx: SessionProjectionReadHostLike,
): Record<string, unknown> | undefined {
  if (typeof ctx.get !== "function") return undefined;
  try {
    return recordOf(ctx.get("agentTeams"));
  } catch {
    return undefined;
  }
}

/**
 * Check the mounted Agent teamwork task service, not just the mode flag.
 *
 * The four tool methods are the stock board API the `team_task_*` tools call
 * (`dsh-agent-team/lib/index.js` `TeamService`). A host that reports Team
 * mode on through the projection but has no such service can offer neither the
 * Lead nor a worker a working board; only that genuinely unsupported state
 * keeps the 0.2.1 notice.
 */
export function readAgentTeamworkBoardSupport(
  ctx: TeamworkGuardHostLike,
  agent: AgentLike,
): AgentTeamworkBoardSupport {
  const state = readDispatcherTeamworkState(ctx, agent);
  if (state !== "on") return state;
  const service = readAgentTeamsRecord(ctx);
  if (service === undefined) return "service-missing";
  const complete = TEAM_BOARD_METHODS.every(
    (method) => typeof service[method] === "function",
  );
  return complete ? "available" : "service-incomplete";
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
