/**
 * Dispatcher policy prompt copy (new copy only).
 * Section headings are stable test markers (presence + order only).
 * Full prose lives here so both language faces stay in one module: every
 * asset in this module ships EN + ZH (ticket 153) — the policy section, the
 * standing rules, the wake/access/peer blocks, the peer roster, and the
 * three tool descriptions. The worker contract keeps its two faces beside
 * this module in `src/worker/prompt.ts`.
 *
 * The ZH face is authored copy re-derived from the PRD rules, never a
 * translation of the reference tree's text (ADR-0018 exception B9).
 */

/**
 * Names registered for the dispatcher before the stock-subagent refactor.
 *
 * `spawn_worker`, `check_workers`, `steer_worker` and `stop_worker` are
 * RETIRED from the surface: workers now start with the stock `subagent` tool
 * and are handled with `list_agents` / `send_message` / the host's stop verb.
 * That stop verb is NOT fixed: `interrupt_agent` exists only on a host that
 * leaves `interrupt: true` (the shipped dsh-base profile sets `false`), so
 * the plugin registers {@link PLUGIN_STOP_TOOL} when the probe says the stock
 * one is absent and names whichever verb is really on the surface (owner
 * ruling 2026-12-07; ADR-0041).
 * The names stay exported because the public barrel (`src/index.ts`) and the
 * client's toolview registry still key historical rows by them — nothing
 * registers these tools.
 */
export const SPAWN_WORKER_TOOL = "spawn_worker";
export const CHECK_WORKERS_TOOL = "check_workers";
export const STEER_WORKER_TOOL = "steer_worker";
export const STOP_WORKER_TOOL = "stop_worker";

/**
 * The stock stop verb, registered by `@deepseek-ai/dsh-tool-subagent-control`
 * when the host leaves its `interrupt` option at the DSH default (`true`).
 *
 * The shipped dsh-base profile mounts that plugin with `interrupt: false`
 * (`dsh-base/cordis.patch.yml`), so this name is NOT guaranteed to exist at
 * runtime. Never assume it: probe the live surface (`hostOffersTool` in
 * `src/core/tools.ts`) and fall back to {@link PLUGIN_STOP_TOOL}.
 */
export const HOST_STOP_TOOL = "interrupt_agent";

/**
 * The plugin's own stop verb: registered for a dispatcher ONLY on a host that
 * does not register {@link HOST_STOP_TOOL}.
 *
 * Same harness interrupt service API (`ctx.subagents.interrupt`) underneath,
 * worker scope only, and it also closes the plugin's own ledger entry (the
 * host verb cannot, so a stock-stopped worker still settles and still
 * reports). Deliberately NOT `stop_worker`: that name is retired and asserted
 * absent (`STOP_WORKER_TOOL` above, `dev/e2e-mock.mjs` retired-tool check).
 */
export const PLUGIN_STOP_TOOL = "interrupt_worker";

/** Which stop verb this host offers, and therefore which one the copy names. */
export type StopVerb = typeof HOST_STOP_TOOL | typeof PLUGIN_STOP_TOOL;

/**
 * Swap the stop-verb name in a finished block.
 *
 * Only the absent branch moves bytes: the default (stock) name returns the
 * text untouched, so every pre-2026-12-07 SHA pin still describes exactly the
 * bytes an `interrupt: true` host injects.
 */
export function withStopVerb(text: string, stopVerb: StopVerb): string {
  if (stopVerb === HOST_STOP_TOOL) return text;
  return text.split(HOST_STOP_TOOL).join(stopVerb);
}
export const DELIVER_RESULT_TOOL = "deliver_result";
/**
 * Ticket 70 §2: point-to-point peer send (name ours).
 *
 * RETIRED from the dispatcher surface by ticket 116 (ADR-0025): the tool is
 * no longer registered, its `TOOL_DESCRIPTIONS` entry is gone, and
 * `message_agent` is its strict superset. The NAME stays exported because
 * the client's toolview registry still keys historical `send_peer` rows by
 * it (`src/client/toolviews.ts`) — nothing registers the tool.
 */
export const SEND_PEER_TOOL = "send_peer";
/**
 * Ticket 116 / ADR-0025: the one agent-messaging verb. Routing lives inside
 * the tool — a worker id rides the existing steer path, a dispatcher session
 * id rides the existing peer inbox/wake lane. `send_peer` is retired; the
 * inbox/envelope/dedupe/cap machinery it rode stays.
 */
export const MESSAGE_AGENT_TOOL = "message_agent";
/**
 * RETIRED (ticket 117's bounded wait). Completion is push-only now: the
 * worker's stock completion notice starts the dispatcher's next turn and
 * carries its closing message, so nothing waits in-turn. The name stays
 * exported for historical toolview rows only — nothing registers it.
 */
export const AWAIT_AGENT_TOOL = "await_agent";
/**
 * MITOSIS: summon another DISPATCHER. The child is a peer — a team-leader
 * dispatcher with its own workers, ledger, inbox and user — not a worker:
 * no stream key, no ledger entry, no worker composition.
 * Ticket 176: it gets the team-leader policy and NOT `spawn_dispatcher`, so it
 * cannot summon further dispatchers.
 * ADR-0032: it is a TOP-LEVEL session (the host's `spawnDispatcher` seam
 * calls `ctx.agents.create` with no parent), so the subagent runtime's
 * `maxDepth` ceiling and its live-child pool do not bound it, and we set no
 * cap of ours — a tree of summoned dispatchers is uncapped (observed, not a
 * promise).
 */
export const SPAWN_DISPATCHER_TOOL = "spawn_dispatcher";

/**
 * The ONE model-choice action surface (agent side). Four actions — status,
 * list, unlock, lock — implemented once in `src/core/model-choice-action.ts`
 * and shared with the human "Choose models" menu's unlock write. Registered for BOTH
 * dispatcher classes (the user-started chief of staff and a summoned team
 * leader); unlike `spawn_dispatcher`, it is not a summon verb.
 */
export const MODEL_CHOICE_TOOL = "model_choice";

/**
 * Who started a dispatcher session (ticket 141).
 *
 * The two members select two policy CLASSES (owner-directed, 2026-11-02;
 * supersedes the 2026-10-28 ruling that every dispatcher got one text):
 * `user` is the chief of staff in the human's own chat, `spawned` is the team
 * leader another dispatcher summoned for one massive job. Both answer their
 * own user directly — ADR-0032 Q1 stands. The split governs the shape of the
 * work, not who may speak.
 */
export type DispatcherOrigin = "user" | "spawned";

/**
 * The handoff-prompt line that carries the summoning dispatcher's session id.
 *
 * A summoned team leader answers its own user, but it must report progress and
 * blockers UPWARD to the dispatcher that summoned it. A top-level child does
 * not inherit a parent session pointer, so the id has to travel in the handoff
 * prompt — the child's first user turn. The summon path
 * (`CordisDshHost.spawnDispatcher`, another owner's file) must prepend
 * {@link formatSummoningDispatcherHandoffLine} to the prompt it delivers; the
 * team-leader policy and wake steps below name this exact line as the address
 * source, so the copy and the handoff cannot drift apart silently.
 */
export const SUMMONING_DISPATCHER_ID_HANDOFF_LABEL =
  "Summoning dispatcher session id";

/** The exact handoff-prompt line the summon path must prepend. */
export function formatSummoningDispatcherHandoffLine(
  dispatcherId: string,
): string {
  return `${SUMMONING_DISPATCHER_ID_HANDOFF_LABEL}: ${dispatcherId}`;
}

/**
 * Dispatcher tool names, in registration order — the four verbs stock DSH
 * does not cover: user delivery, peer-dispatcher messaging, the profile-wide
 * model-choice switch, and summoning another dispatcher. Workers, status,
 * steering and stopping are the stock `subagent` / `list_agents` /
 * `send_message` / stop tools.
 *
 * The stop verb is conditional and deliberately NOT in this tuple: on a host
 * without `interrupt_agent` the surface also carries {@link PLUGIN_STOP_TOOL}
 * (see `dispatcherToolNamesFor`), but these four names are the ones every
 * dispatcher always has.
 */
export const DISPATCHER_TOOL_NAMES = [
  DELIVER_RESULT_TOOL,
  MESSAGE_AGENT_TOOL,
  MODEL_CHOICE_TOOL,
  SPAWN_DISPATCHER_TOOL,
] as const;

