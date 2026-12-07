






















export const SPAWN_WORKER_TOOL = "spawn_worker";
export const CHECK_WORKERS_TOOL = "check_workers";
export const STEER_WORKER_TOOL = "steer_worker";
export const STOP_WORKER_TOOL = "stop_worker";
export const DELIVER_RESULT_TOOL = "deliver_result";









export const SEND_PEER_TOOL = "send_peer";






export const MESSAGE_AGENT_TOOL = "message_agent";






export const AWAIT_AGENT_TOOL = "await_agent";












export const SPAWN_DISPATCHER_TOOL = "spawn_dispatcher";








export const MODEL_CHOICE_TOOL = "model_choice";











export type DispatcherOrigin = "user" | "spawned";













export const SUMMONING_DISPATCHER_ID_HANDOFF_LABEL =
  "Summoning dispatcher session id";


export function formatSummoningDispatcherHandoffLine(
  dispatcherId: string,
): string {
  return `${SUMMONING_DISPATCHER_ID_HANDOFF_LABEL}: ${dispatcherId}`;
}








export const DISPATCHER_TOOL_NAMES = [
  DELIVER_RESULT_TOOL,
  MESSAGE_AGENT_TOOL,
  MODEL_CHOICE_TOOL,
  SPAWN_DISPATCHER_TOOL,
] as const;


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





export function toolDescriptionsFor(
  language: PolicyLanguage,
): Readonly<Record<(typeof DISPATCHER_TOOL_NAMES)[number], string>> {
  return language === "zh" ? TOOL_DESCRIPTIONS_ZH : TOOL_DESCRIPTIONS;
}


export const POLICY_SECTION_HEADINGS = [
  "# Multitask dispatcher",
] as const;






export const POLICY_SECTION_HEADINGS_ZH = [
  "# 多任务调度器",
] as const;

export const REMINDER_SECTION_HEADINGS = ["## Ledger", "## Standing rules"] as const;


export const REMINDER_SECTION_HEADINGS_ZH = ["## 账本", "## 常设规则"] as const;

export const WAKE_SECTION_HEADINGS = [
  "# Background work landed",
  "## Settled workers",
  "## What to do now",
] as const;


export const WAKE_SECTION_HEADINGS_ZH = [
  "# 后台工作已完成",
  "## 已结束的工作者",
  "## 现在该做什么",
] as const;








export const WAKE_RE_PRESENTED_HEADING =
  "## Re-presented — already shown, not yet delivered";


export const WAKE_RE_PRESENTED_HEADING_ZH =
  "## 再次呈现——已经展示过，尚未送达";


export const WAKE_RE_PRESENTED_INTRO =
  "These results were already shown in an earlier wake and are still not delivered. Treat them as re-presented, not as new settles; use each report below to decide whether to deliver it now, or close it silently now; do not leave it open. A one-line stub says the body is already on the transcript; deliver from there with `deliver_result(todo_id=...)`, which alone marks it delivered.";


export const WAKE_RE_PRESENTED_INTRO_ZH =
  "这些结果在之前的唤醒里已经展示过，目前仍未送达。把它们当作再次呈现，而不是新的结束；根据下面的报告决定是现在送达，还是现在静默关闭；不要让它一直开着。一行式占位表示正文已在记录里；送达时请从那里调用 `deliver_result(todo_id=...)`，只有该调用会把结果标记为已送达。";





export const PEER_WAKE_SECTION_HEADINGS = [
  "Peer message — not from the user",
  "## From another assistant",
  "## What to do now",
] as const;


export const PEER_WAKE_SECTION_HEADINGS_ZH = [
  "同伴消息——不是来自用户",
  "## 来自另一个助手",
  "## 现在该做什么",
] as const;







export const PEER_ROSTER_SECTION_HEADING = "## Other agents — not the user";


export const PEER_ROSTER_SECTION_HEADING_ZH = "## 其他代理——不是用户";






export const PEER_ROSTER_INTRO =
  "Other assistant sessions you can message with message_agent, addressed by session id. They are not the user. Status is what this session can observe: idle means no turn, no parked request, and no queued wake.";