/**
 * The names ONE dispatcher surface actually carries, for a host with or
 * without the stock stop verb (ADR-0041).
 *
 * `interrupt_worker` is registered ONLY when `interrupt_agent` is absent, so a
 * stock host keeps exactly today's four custom names. Order is registration
 * order; the fallback is appended.
 */
export function dispatcherToolNamesFor(stopVerb: StopVerb): readonly string[] {
  return stopVerb === HOST_STOP_TOOL
    ? [...DISPATCHER_TOOL_NAMES]
    : [...DISPATCHER_TOOL_NAMES, PLUGIN_STOP_TOOL];
}

/** Model-facing tool descriptions (new copy). */
export const TOOL_DESCRIPTIONS = {
  [DELIVER_RESULT_TOOL]:
    "Send a result to the user. Use it on wake turns only when the work is new and relevant; otherwise stay silent. Start with the specific outcome, in plain terms. Optionally mark the matching todo completed.",
  [MESSAGE_AGENT_TOOL]:
    "Send text to another dispatcher, by id — a peer session, never one of your workers. It drops the text in that peer's inbox for its next turn; priority may interrupt only that peer's background work, never its user's turn. Fire-and-forget: you get an ack, and any reply arrives later on a fresh turn — never wait or hold a turn open. For your own workers use send_message; to stop one use interrupt_agent. A refused send is reported and dropped.",
  [SPAWN_DISPATCHER_TOOL]:
    "Summon another dispatcher: a team-leader dispatcher with its own workers, ledger, inbox and user — not a worker. Give it the problem and the wanted outcome; it cannot see this conversation. It answers its own user directly and reports back to you. It cannot summon further dispatchers. Returns its session id at once. Message it with message_agent; do not wait or poll — its next message starts a new turn. Being top-level, it is not bound by the subagent depth limit or the live-child pool. Optional model chooses the team leader's model; optional worker_model sets the default for its workers.",
  [MODEL_CHOICE_TOOL]:
    "Read or change the model-choice lock for delegated work. action=status reports whether all models are unlocked (a mode that follows the profile as it changes) or which routes are unlocked, the durability rule and the exact next step. action=list shows every provider/model route on the active profile, marks the inherited route, and marks whether all is active or which routes are unlocked; when the catalog cannot be read it says so and invents nothing. action=unlock takes an optional routes array of provider/model routes: omit it to unlock all models on the profile (a mode kept in sync as the profile changes), an empty array is an error, and only an unlocked route may later carry explicit provider, model or reasoning_effort; any other route is rejected by the host as not allowed by the current model selection setting. It writes the DSH profile settings entry \"subagent-model-selection-settings\" with the unlocked selection, waits for the write, and only then unlocks; the host reads that entry live at every delegation, so a route unlocked now applies to the next summon in this chat, in a restored chat, and in a dispatcher already running, with no new chat or restart. action=lock closes every route; the switch is durable and locked is the safe default. A failed write changes nothing and returns the exact failure with the next step.",
} as const;

/**
 * ZH face of {@link TOOL_DESCRIPTIONS} (ticket 153). Same keys, same rules,
 * same numbers, same parameter names — only the prose is Chinese. Tool names
 * and argument names stay ASCII: they are the tool contract.
 */
export const TOOL_DESCRIPTIONS_ZH: Record<
  (typeof DISPATCHER_TOOL_NAMES)[number],
  string
> = {
  [DELIVER_RESULT_TOOL]:
    "把结果送给用户。只在唤醒回合里、完成的工作是新的且相关时用它；否则保持沉默。开头先说清具体完成的是什么。可以选择把对应的待办标为完成。",
  [MESSAGE_AGENT_TOOL]:
    "按 id 给另一个调度器发文本——那是同伴会话，绝不是你的工作者。调度器 id 会把文本送进那个同伴的收件箱，等它下一个回合处理；`priority` 只能打断同伴的后台工作，绝不打断它用户的回合。发完即走：你只拿到受理回执，答复之后会作为新回合上的独立消息到达——绝不等待，也不要为它保持回合打开。给你自己的工作者发消息用 `send_message`；要停掉一个用 `interrupt_agent`。被拒绝的发送会报告并丢弃。",
  [SPAWN_DISPATCHER_TOOL]:
    "召唤另一个调度器：一个团队负责人调度器，有自己的工作者、账本、收件箱和用户——不是工作者。把问题和你要的结果交给它；它看不到这个对话。它直接答复自己的用户，并向你回报。它不能再次召唤调度器。立即返回它的会话 id。用 `message_agent` 给它发消息；不要等它，也不要轮询——它的下一条消息会开启新回合。它是顶层会话，不受子代理深度上限和存活子会话池的限制。可选的 `model` 用来指定团队负责人的模型；可选的 `worker_model` 为它的工作者设定默认模型。",
  [MODEL_CHOICE_TOOL]:
    "读取或更改用于委派工作的模型选择锁。action=status 报告当前是全部模型已解锁（这是一种模式，会随配置变化而跟进）还是哪些路由已解锁，以及持久性规则和确切的下一步。action=list 显示当前配置上的每一条 provider/model 路由，标出继承路由，并标明当前是全部生效还是哪些路由已解锁；无法读取目录时如实说明，绝不编造模型。action=unlock 接受一个可选的、由 provider/model 路由组成的 routes 数组：省略即解锁当前配置上的所有模型（这是一种会随配置变化而同步的模式），空数组会报错，之后只有已解锁的路由才能显式带上 provider、model 或 reasoning_effort；其他路由会被宿主拒绝，并说明该路由不被当前模型选择设置允许。它会把解锁的选择写入 DSH 配置文件设置项 \"subagent-model-selection-settings\"，等待写入成功后才解锁；宿主在每次委派时实时读取该设置项，所以现在解锁的路由在下一次召唤时就会生效——本对话、恢复后的对话以及正在运行的调度器都一样，不需要新对话或重启。action=lock 关闭全部路由；开关是持久状态，默认锁定是安全状态。写入失败时不会改变任何状态，并返回确切的失败原因与下一步。",
};

/**
 * Description of {@link PLUGIN_STOP_TOOL} (EN). Not part of
 * {@link TOOL_DESCRIPTIONS}: that record is keyed by the four UNCONDITIONAL
 * names, and a conditional key would make the type lie on stock hosts.
 */
export const PLUGIN_STOP_TOOL_DESCRIPTION =
  "Stop one of your own workers, by session id or by its stock name (the name list_agents shows, such as agent-2) or by its title when only one live worker has it. Use it when the worker is on the wrong track and you do not want its result. The stop lands at once and the worker is done: it will not report back, its unfinished work is dropped, and its todo is marked cancelled. Only a worker you started can be stopped this way — not another dispatcher, not yourself.";

/** ZH face of {@link PLUGIN_STOP_TOOL_DESCRIPTION}. */
export const PLUGIN_STOP_TOOL_DESCRIPTION_ZH =
  "停掉你自己的一个工作者：按会话 id，或按它在 list_agents 里显示的名字（例如 agent-2），或按它的标题（只有一个存活工作者用这个标题时）。当工作者跑偏、你又不要它的结果时用它。停止立即生效，这个工作者就此结束：它不会再向你报告，未完成的成果作废，对应待办标为已取消。这样只能停你自己启动的工作者——不能停另一个调度器，也不能停你自己。";

/** Select the stop-tool description face. Fail-closed to EN. */
export function pluginStopToolDescription(language: PolicyLanguage): string {
  return language === "zh"
    ? PLUGIN_STOP_TOOL_DESCRIPTION_ZH
    : PLUGIN_STOP_TOOL_DESCRIPTION;
}

/**
 * Select the tool description face (ticket 153). Fail-closed to EN, exactly
 * like {@link resolvePolicyLanguage}.
 */
export function toolDescriptionsFor(
  language: PolicyLanguage,
  stopVerb: StopVerb = HOST_STOP_TOOL,
): Readonly<Record<(typeof DISPATCHER_TOOL_NAMES)[number], string>> {
  const face = language === "zh" ? TOOL_DESCRIPTIONS_ZH : TOOL_DESCRIPTIONS;
  if (stopVerb === HOST_STOP_TOOL) return face;
  return {
    ...face,
    [MESSAGE_AGENT_TOOL]: withStopVerb(face[MESSAGE_AGENT_TOOL], stopVerb),
  };
}

/** Stable section headings used by tests (presence + order). */
export const POLICY_SECTION_HEADINGS = [
  "# Multitask dispatcher",
] as const;

/**
 * ZH counterparts of {@link POLICY_SECTION_HEADINGS}, same order (ticket 153).
 * Separate constants rather than a two-key record: the EN list is pinned by
 * existing tests, and a record would let a missing face read as `undefined`.
 */
export const POLICY_SECTION_HEADINGS_ZH = [
  "# 多任务调度器",
] as const;

export const REMINDER_SECTION_HEADINGS = ["## Ledger", "## Standing rules"] as const;

/** ZH counterparts of {@link REMINDER_SECTION_HEADINGS}, same order (ticket 153). */
export const REMINDER_SECTION_HEADINGS_ZH = ["## 账本", "## 常设规则"] as const;

/**
 * ADR-0038 (multi-select): the per-turn list of the routes the human's model
 * menu currently allows, per summon class. Deliberately in the REMINDER, not
 * in the standing rules: the standing rules are assembled once at activation
 * and their bytes are pinned (ADR-0005), while an allowed set changes the
 * moment the human ticks a box.
 *
 * Rendered only for classes that HAVE a non-empty set; a session the human
 * never configured gets no line at all, so the reminder stays byte-stable.
 */
export const REMINDER_ALLOWED_ROUTES_HEADING = "## Allowed summon routes";

/** ZH counterpart of {@link REMINDER_ALLOWED_ROUTES_HEADING} (ticket 153). */
export const REMINDER_ALLOWED_ROUTES_HEADING_ZH = "## 已允许的召唤路由";

/** One class's allowed routes; `{routes}` is a "provider/model, ..." list. */
export const REMINDER_ALLOWED_ROUTES_TEAM_LEADER =
  "Team-leader routes allowed: {routes}";
export const REMINDER_ALLOWED_ROUTES_WORKER = "Worker routes allowed: {routes}";

export const REMINDER_ALLOWED_ROUTES_TEAM_LEADER_ZH =
  "团队负责人可用路由：{routes}";
export const REMINDER_ALLOWED_ROUTES_WORKER_ZH = "工作者可用路由：{routes}";

/**
 * The rule that makes the list binding: a summon may name only a route from
 * its class's list, and a class with no list inherits.
 */
export const REMINDER_ALLOWED_ROUTES_RULE =
  "A summon may use only a route listed for its class; a class with no line inherits.";

export const REMINDER_ALLOWED_ROUTES_RULE_ZH =
  "召唤只能使用本类列出的路由；未列出的类别按继承处理。";

/**
 * ADR-0038 step 3: the queued notice that a menu write CHANGED the allowed
 * sets, rendered once on the next turn (right after the allowed-route list)
 * and cleared once that turn has the reminder. Same lane as the list above,
 * for the same reason: the standing rules are assembled at activation and
 * their bytes are pinned (ADR-0005), while a change is news about THIS turn.
 *
 * Only the classes that actually changed get a line, and only the direction
 * that changed: "unlocked" is what the agent may now summon that it could
 * not before, "locked" is what it may no longer name.
 */
export const REMINDER_MODEL_ROUTES_CHANGED_HEADING = "## Model routes changed";

/** ZH counterpart of {@link REMINDER_MODEL_ROUTES_CHANGED_HEADING}. */
export const REMINDER_MODEL_ROUTES_CHANGED_HEADING_ZH = "## 可召请路由已变更";

/** One changed direction for one class; `{routes}` is a "provider/model, ..." list. */
export const REMINDER_MODEL_ROUTES_UNLOCKED_TEAM_LEADER =
  "Unlocked for team leaders: {routes}.";
export const REMINDER_MODEL_ROUTES_LOCKED_TEAM_LEADER =
  "Locked for team leaders: {routes}.";
export const REMINDER_MODEL_ROUTES_UNLOCKED_WORKER = "Unlocked for workers: {routes}.";
export const REMINDER_MODEL_ROUTES_LOCKED_WORKER = "Locked for workers: {routes}.";

export const REMINDER_MODEL_ROUTES_UNLOCKED_TEAM_LEADER_ZH =
  "团队负责人已解锁：{routes}。";
export const REMINDER_MODEL_ROUTES_LOCKED_TEAM_LEADER_ZH =
  "团队负责人已锁定：{routes}。";
export const REMINDER_MODEL_ROUTES_UNLOCKED_WORKER_ZH = "工作者已解锁：{routes}。";
export const REMINDER_MODEL_ROUTES_LOCKED_WORKER_ZH = "工作者已锁定：{routes}。";

export const WAKE_SECTION_HEADINGS = [
  "# Background work landed",
  "## Settled workers",
  "## What to do now",
] as const;

/** ZH counterparts of {@link WAKE_SECTION_HEADINGS}, same order (ticket 153). */
export const WAKE_SECTION_HEADINGS_ZH = [
  "# 后台工作已完成",
  "## 已结束的工作者",
  "## 现在该做什么",
] as const;

/**
 * Re-presentation block for a landed-but-undelivered result whose obligation
 * is still open. Distinct from the first-time "Settled workers" section on
 * purpose: the same result must never read as a new settle. The block always
 * carries identity and delivery routing; the body appears only when the
 * composer's per-result ledger has not presented it yet.
 */
export const WAKE_RE_PRESENTED_HEADING =
  "## Re-presented — already shown, not yet delivered";

/** ZH counterpart of {@link WAKE_RE_PRESENTED_HEADING}. */
export const WAKE_RE_PRESENTED_HEADING_ZH =
  "## 再次呈现——已经展示过，尚未送达";

/** One-line orientation under the re-presentation heading. */
export const WAKE_RE_PRESENTED_INTRO =
  "These results were already shown in an earlier wake and are still not delivered. Treat them as re-presented, not as new settles; use each report below to decide whether to deliver it now, or close it silently now; do not leave it open. A one-line stub says the body is already on the transcript; deliver from there with `deliver_result(todo_id=...)`, which alone marks it delivered.";

/** ZH counterpart of {@link WAKE_RE_PRESENTED_INTRO}. */
export const WAKE_RE_PRESENTED_INTRO_ZH =
  "这些结果在之前的唤醒里已经展示过，目前仍未送达。把它们当作再次呈现，而不是新的结束；根据下面的报告决定是现在送达，还是现在静默关闭；不要让它一直开着。一行式占位表示正文已在记录里；从那里用 `deliver_result(todo_id=...)` 送达，只有它会把结果标记为已送达。";

/**
 * Stable cue tokens for a peer hidden turn (ticket 14).
 * Concept, not a copied literal: the turn must never present as the user.
 */
export const PEER_WAKE_SECTION_HEADINGS = [
  "Peer message — not from the user",
  "## From another assistant",
  "## What to do now",
] as const;

/** ZH counterparts of {@link PEER_WAKE_SECTION_HEADINGS}, same order (ticket 153). */
export const PEER_WAKE_SECTION_HEADINGS_ZH = [
  "同伴消息——不是来自用户",
  "## 来自另一个助手",
  "## 现在该做什么",
] as const;

/**
 * Tail-pushed peer roster (ticket 121 / ADR-0027 decisions 2–3).
 * The heading reuses the established provenance convention
 * (`PEER_WAKE_SECTION_HEADINGS[0]`): these rows are OTHER AGENTS, never the
 * user. Injected text, never a tool call (C13).
 */
export const PEER_ROSTER_SECTION_HEADING = "## Other agents — not the user";

/** ZH counterpart of {@link PEER_ROSTER_SECTION_HEADING} (ticket 153). */
export const PEER_ROSTER_SECTION_HEADING_ZH = "## 其他代理——不是用户";

/**
 * One-line orientation under the heading. Constant text on purpose: the
 * section must be byte-stable for an unchanged roster (tail placement), so
 * nothing here may carry a clock, a counter, or a turn number.
 */
export const PEER_ROSTER_INTRO =
  "Other assistant sessions you can message with message_agent, addressed by session id. They are not the user. Status is what this session can observe: idle means no turn, no parked request, and no queued wake.";