export const PEER_ROSTER_INTRO_ZH =
  "这些是你能用 message_agent 按会话 id 发消息的其他助手会话。它们不是用户。状态是本会话能观察到的东西：idle 表示没有回合、没有停放的请求、也没有排队的唤醒。";















export const PEER_ROSTER_FRESHNESS_LINE =
  'This roster is current as of this turn; ignore every earlier "Other agents" section.';


export const PEER_ROSTER_FRESHNESS_LINE_ZH =
  "这份名册以本回合为准；请忽略此前任何“其他代理”小节。";
















export const PEER_ROSTER_EMPTY_LINE =
  'No other agents are visible to this session right now. This section is current as of this turn; ignore every earlier "Other agents" section.';


export const PEER_ROSTER_EMPTY_LINE_ZH =
  "本会话现在看不到其他代理。本小节以本回合为准；请忽略此前任何“其他代理”小节。";












export const PEER_ROSTER_SUPERSEDE_LINE =
  'Ignore every earlier "Other agents" section; the most recent roster is authoritative.';


export const PEER_ROSTER_SUPERSEDE_LINE_ZH =
  "请忽略此前任何“其他代理”小节；以最近一次的名册为准。";


export const EMPTY_LEDGER_LINE = "(empty)";












export type PolicyLanguage = "en" | "zh";


export const POLICY_LANGUAGES: readonly PolicyLanguage[] = ["zh", "en"];










export function resolvePolicyLanguage(preference: unknown): PolicyLanguage {
  return preference === "zh" ? "zh" : "en";
}
















export function buildDispatcherPolicySection(
  origin: DispatcherOrigin = "user",
  generation = 2,
  language: PolicyLanguage = "en",
): string {
  if (origin === "spawned") {
    return language === "zh"
      ? buildSpawnedDispatcherSectionZh()
      : buildSpawnedDispatcherSectionEn();
  }
  return language === "zh"
    ? buildDispatcherPolicySectionZh(origin, generation)
    : buildDispatcherPolicySectionEn(origin, generation);
}