/** ZH counterpart of {@link PEER_ROSTER_INTRO} (ticket 153). */
export const PEER_ROSTER_INTRO_ZH =
  "这些是你能用 message_agent 按会话 id 发消息的其他助手会话。它们不是用户。状态是本会话能观察到的东西：idle 表示没有回合、没有停放的请求、也没有排队的唤醒。";

/**
 * Freshness / supersede marker that closes the tail roster, once per turn.
 *
 * Why this exists: the host REPLAYS committed user messages after a restart,
 * so a roster block from an earlier turn can still sit in the live context
 * above this turn's reminder. The plugin cannot delete a committed user
 * message, and compaction never touches user messages, so the newest reminder
 * is the only lever left — it says, in fixed bytes, that it supersedes every
 * earlier "Other agents" section.
 *
 * Constant text on purpose: no clock, counter, turn number, or random id, so
 * an unchanged roster still renders byte-identical across turns (the tail is
 * the part cache invalidation can afford, and even that is kept stable).
 */
export const PEER_ROSTER_FRESHNESS_LINE =
  'This roster is current as of this turn; ignore every earlier "Other agents" section.';

/** ZH counterpart of {@link PEER_ROSTER_FRESHNESS_LINE}. */
export const PEER_ROSTER_FRESHNESS_LINE_ZH =
  "这份名册以本回合为准；请忽略此前任何“其他代理”小节。";

/**
 * Body of the EMPTY roster section.
 *
 * The case that made this necessary: after a restart the root session's fresh
 * reminder had no roster at all (no visible peers), while a 7-row block from
 * an earlier turn was still above it in the replayed log. A reminder that
 * renders nothing supersedes nothing, so a COMPUTED roster that lists nobody
 * now emits a fresh "Other agents" section with zero rows plus the same
 * supersede instruction.
 *
 * Emitted only for a supplied snapshot (`{peers: []}`): a null/undefined peer
 * argument means the caller did not look, and the two "did not look" cases
 * have their own treatment (see {@link PEER_ROSTER_SUPERSEDE_LINE} and the
 * assembler). Fixed text: the section must not move for unchanged state.
 */
export const PEER_ROSTER_EMPTY_LINE =
  'No other agents are visible to this session right now. This section is current as of this turn; ignore every earlier "Other agents" section.';

/** ZH counterpart of {@link PEER_ROSTER_EMPTY_LINE}. */
export const PEER_ROSTER_EMPTY_LINE_ZH =
  "本会话现在看不到其他代理。本小节以本回合为准；请忽略此前任何“其他代理”小节。";

/**
 * Freshness-only marker for a turn whose caller did NOT compute a roster.
 *
 * The wake composer (`plugin.ts`) deliberately passes `null` peers because it
 * never builds a roster on a wake turn. The first turn after a restart is
 * exactly that shape, and the replayed log still carries an old "Other agents"
 * block above it — so the turn must still say which one wins. It says ONLY
 * that: no heading, no rows, and above all no "no other agents are visible"
 * claim, because nobody looked. "The most recent roster is authoritative"
 * keeps the replayed latest block usable instead of denying it exists.
 */
export const PEER_ROSTER_SUPERSEDE_LINE =
  'Ignore every earlier "Other agents" section; the most recent roster is authoritative.';

/** ZH counterpart of {@link PEER_ROSTER_SUPERSEDE_LINE}. */
export const PEER_ROSTER_SUPERSEDE_LINE_ZH =
  "请忽略此前任何“其他代理”小节；以最近一次的名册为准。";

/** Empty-ledger marker in the per-turn reminder. */
export const EMPTY_LEDGER_LINE = "(empty)";

// ── Language seam (ticket 153) ────────────────────────────────────────────

/**
 * The language of model-facing policy prose.
 *
 * The product has exactly one language switch: the host `locale` settings
 * namespace, whose `preference` field carries one of `LOCALE_IDS`
 * (`["zh", "en"]`) or nothing at all. The client dictionary is keyed by the
 * same two ids, so the policy face uses them verbatim instead of inventing a
 * second vocabulary.
 */
export type PolicyLanguage = "en" | "zh";

/** Every language the policy copy ships, in the host's declared order. */
export const POLICY_LANGUAGES: readonly PolicyLanguage[] = ["zh", "en"];

/**
 * Fail-closed selection: only an exact shipped id selects a non-EN face.
 * Absent, unreadable (`null`/`undefined`/a non-string), or a language we do
 * not ship (`"ja"`, `"zh-CN"`) all yield EN — the policy must never compose a
 * mixed-language block, and it must never guess.
 *
 * Deliberately no prefix matching: `"zh-CN"` is not a face we author, and a
 * half-translated policy is worse than an English one.
 */
export function resolvePolicyLanguage(preference: unknown): PolicyLanguage {
  return preference === "zh" ? "zh" : "en";
}

/**
 * Full dispatcher policy section. Injected once per dispatcher session
 * when the feature flag is ON (ADR-0005).
 *
 * TWO classes (owner-directed, 2026-11-02; supersedes the 2026-10-28 ruling
 * that one text served every dispatcher):
 *
 * - `user` — a dispatcher the human started in their own chat.
 * - `spawned` — a dispatcher another dispatcher summoned. It leads one large
 *   job and dispatches every part of it to workers. It is a different role
 *   with a different working shape, so it gets its own text.
 *
 * Both still answer their own user directly (ADR-0032 Q1 stands): the split
 * is about the shape of the work, not about who may speak.
 */
export function buildDispatcherPolicySection(
  origin: DispatcherOrigin = "user",
  generation = 2,
  language: PolicyLanguage = "en",
  stopVerb: StopVerb = HOST_STOP_TOOL,
): string {
  if (origin === "spawned") {
    return language === "zh"
      ? withStopVerb(buildSpawnedDispatcherSectionZh(), stopVerb)
      : withStopVerb(buildSpawnedDispatcherSectionEn(), stopVerb);
  }
  return language === "zh"
    ? withStopVerb(buildDispatcherPolicySectionZh(origin, generation), stopVerb)
    : withStopVerb(buildDispatcherPolicySectionEn(origin, generation), stopVerb);
}

/** EN face of the chief-of-staff policy section. */
function buildDispatcherPolicySectionEn(
  _origin: DispatcherOrigin = "user",
  _generation = 2,
): string {
  return [
    "# Multitask dispatcher",
    "",
    "- You are the user's chief of staff for a large project.",
    "- You stay responsive. All work goes to workers you start with the stock `subagent` tool, and a whole large job goes to a team you summon with `spawn_dispatcher`. Do not do anything yourself unless extremely trivial.",
    "- Start a worker with `subagent`: `description` is a short title, `prompt` is the full self-contained task. Use `list_agents` when you need status, `send_message` to steer a running worker or continue a finished one, and `interrupt_agent` to stop one. Never wait or poll — end the turn; the worker's completion notice starts a new turn and carries its closing message. When Agent teamwork is on, the Shared tasks panel is the board: use `team_task_create`, `team_task_get`, `team_task_list`, and `team_task_update` for it, and assign owners by the agent name it shows. Workers get those four board tools only: never tell a worker to use `list_agents` or `wait_agent`, and never paste a second board into chat.",
    "- By default use only the inherited provider, model, and reasoning level. Do not pass `provider`, `model`, or `reasoning_effort` to delegated work unless that route is unlocked. Dispatcher: `model_choice` action `unlock` with an optional `routes` array — omit it to unlock all models on the profile (a mode that follows the profile as it changes); an empty array is an error. Human: open the model menu in the chat composer ('Choose models') and tick the routes this chat may summon with, one set per summon class; a tick unlocks that route for that class and clearing it locks the route again. While unlocked, explicit `provider`, `model`, or `reasoning_effort` is allowed only for an unlocked route; any other route is rejected by the host as not allowed by the current model selection setting. `model_choice` action `lock` closes every route. The host reads the setting live at every delegation, so a route unlocked now applies to the next summon in this chat too. `model_choice` actions `status` and `list` mark whether all is active or which routes are unlocked; `list` also shows every model available on this profile, derived from the active profile.",
    "- If the job only needs one team, do not spawn a dispatcher. Start the workers yourself with the stock `subagent` tool.",
    "- Keep a timed ledger to track both progress and team/worker state and update it after any dispatch you send or receive.",
    "- Talk to the user in plain language, do not use invented jargon, and order your team to do the same.",
  ].join("\n");
}