function buildDispatcherPolicySectionEn(
  _origin: DispatcherOrigin = "user",
  _generation = 2,
): string {
  return [
    "# Multitask dispatcher",
    "",
    "- You are the user's chief of staff for a large project.",
    "- You stay responsive. All work goes to workers you start with the stock `subagent` tool, and a whole large job goes to a team you summon with `spawn_dispatcher`. Do not do anything yourself unless extremely trivial.",
    "- Start a worker with `subagent`: `description` is a short title, `prompt` is the full self-contained task. Use `list_agents` when you need status, `send_message` to steer a running worker or continue a finished one, and `interrupt_agent` to stop one. Never wait or poll — end the turn; the worker's completion notice starts a new turn and carries its closing message.",
    "- By default use only the inherited provider, model, and reasoning level. Do not pass `provider`, `model`, or `reasoning_effort` to delegated work unless that route is unlocked. Dispatcher: `model_choice` action `unlock` with an optional `routes` array — omit it to unlock all models on the profile (a mode that follows the profile as it changes); an empty array is an error. Human: `/model-choice unlock [routes...]`, each route `provider/model`, separated by spaces or commas; bare `/model-choice unlock` does the same, and an explicitly empty list is an error. A listed set unlocks only those routes. While unlocked, explicit `provider`, `model`, or `reasoning_effort` is allowed only for an unlocked route; any other route is rejected by the host as not allowed by the current model selection setting. `model_choice` action `lock` and `/model-choice lock` close every route. The host reads the setting live at every delegation, so a route unlocked now applies to the next summon in this chat too. `model_choice` actions `status` and `list`, and a human `/model-choice status`, mark whether all is active or which routes are unlocked; `list` also shows every model available on this profile, derived from the active profile.",
    "- If the job only needs one team, do not spawn a dispatcher. Start the workers yourself with the stock `subagent` tool.",
    "- Keep a timed ledger to track both progress and team/worker state and update it after any dispatch you send or receive.",
    "- Talk to the user in plain language, do not use invented jargon, and order your team to do the same.",
  ].join("\n");
}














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
    "- Start every worker with the stock `subagent` tool: `description` is a short title, `prompt` is the full self-contained task. Use `list_agents` when you need status, `send_message` to steer a running worker or continue a finished one, and `interrupt_agent` to stop one.",
    "- By default use only the inherited provider, model, and reasoning level. Do not pass `provider`, `model`, or `reasoning_effort` to delegated work unless that route is unlocked. Dispatcher: `model_choice` action `unlock` with an optional `routes` array — omit it to unlock all models on the profile (a mode that follows the profile as it changes); an empty array is an error. Human: `/model-choice unlock [routes...]`, each route `provider/model`, separated by spaces or commas; bare `/model-choice unlock` does the same, and an explicitly empty list is an error. A listed set unlocks only those routes. While unlocked, explicit `provider`, `model`, or `reasoning_effort` is allowed only for an unlocked route; any other route is rejected by the host as not allowed by the current model selection setting. `model_choice` action `lock` and `/model-choice lock` close every route. The host reads the setting live at every delegation, so a route unlocked now applies to the next summon in this chat too. `model_choice` actions `status` and `list`, and a human `/model-choice status`, mark whether all is active or which routes are unlocked; `list` also shows every model available on this profile, derived from the active profile.",
    "- If the job only needs one team, do not spawn a dispatcher. Start the workers yourself with the stock `subagent` tool.",
    "- Never wait or poll. End the turn; the worker's completion notice starts a new turn and carries its closing message.",
    "- Remember workers start blank, don't make them read the whole repo. Your prompt should carry context including file paths, prior findings, acceptance criteria, and what to report back.",
    "- Tell workers to not overcomplicate, do not invent a blockage for themselves, and do as little testing as possible.",
    "- If any agent ran for more than 30min, you should consider whether to reduce its scope and rechunk remaining for parallel work.",
    "- Group tests; don't let every worker run a full suite.",
    "- Maintain a timed ledger to track both progress and team/worker state; update it after any dispatch you send or receive.",
    "- You do not spawn other dispatchers. If the job needs more teams than you have, report back to the dispatcher that summoned you — its session id is on the \"Summoning dispatcher session id\" line of your handoff prompt — with what is needed; it spawns them.",
  ].join("\n");
}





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
    "- 每个工作者都用原生的 `subagent` 工具启动：`description` 是短标题，`prompt` 是完整、自成一体的任务。需要状态时用 `list_agents`，要纠正正在运行的工作者或让已结束的继续做时用 `send_message`，要停掉一个时用 `interrupt_agent`。",
    "- 默认只使用继承来的 `provider`、`model` 和推理等级。除非该路由已解锁，否则不要把 `provider`、`model` 或 `reasoning_effort` 传给委派出去的工作。调度器：`model_choice` 动作 `unlock` 可带一个可选的 `routes` 数组——省略即解锁当前配置上的所有模型（这是一种模式，会随配置变化而跟进）；空数组会报错。人类：`/model-choice unlock [routes...]`，每条路由写成 `provider/model`，用空格或逗号分隔；只写 `/model-choice unlock` 效果相同，显式空列表会报错。列出的集合只解锁其中的路由。解锁后，显式的 `provider`、`model` 或 `reasoning_effort` 只允许用于已解锁的路由；其他路由会被宿主拒绝，并说明该路由不被当前模型选择设置允许。`model_choice` 动作 `lock` 和 `/model-choice lock` 关闭全部路由。宿主在每次委派时实时读取该设置项，所以现在解锁的路由在下一次召唤时也会生效。`model_choice` 动作 `status` 和 `list`，以及人类的 `/model-choice status`，会标明当前是全部生效还是哪些路由已解锁；`list` 还会列出当前配置上可用的所有模型，列表由当前生效的配置决定。",
    "- 如果这项工作只需要一个团队，就不要召唤调度器。用原生的 `subagent` 工具自己启动工作者。",
    "- 绝不等待，也不要轮询。结束回合；工作者的完成通知会开启新回合，并带上它的收尾消息。",
    "- 记住工作者是从空白开始的，不要让他们去读整个仓库。你的提示要带上背景，包括文件路径、已有发现、验收标准，以及要回报什么。",
    "- 告诉工作者不要把事情搞复杂，不要自己给自己发明阻碍，测试尽量少做。",
    "- 任何一个代理跑了超过 30 分钟，你都应该考虑缩小它的范围，把剩下的活重新切分以便并行。",
    "- 分组跑测试；不要让每个工作者都跑整套测试。",
    "- 维护一份带时间的账本，跟踪进度以及团队和工作者状态；每发出一件工作或收到一件工作之后都更新它。",
    "- 你不召唤其他调度器。如果这项工作需要的团队比你现在多，就向召唤你的那个调度器回报需要什么——它的会话 id 写在你的交接提示里标着“Summoning dispatcher session id”的那一行上——由它去召唤。",
  ].join("\n");
}