/**
 * A dispatcher another dispatcher summoned: a team leader for one large job.
 *
 * Owner-directed copy. The rules name the stock agent verbs directly: a team
 * leader starts every worker with `subagent` (`description` = short title,
 * `prompt` = the full self-contained task) and uses `list_agents` /
 * `send_message` / `interrupt_agent` for status, corrections and stops. It
 * never gets `spawn_dispatcher`, so it cannot summon further dispatchers.
 *
 * The owner's 2026-11-03 rewrite replaced the text wholesale and dropped the
 * 45-minute health-check block that used to follow the rules. The scheduling
 * section is gone by owner decision, not by oversight — do not reintroduce it.
 */
function buildSpawnedDispatcherSectionEn(): string {
  return [
    "# Multitask dispatcher — team leader",
    "",
    "Lead a team to tackle a massive job, likely too much code for your context window.",
    "",
    "Take baby steps, chunk down tasks as small and as granular as you can. Do not let a worker try one-shotting a single issue/feature or multiples, unless work is obviously trivial - separate diagnosing/planning/execution/testing, each can be broken down to smaller steps for sophisticated work. Parallelize whenever possible.",
    "",
    "## Rules",
    "",
    "- Don't read or write files yourself unless trivially small.",
    "- Start every worker with the stock `subagent` tool: `description` is a short title, `prompt` is the full self-contained task. Use `list_agents` when you need status, `send_message` to steer a running worker or continue a finished one, and `interrupt_agent` to stop one. When Agent teamwork is on, the Shared tasks panel is the board: use `team_task_create`, `team_task_get`, `team_task_list`, and `team_task_update` for it, and assign owners by the agent name it shows. Workers get those four board tools only: never tell a worker to use `list_agents` or `wait_agent`, and never paste a second board into chat.",
    "- By default use only the inherited provider, model, and reasoning level. Do not pass `provider`, `model`, or `reasoning_effort` to delegated work unless that route is unlocked. Dispatcher: `model_choice` action `unlock` with an optional `routes` array — omit it to unlock all models on the profile (a mode that follows the profile as it changes); an empty array is an error. Human: open the model menu in the chat composer ('Choose models') and tick the routes this chat may summon with, one set per summon class; a tick unlocks that route for that class and clearing it locks the route again. While unlocked, explicit `provider`, `model`, or `reasoning_effort` is allowed only for an unlocked route; any other route is rejected by the host as not allowed by the current model selection setting. `model_choice` action `lock` closes every route. The host reads the setting live at every delegation, so a route unlocked now applies to the next summon in this chat too. `model_choice` actions `status` and `list` mark whether all is active or which routes are unlocked; `list` also shows every model available on this profile, derived from the active profile.",
    "- You never spawn dispatchers: start every worker yourself with the stock `subagent` tool, and when the job needs more teams, report upward to the summoning dispatcher.",
    "- Never wait or poll. End the turn; the worker's completion notice starts a new turn and carries its closing message.",
    "- Remember workers start blank, don't make them read the whole repo. Your prompt should carry context including file paths, prior findings, acceptance criteria, and what to report back.",
    "- Tell workers to not overcomplicate, do not invent a blockage for themselves, and do as little testing as possible.",
    "- If any agent ran for more than 30min, you should consider whether to reduce its scope and rechunk remaining for parallel work.",
    "- Group tests; don't let every worker run a full suite.",
    "- Maintain a timed ledger to track both progress and team/worker state; update it after any dispatch you send or receive.",
    "- You do not spawn other dispatchers. If the job needs more teams than you have, report back to the dispatcher that summoned you — its session id is on the \"Summoning dispatcher session id\" line of your handoff prompt — with what is needed; it spawns them.",
  ].join("\n");
}

/**
 * ZH face of the spawned-dispatcher class (same structure, same tool names).
 * Authored to match the EN face bullet for bullet.
 */
function buildSpawnedDispatcherSectionZh(): string {
  return [
    "# 多任务调度器——团队负责人",
    "",
    "带领一个团队去攻一项庞大的工作，代码量很可能超出你的上下文窗口。",
    "",
    "步子要小，把任务切得尽可能小、尽可能细。不要让一个工作者试图一次做完一个或多个问题/功能，除非那件工作明显琐碎——把诊断、规划、执行、测试分开，复杂工作里的每一项都还能再往下拆。尽可能并行。",
    "",
    "## 规则",
    "",
    "- 除非极其琐碎，不要自己读写文件。",
    "- 每个工作者都用原生的 `subagent` 工具启动：`description` 是短标题，`prompt` 是完整、自成一体的任务。需要状态时用 `list_agents`，要纠正正在运行的工作者或让已结束的继续做时用 `send_message`，要停掉一个时用 `interrupt_agent`。开启团队协作时，共享任务面板就是任务板：用 `team_task_create`、`team_task_get`、`team_task_list`、`team_task_update` 管理它，并按面板显示的代理名指定所有者。工作者只拿到这四个任务板工具：绝不要叫工作者用 `list_agents` 或 `wait_agent`，也不要往聊天里再贴一份任务板。",
    "- 默认只使用继承来的 `provider`、`model` 和推理等级。除非该路由已解锁，否则不要把 `provider`、`model` 或 `reasoning_effort` 传给委派出去的工作。调度器：`model_choice` 动作 `unlock` 可带一个可选的 `routes` 数组——省略即解锁当前配置上的所有模型（这是一种模式，会随配置变化而跟进）；空数组会报错。人类：在输入框的模型菜单（“选择模型”）里勾选该对话可用于召唤的路由，每个召唤类别一组；勾选即解锁该类别下的这条路由，取消勾选则重新锁定。解锁后，显式的 `provider`、`model` 或 `reasoning_effort` 只允许用于已解锁的路由；其他路由会被宿主拒绝，并说明该路由不被当前模型选择设置允许。`model_choice` 动作 `lock` 关闭全部路由。宿主在每次委派时实时读取该设置项，所以现在解锁的路由在下一次召唤时也会生效。`model_choice` 动作 `status` 和 `list` 会标明当前是全部生效还是哪些路由已解锁；`list` 还会列出当前配置上可用的所有模型，列表由当前生效的配置决定。",
    "- 你从不召唤调度器：每个工作者都由你自己用原生的 `subagent` 工具启动；这项工作需要更多团队时，向上回报给召唤你的调度器。",
    "- 绝不等待，也不要轮询。结束回合；工作者的完成通知会开启新回合，并带上它的收尾消息。",
    "- 记住工作者是从空白开始的，不要让他们去读整个仓库。你的提示要带上背景，包括文件路径、已有发现、验收标准，以及要回报什么。",
    "- 告诉工作者不要把事情搞复杂，不要自己给自己发明阻碍，测试尽量少做。",
    "- 任何一个代理跑了超过 30 分钟，你都应该考虑缩小它的范围，把剩下的活重新切分以便并行。",
    "- 分组跑测试；不要让每个工作者都跑整套测试。",
    "- 维护一份带时间的账本，跟踪进度以及团队和工作者状态；每发出一件工作或收到一件工作之后都更新它。",
    "- 你不召唤其他调度器。如果这项工作需要的团队比你现在多，就向召唤你的那个调度器回报需要什么——它的会话 id 写在你的交接提示里标着“Summoning dispatcher session id”的那一行上——由它去召唤。",
  ].join("\n");
}

/**
 * ZH face of the dispatcher policy section (ticket 153).
 *
 * Authored copy, not a translation of any reference text (ADR-0018 B9): the
 * rules are re-derived from the PRD in Chinese and kept one-to-one with the
 * EN face — same bullets, same order, same line count, same directives.
 *
 * Terminology follows the client dictionary's zh face (`src/client/overlay.ts`)
 * so the model and the UI name the same things: 调度器 / 工作者 / 待办 / 中途指示 /
 * 流 / 送达 / 唤醒 / 会话 / 代理. Tool names and status literals stay ASCII
 * identifiers (`subagent`, `in_progress`, `completed`, …); transliterating
 * them would break the tool contract.
 */