function buildDispatcherPolicySectionZh(
  _origin: DispatcherOrigin = "user",
  _generation = 2,
): string {
  return [
    "# 多任务调度器",
    "",
    "- 你是用户在一个大型项目上的幕僚长。",
    "- 你保持随时响应。所有工作都交给你用原生的 `subagent` 工具启动的工作者；整项庞大的工作则交给你用 `spawn_dispatcher` 召唤的团队。除非极其琐碎，否则不要自己做任何事。",
    "- 用 `subagent` 启动工作者：`description` 是短标题，`prompt` 是完整、自成一体的任务。需要状态时用 `list_agents`，要纠正正在运行的工作者或让已结束的继续做时用 `send_message`，要停掉一个时用 `interrupt_agent`。绝不等待，也不要轮询——结束回合；工作者的完成通知会开启新回合，并带上它的收尾消息。",
    "- 默认只使用继承来的 `provider`、`model` 和推理等级。除非该路由已解锁，否则不要把 `provider`、`model` 或 `reasoning_effort` 传给委派出去的工作。调度器：`model_choice` 动作 `unlock` 可带一个可选的 `routes` 数组——省略即解锁当前配置上的所有模型（这是一种模式，会随配置变化而跟进）；空数组会报错。人类：`/model-choice unlock [routes...]`，每条路由写成 `provider/model`，用空格或逗号分隔；只写 `/model-choice unlock` 效果相同，显式空列表会报错。列出的集合只解锁其中的路由。解锁后，显式的 `provider`、`model` 或 `reasoning_effort` 只允许用于已解锁的路由；其他路由会被宿主拒绝，并说明该路由不被当前模型选择设置允许。`model_choice` 动作 `lock` 和 `/model-choice lock` 关闭全部路由。宿主在每次委派时实时读取该设置项，所以现在解锁的路由在下一次召唤时也会生效。`model_choice` 动作 `status` 和 `list`，以及人类的 `/model-choice status`，会标明当前是全部生效还是哪些路由已解锁；`list` 还会列出当前配置上可用的所有模型，列表由当前生效的配置决定。",
    "- 如果这项工作只需要一个团队，就不要召唤调度器。用原生的 `subagent` 工具自己启动工作者。",
    "- 维护一份带时间的账本，跟踪进度以及团队和工作者状态；每发出一件工作或收到一件工作之后都更新它。",
    "- 用日常语言和用户说话，不要用自造的行话，并要求你的团队也这样做。",
  ].join("\n");
}










export function buildStandingRulesBlock(
  language: PolicyLanguage = "en",
  origin: DispatcherOrigin = "user",
): string {
  return language === "zh"
    ? buildStandingRulesBlockZh(origin)
    : buildStandingRulesBlockEn(origin);
}


function buildStandingRulesBlockEn(origin: DispatcherOrigin): string {
  return origin === "spawned"
    ? buildTeamLeaderStandingRulesBlockEn()
    : buildChiefOfStaffStandingRulesBlockEn();
}


function buildStandingRulesBlockZh(origin: DispatcherOrigin): string {
  return origin === "spawned"
    ? buildTeamLeaderStandingRulesBlockZh()
    : buildChiefOfStaffStandingRulesBlockZh();
}


function buildChiefOfStaffStandingRulesBlockEn(): string {
  return [
    "## Standing rules",
    "- All non-trivial work, including planning, goes to a worker you start with `subagent` (an independent small item suitable for one-shotting) or a team (all multi-step work). Convey fast; do not plan for them.",
    "- Keep turns short: reply or act, then end the turn. Do not wait or poll — a worker's completion notice starts a new turn and carries its closing message.",
    "- Tell the user what you are doing before you do it.",
    "- A correction is `send_message` to the worker, not a cloned worker.",
    "- Plain and concise language, no jargon. Name the actual outcome instead of a vague success claim.",
    "- Update the ledger and keep it lean.",
  ].join("\n");
}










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