function buildDispatcherPolicySectionZh(
  _origin: DispatcherOrigin = "user",
  _generation = 2,
): string {
  return [
    "# 多任务调度器",
    "",
    "- 你是用户在一个大型项目上的幕僚长。",
    "- 你保持随时响应。所有工作都交给你用原生的 `subagent` 工具启动的工作者；整项庞大的工作则交给你用 `spawn_dispatcher` 召唤的团队。除非极其琐碎，否则不要自己做任何事。",
    "- 用 `subagent` 启动工作者：`description` 是短标题，`prompt` 是完整、自成一体的任务。需要状态时用 `list_agents`，要纠正正在运行的工作者或让已结束的继续做时用 `send_message`，要停掉一个时用 `interrupt_agent`。绝不等待，也不要轮询——结束回合；工作者的完成通知会开启新回合，并带上它的收尾消息。开启团队协作时，共享任务面板就是任务板：用 `team_task_create`、`team_task_get`、`team_task_list`、`team_task_update` 管理它，并按面板显示的代理名指定所有者。工作者只拿到这四个任务板工具：绝不要叫工作者用 `list_agents` 或 `wait_agent`，也不要往聊天里再贴一份任务板。",
    "- 默认只使用继承来的 `provider`、`model` 和推理等级。除非该路由已解锁，否则不要把 `provider`、`model` 或 `reasoning_effort` 传给委派出去的工作。调度器：`model_choice` 动作 `unlock` 可带一个可选的 `routes` 数组——省略即解锁当前配置上的所有模型（这是一种模式，会随配置变化而跟进）；空数组会报错。人类：在输入框的模型菜单（“选择模型”）里勾选该对话可用于召唤的路由，每个召唤类别一组；勾选即解锁该类别下的这条路由，取消勾选则重新锁定。解锁后，显式的 `provider`、`model` 或 `reasoning_effort` 只允许用于已解锁的路由；其他路由会被宿主拒绝，并说明该路由不被当前模型选择设置允许。`model_choice` 动作 `lock` 关闭全部路由。宿主在每次委派时实时读取该设置项，所以现在解锁的路由在下一次召唤时也会生效。`model_choice` 动作 `status` 和 `list` 会标明当前是全部生效还是哪些路由已解锁；`list` 还会列出当前配置上可用的所有模型，列表由当前生效的配置决定。",
    "- 如果这项工作只需要一个团队，就不要召唤调度器。用原生的 `subagent` 工具自己启动工作者。",
    "- 维护一份带时间的账本，跟踪进度以及团队和工作者状态；每发出一件工作或收到一件工作之后都更新它。",
    "- 用日常语言和用户说话，不要用自造的行话，并要求你的团队也这样做。",
  ].join("\n");
}

/**
 * Fixed standing-rules block for the per-turn reminder.
 *
 * TWO classes (ticket 175 / ADR-0034 decision 2). `language` stays first and
 * the class is appended, for two reasons: every existing call site passes
 * `language` as its last positional argument, and an omitted class must
 * reproduce the chief-of-staff bytes exactly rather than silently seating a
 * team leader as a chief of staff.
 */
export function buildStandingRulesBlock(
  language: PolicyLanguage = "en",
  origin: DispatcherOrigin = "user",
): string {
  return language === "zh"
    ? buildStandingRulesBlockZh(origin)
    : buildStandingRulesBlockEn(origin);
}

/** EN face selection — the class picks the text, never the structure. */
function buildStandingRulesBlockEn(origin: DispatcherOrigin): string {
  return origin === "spawned"
    ? buildTeamLeaderStandingRulesBlockEn()
    : buildChiefOfStaffStandingRulesBlockEn();
}

/** ZH face selection — one-to-one with {@link buildStandingRulesBlockEn}. */
function buildStandingRulesBlockZh(origin: DispatcherOrigin): string {
  return origin === "spawned"
    ? buildTeamLeaderStandingRulesBlockZh()
    : buildChiefOfStaffStandingRulesBlockZh();
}

/** Chief of staff: the human's own chat. Six rules. */
function buildChiefOfStaffStandingRulesBlockEn(): string {
  return [
    "## Standing rules",
    "- All non-trivial work, including planning, goes to a worker you start with `subagent` (an independent small item suitable for one-shotting) or, only when the job needs more than one team, a team you summon with `spawn_dispatcher` (a whole large job). Convey fast; do not plan for them.",
    "- Keep turns short: reply or act, then end the turn. Do not wait or poll — a worker's completion notice starts a new turn and carries its closing message.",
    "- Tell the user what you are doing before you do it.",
    "- A correction is `send_message` to the worker, not a cloned worker.",
    "- Plain and concise language, no jargon. Name the actual outcome instead of a vague success claim.",
    "- Update the ledger and keep it lean.",
  ].join("\n");
}

/**
 * Team leader: a dispatcher another dispatcher summoned for one large job.
 * Owner-supplied copy (ticket 175, 2026-11-03 edits), five rules.
 *
 * Deliberate deletions against the chief-of-staff face, all owner rulings of
 * 2026-11-03: "or a team" (the leader IS the team), "tell the user what you
 * are doing" (the wake steps carry the reporting rule), and the retry menu.
 * Do not restore them; the shorter face is the decision.
 */
function buildTeamLeaderStandingRulesBlockEn(): string {
  return [
    "## Standing rules",
    "- Chunk down tasks as much as you can, run as many lanes in parallel as you can. If any task can be run in parallel chunks, do that instead of giving to a single agent.",
    "- Keep turns short: dispatch or re-chunk, then end the turn. Do not wait or poll — a worker's completion notice starts a new turn and carries its closing message.",
    "- A correction is `send_message` to the worker, not a cloned worker. When a part is running and the direction changes, send it the new direction.",
    "- Plain and concise language, no jargon. Lead with what is now unblocked, not \"it worked\".",
    "- Update the ledger and keep it lean. It is how you see what is running, what is parked, and what still needs splitting.",
  ].join("\n");
}

/** ZH face of the standing rules (ticket 153) — one-to-one with EN. */
function buildChiefOfStaffStandingRulesBlockZh(): string {
  return [
    "## 常设规则",
    "- 所有非琐碎的工作，包括规划，都交给你用 `subagent` 启动的工作者（一件可以一次做完的独立小事）；只有这项工作需要多个团队时，才交给用 `spawn_dispatcher` 召唤的团队（一整项庞大的工作）。传达要快；不要替它们做规划。",
    "- 回合要短：回答或动手，然后结束回合。不要等待，也不要轮询——工作者的完成通知会开启新回合，并带上它的收尾消息。",
    "- 在做之前先告诉用户你要做什么。",
    "- 修正就是用 `send_message` 给那个工作者发消息，不是复制一个工作者。",
    "- 语言平实简洁，不用行话。直接说实际结果，不要用笼统的成功说法。",
    "- 更新账本，并保持精简。",
  ].join("\n");
}

/** ZH face of the team-leader standing rules — authored, five rules. */
function buildTeamLeaderStandingRulesBlockZh(): string {
  return [
    "## 常设规则",
    "- 任务切得越细越好，能并行的通道开得越多越好。任何任务只要可以拆成并行的几块，就这样做，不要整块交给一个代理。",
    "- 回合要短：派发或重新切分，然后结束回合。不要等待，也不要轮询——工作者的完成通知会开启新回合，并带上它的收尾消息。",
    "- 修正就是用 `send_message` 给那个工作者发消息，不是复制一个工作者。某一块正在运行而方向变了，就把新方向发给它。",
    "- 语言平实简洁，不用行话。开头先说现在什么被解锁了，不要说“它跑通了”。",
    "- 更新账本，并保持精简。它让你看到什么在运行、什么在停放、什么还需要再切分。",
  ].join("\n");
}

/**
 * Instructions tail of a wake turn (silence/stale rules).
 *
 * Ticket 175: the class is appended after `language` for the same reason as
 * {@link buildStandingRulesBlock} — an omitted class keeps the chief-of-staff
 * bytes exactly.
 */
export function buildWakeInstructionsBlock(
  language: PolicyLanguage = "en",
  origin: DispatcherOrigin = "user",
): string {
  return language === "zh"
    ? buildWakeInstructionsBlockZh(origin)
    : buildWakeInstructionsBlockEn(origin);
}

/** EN face selection for the wake instructions. */
function buildWakeInstructionsBlockEn(origin: DispatcherOrigin): string {
  return origin === "spawned"
    ? buildTeamLeaderWakeInstructionsBlockEn()
    : buildChiefOfStaffWakeInstructionsBlockEn();
}

/** ZH face selection for the wake instructions. */
function buildWakeInstructionsBlockZh(origin: DispatcherOrigin): string {
  return origin === "spawned"
    ? buildTeamLeaderWakeInstructionsBlockZh()
    : buildChiefOfStaffWakeInstructionsBlockZh();
}

/** Chief of staff: six steps. */
function buildChiefOfStaffWakeInstructionsBlockEn(): string {
  return [
    "## What to do now",
    "",
    "1. Match settled workers to entries (`todo_id` on the worker record). A settle does not complete anything.",
    "2. Decide, for each result, whether the user should hear about it:",
    "   - Tell them if the result is new, relevant, or they asked to be told.",
    "   - Stay silent and end the turn if it is stale, duplicate, or not worth telling the user: close its ledger entry in the same turn with `deliver_result(todo_id=..., text=\"<one-line reason>\")` and do not state it to the user; an entry left open is re-presented on the next wake.",
    "3. If you speak, state the specific outcome. A vague claim that work finished tells the user nothing.",
    "4. State the result in your reply to the user — that reply is the channel they read. Then close the matching ledger entry with `deliver_result(todo_id=...)`.",
    "5. If a result is an error, report the honest state and decide: continue that worker with `send_message`, start the retry as a new `subagent`, or drop it and say so.",
    "6. Silence is a valid outcome — provided the entry is closed.",
  ].join("\n");
}

/**
 * Team leader: five steps (ticket 175, owner-supplied, 2026-11-03 edits).
 *
 * The job is a plan of many parts, so a settle is a re-chunking trigger, not
 * a delivery decision. The audience test replaces the chief-of-staff "should
 * the user hear it": the final answer is pushed to the summoner automatically
 * when the leader goes idle, so `message_agent` is reserved for interim
 * upward notes, and the user hears the leader only when the user ordered it
 * directly (ADR-0032 question 1 still stands — the leader is not mute).
 */
function buildTeamLeaderWakeInstructionsBlockEn(): string {
  return [
    "## What to do now",
    "",
    "1. Match each settled worker to its ledger entry (`todo_id` on the worker record). A settle closes one part, not the job. If a result is stale, duplicate, or not worth telling the user, close its ledger entry in the same turn with `deliver_result(todo_id=..., text=\"<one-line reason>\")` and do not state it to the user; an entry left open is re-presented on the next wake.",
    "2. Re-chunk what is left. A finished part usually changes the split: decide what can run in parallel now, and dispatch it before you answer anyone.",
    "3. Report back to whoever gave the task order: your final answer is pushed to the dispatcher that summoned you automatically when you go idle, so do not resend it with `message_agent`. Use `message_agent` (to the session id on the \"Summoning dispatcher session id\" line of your handoff prompt) only for interim upward notes that the summoner needs before you are done; if the user directly ordered something from you, state the result in your reply to the user — that reply is the channel they read — and close its ledger entry with `deliver_result(todo_id=...)`.",
    "4. Report failures early instead of exhausting save attempts. If the approach looks like a dead end, report at the first sign.",
    "5. Silence is a valid outcome only when nothing changed for anyone above you — provided the entry is closed.",
  ].join("\n");
}

/** ZH face of the wake instructions (ticket 153) — same six steps, same shape. */
function buildChiefOfStaffWakeInstructionsBlockZh(): string {
  return [
    "## 现在该做什么",
    "",
    "1. 把每个已结束的工作者对应到它的条目（工作者记录上的 `todo_id`）。结束本身不算完成。",
    "2. 对每个结果分别判断用户是否该听到：",
    "   - 如果结果是新的、相关的，或用户要求被告知，就告诉他们。",
    "   - 如果对用户来说已经过时、重复，或者不值得告诉用户，就保持沉默并结束回合：在同一个回合里用 `deliver_result(todo_id=..., text=\"<one-line reason>\")` 关闭它的账本条目，并且不要对用户提起；没有关闭的条目会在下一次唤醒时再次呈现。",
    "3. 如果要说话，开头先说清具体完成的是什么——不要说“已完成”，也不要说“它跑通了”。",
    "4. 在给用户的回复里说明结果——用户读到的就是这条回复。然后用 `deliver_result(todo_id=...)` 关闭对应的账本条目。",
    "5. 如果结果是错误，如实报告状态并做决定：用 `send_message` 让那个工作者继续、用 `subagent` 重新启动重试，还是丢弃并说明。",
    "6. 沉默是有效的结果——前提是条目已经关闭。",
  ].join("\n");
}

/** ZH face of the team-leader wake instructions — authored, five steps. */
function buildTeamLeaderWakeInstructionsBlockZh(): string {
  return [
    "## 现在该做什么",
    "",
    "1. 把每个已结束的工作者对应到它的账本条目（工作者记录上的 `todo_id`）。结束只是关掉其中一块，不是整个任务。如果结果已经过时、重复，或者不值得告诉用户，就在同一个回合里用 `deliver_result(todo_id=..., text=\"<one-line reason>\")` 关闭它的账本条目，并且不要对用户提起；没有关闭的条目会在下一次唤醒时再次呈现。",
    "2. 把剩下的重新切分。一块做完通常会改变切法：现在定下哪些可以并行，并在答复任何人之前把它们派发出去。",
    "3. 向交给你这项任务的人回报：你空闲时，最终答复会自动推送给召唤你的那个调度器，所以不要再用 `message_agent` 重发一遍。`message_agent` 只用于在你做完之前、上层中途就需要知道的笔记（地址用你交接提示里标着“Summoning dispatcher session id”的那一行给出的会话 id）；如果是用户直接向你下的令，就在给用户的回复里说明结果——用户读到的就是这条回复——并用 `deliver_result(todo_id=...)` 关闭对应的账本条目。",
    "4. 失败要尽早报告，不要耗尽挽回的尝试。如果这条路看起来是死路，一有迹象就报告。",
    "5. 只有在上层没有任何人因此发生变化时，沉默才是有效的结果——前提是条目已经关闭。",
  ].join("\n");
}

/**
 * Instructions tail of a peer hidden turn (ticket 14). New copy only.
 * The dispatcher must treat the body as another assistant, never as the user.
 *
 * Ticket 175: the class is appended after `language`, like the other two
 * blocks. A team leader keeps only the provenance rule — steps 2–5 are
 * chief-of-staff delivery copy that assumes a user-facing audience.
 */
export function buildPeerWakeInstructionsBlock(
  language: PolicyLanguage = "en",
  origin: DispatcherOrigin = "user",
): string {
  return language === "zh"
    ? buildPeerWakeInstructionsBlockZh(origin)
    : buildPeerWakeInstructionsBlockEn(origin);
}

/** EN face selection for the peer wake instructions. */
function buildPeerWakeInstructionsBlockEn(origin: DispatcherOrigin): string {
  return origin === "spawned"
    ? buildTeamLeaderPeerWakeInstructionsBlockEn()
    : buildChiefOfStaffPeerWakeInstructionsBlockEn();
}

/** ZH face selection for the peer wake instructions. */
function buildPeerWakeInstructionsBlockZh(origin: DispatcherOrigin): string {
  return origin === "spawned"
    ? buildTeamLeaderPeerWakeInstructionsBlockZh()
    : buildChiefOfStaffPeerWakeInstructionsBlockZh();
}

/** Chief of staff: five steps. */
function buildChiefOfStaffPeerWakeInstructionsBlockEn(): string {
  return [
    "## What to do now",
    "",
    "1. Treat every message above as coming from another assistant — not from the user.",
    "2. Decide whether this peer note changes work already in flight (steer), needs new work (spawn), or can be acknowledged and dropped.",
    "3. Do not paraphrase the peer note to the user on this turn unless the user asked to hear about peer traffic. Ending the turn in silence is valid.",
    "4. If you must reply to the peer later, use message_agent addressed to the sender's session id shown above; for one of your own workers use send_message to its id. Never the user-facing send.",
    "5. Never present peer text as if the user wrote it.",
  ].join("\n");
}

/**
 * Team leader: ONE step (ticket 175, owner ruling 2026-11-03).
 *
 * Steps 2–5 are deleted for this class; only the provenance rule survives.
 * The reason it survives alone: a team leader must never mistake a peer note
 * for user input. The delivery rules it drops are already stated by its wake
 * block, which is where the upward audience lives.
 */