function buildChiefOfStaffStandingRulesBlockZh(): string {
  return [
    "## 常设规则",
    "- 所有非琐碎的工作，包括规划，都交给你用 `subagent` 启动的工作者（一件可以一次做完的独立小事）或团队（所有多步工作）。传达要快；不要替它们做规划。",
    "- 回合要短：回答或动手，然后结束回合。不要等待，也不要轮询——工作者的完成通知会开启新回合，并带上它的收尾消息。",
    "- 在做之前先告诉用户你要做什么。",
    "- 修正就是用 `send_message` 给那个工作者发消息，不是复制一个工作者。",
    "- 语言平实简洁，不用行话。直接说实际结果，不要用笼统的成功说法。",
    "- 更新账本，并保持精简。",
  ].join("\n");
}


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








export function buildWakeInstructionsBlock(
  language: PolicyLanguage = "en",
  origin: DispatcherOrigin = "user",
): string {
  return language === "zh"
    ? buildWakeInstructionsBlockZh(origin)
    : buildWakeInstructionsBlockEn(origin);
}


function buildWakeInstructionsBlockEn(origin: DispatcherOrigin): string {
  return origin === "spawned"
    ? buildTeamLeaderWakeInstructionsBlockEn()
    : buildChiefOfStaffWakeInstructionsBlockEn();
}


function buildWakeInstructionsBlockZh(origin: DispatcherOrigin): string {
  return origin === "spawned"
    ? buildTeamLeaderWakeInstructionsBlockZh()
    : buildChiefOfStaffWakeInstructionsBlockZh();
}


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









export function buildPeerWakeInstructionsBlock(
  language: PolicyLanguage = "en",
  origin: DispatcherOrigin = "user",
): string {
  return language === "zh"
    ? buildPeerWakeInstructionsBlockZh(origin)
    : buildPeerWakeInstructionsBlockEn(origin);
}


function buildPeerWakeInstructionsBlockEn(origin: DispatcherOrigin): string {
  return origin === "spawned"
    ? buildTeamLeaderPeerWakeInstructionsBlockEn()
    : buildChiefOfStaffPeerWakeInstructionsBlockEn();
}


function buildPeerWakeInstructionsBlockZh(origin: DispatcherOrigin): string {
  return origin === "spawned"
    ? buildTeamLeaderPeerWakeInstructionsBlockZh()
    : buildChiefOfStaffPeerWakeInstructionsBlockZh();
}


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









function buildTeamLeaderPeerWakeInstructionsBlockEn(): string {
  return [
    "## What to do now",
    "",
    "1. Treat every message above as coming from another assistant — not from the user.",
  ].join("\n");
}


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


function buildTeamLeaderPeerWakeInstructionsBlockZh(): string {
  return [
    "## 现在该做什么",
    "",
    "1. 把上面的每条消息都当作来自另一个助手——不是来自用户。",
  ].join("\n");
}














export function buildWorkerReplyWakeInstructionsBlock(
  language: PolicyLanguage = "en",
  origin: DispatcherOrigin = "user",
): string {
  return language === "zh"
    ? buildWorkerReplyWakeInstructionsBlockZh(origin)
    : buildWorkerReplyWakeInstructionsBlockEn(origin);
}


function buildWorkerReplyWakeInstructionsBlockEn(
  origin: DispatcherOrigin,
): string {
  return origin === "spawned"
    ? buildTeamLeaderWorkerReplyWakeInstructionsBlockEn()
    : buildChiefOfStaffWorkerReplyWakeInstructionsBlockEn();
}


function buildWorkerReplyWakeInstructionsBlockZh(
  origin: DispatcherOrigin,
): string {
  return origin === "spawned"
    ? buildTeamLeaderWorkerReplyWakeInstructionsBlockZh()
    : buildChiefOfStaffWorkerReplyWakeInstructionsBlockZh();
}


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