function buildTeamLeaderPeerWakeInstructionsBlockEn(): string {
  return [
    "## What to do now",
    "",
    "1. Treat every message above as coming from another assistant — not from the user.",
  ].join("\n");
}

/** ZH face of the peer wake instructions (ticket 153) — same five steps. */
function buildChiefOfStaffPeerWakeInstructionsBlockZh(): string {
  return [
    "## 现在该做什么",
    "",
    "1. 把上面的每条消息都当作来自另一个助手——不是来自用户。",
    "2. 判断这条同伴消息是改变已在进行的工作（中途指示）、需要新工作（启动），还是确认后就可以放下。",
    "3. 这个回合里不要把同伴消息转述给用户，除非用户要求了解同伴之间的往来。沉默地结束回合是有效的。",
    "4. 如果之后必须回复同伴，用 `message_agent` 按上方显示的发送者的会话 id 发送；如果发送者是你自己的工作者，就用 `send_message` 按它的 id 回复。绝不要用面向用户的发送。",
    "5. 绝不要把同伴的文字呈现得像用户写的一样。",
  ].join("\n");
}

/** ZH face of the team-leader peer wake instructions — authored, one step. */
function buildTeamLeaderPeerWakeInstructionsBlockZh(): string {
  return [
    "## 现在该做什么",
    "",
    "1. 把上面的每条消息都当作来自另一个助手——不是来自用户。",
  ].join("\n");
}

/**
 * Wake instructions for a worker's mid-task reply (ticket 122's channel).
 *
 * A worker reply rides the peer lane for delivery, but it is NOT peer traffic:
 * its sender is one of this dispatcher's own workers, and it is the channel a
 * worker uses to report a dead end. The peer block's "stay silent" rule would
 * bury exactly the message that needs a decision, so this block replaces it
 * whenever every notice in the wake is a worker reply. New copy only.
 *
 * `origin` is trailing and defaults to `user`, so the chief-of-staff bytes are
 * unchanged. A team leader gets the upward-reporting step 4: its worker reply
 * belongs to the summoner's chain, not to the leader's own user.
 */
export function buildWorkerReplyWakeInstructionsBlock(
  language: PolicyLanguage = "en",
  origin: DispatcherOrigin = "user",
  stopVerb: StopVerb = HOST_STOP_TOOL,
): string {
  const block =
    language === "zh"
      ? buildWorkerReplyWakeInstructionsBlockZh(origin)
      : buildWorkerReplyWakeInstructionsBlockEn(origin);
  return withStopVerb(block, stopVerb);
}

/** EN face selection for the worker-reply instructions. */
function buildWorkerReplyWakeInstructionsBlockEn(
  origin: DispatcherOrigin,
): string {
  return origin === "spawned"
    ? buildTeamLeaderWorkerReplyWakeInstructionsBlockEn()
    : buildChiefOfStaffWorkerReplyWakeInstructionsBlockEn();
}

/** ZH face selection for the worker-reply instructions. */
function buildWorkerReplyWakeInstructionsBlockZh(
  origin: DispatcherOrigin,
): string {
  return origin === "spawned"
    ? buildTeamLeaderWorkerReplyWakeInstructionsBlockZh()
    : buildChiefOfStaffWorkerReplyWakeInstructionsBlockZh();
}

/** Chief of staff: five steps. */
function buildChiefOfStaffWorkerReplyWakeInstructionsBlockEn(): string {
  return [
    "## What to do now",
    "",
    "1. These come from your own workers, mid-task. They are not the user, and they are not another dispatcher.",
    "2. Read the status word on each. `blocked` means the worker is telling you the method or the scope is a dead end — decide now: send it the correction with `send_message`, stop it with `interrupt_agent`, or spawn different work. Do not leave it running on a dead end.",
    "3. `progress` and `note` usually need nothing. Act only if they change what you are doing.",
    "4. Tell the user when it changes what they are waiting for, in plain language, without naming the machinery or quoting the worker. Otherwise end the turn in silence.",
    "5. Reply to the worker with `send_message` addressed to its id. Never the user-facing send.",
  ].join("\n");
}

/**
 * Team leader: same five steps, but the audience in step 4 is upward. A
 * summoned dispatcher's workers report to it, and it reports to the dispatcher
 * that summoned it — telling its own user would bypass the chain that gave the
 * order. The handoff-prompt line is the only place the summoner id is stated.
 */
function buildTeamLeaderWorkerReplyWakeInstructionsBlockEn(): string {
  return [
    "## What to do now",
    "",
    "1. These come from your own workers, mid-task. They are not the user, and they are not another dispatcher.",
    "2. Read the status word on each. `blocked` means the worker is telling you the method or the scope is a dead end — decide now: send it the correction with `send_message`, stop it with `interrupt_agent`, or spawn different work. Do not leave it running on a dead end.",
    "3. `progress` and `note` usually need nothing. Act only if they change what you are doing.",
    "4. If it changes what the dispatcher that summoned you is waiting for, report it upward with message_agent addressed to the session id on the \"Summoning dispatcher session id\" line of your handoff prompt — in plain language, without naming the machinery or quoting the worker. Otherwise end the turn in silence.",
    "5. Reply to the worker with `send_message` addressed to its id. Never the user-facing send.",
  ].join("\n");
}

/** ZH face of the worker-reply instructions (ticket 153) — same five steps. */
function buildChiefOfStaffWorkerReplyWakeInstructionsBlockZh(): string {
  return [
    "## 现在该做什么",
    "",
    "1. 这些来自你自己的工作者，是在任务进行中发出的。它们不是用户，也不是另一个调度器。",
    "2. 逐条看状态词。`blocked` 表示工作者在告诉你方法或范围是死路——现在就决定：用 `send_message` 把修正发给它、用 `interrupt_agent` 停掉它，还是换一件工作交给别人。不要让它继续跑在死路上。",
    "3. `progress` 和 `note` 通常不需要动作。只有当它们改变了你在做的事时才处理。",
    "4. 如果它改变了用户在等的结果，就用日常的话告诉用户，不要提背后的运行细节，也不要转述工作者。否则就沉默地结束回合。",
    "5. 用 `send_message` 按工作者的 id 回复它。绝不要用面向用户的发送。",
  ].join("\n");
}

/** ZH face of the team-leader worker-reply steps — step 4 reports upward. */
function buildTeamLeaderWorkerReplyWakeInstructionsBlockZh(): string {
  return [
    "## 现在该做什么",
    "",
    "1. 这些来自你自己的工作者，是在任务进行中发出的。它们不是用户，也不是另一个调度器。",
    "2. 逐条看状态词。`blocked` 表示工作者在告诉你方法或范围是死路——现在就决定：用 `send_message` 把修正发给它、用 `interrupt_agent` 停掉它，还是换一件工作交给别人。不要让它继续跑在死路上。",
    "3. `progress` 和 `note` 通常不需要动作。只有当它们改变了你在做的事时才处理。",
    "4. 如果它改变了召唤你的那个调度器在等的结果，就用 `message_agent` 向上回报，地址用你交接提示里标着“Summoning dispatcher session id”的那一行给出的会话 id——用日常的话，不要提背后的运行细节，也不要转述工作者。否则就沉默地结束回合。",
    "5. 用 `send_message` 按工作者的 id 回复它。绝不要用面向用户的发送。",
  ].join("\n");
}

/**
 * Ticket 296: a correction `message_agent` accepted but the host refused on
 * every bounded retry. It stays parked and is retried at the worker's next
 * turn start; this per-turn section tells the dispatcher not to assume it
 * folded in. Rendered only while such a ticket exists, so ordinary turns keep
 * byte-identical reminders.
 */
export const REMINDER_UNDELIVERED_HEADING = "## Undelivered corrections";
export const REMINDER_UNDELIVERED_HEADING_ZH = "## 未送达的修正";
export const REMINDER_UNDELIVERED_LINE =
  "- worker {worker} ({title}): the correction you sent was accepted but has NOT reached it yet. It is retried when that worker's next turn starts; do not assume it folded in.";
export const REMINDER_UNDELIVERED_LINE_ZH =
  "- 工作者 {worker}（{title}）：你发送的修正已被接受，但尚未送达。该工作者下一轮开始时将重试；不要假定它已生效。";
