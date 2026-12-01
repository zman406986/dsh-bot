# Competitors: nested summoning and per-subagent model choice

- **Question:** Which published DSH plugins let a caller (a) spawn subagents that can themselves spawn further subagents — nested summoning — and/or (b) choose the provider/model/reasoning effort for each subagent? How does `dsh-multitask-dispatcher` compare?
- **Scope:** npm registry listings, package READMEs, and published bundles as of 2026-11-30. Host baseline read from the installed `dsh` (`@deepseek-ai/dsh-subagent`, `dsh-tool-subagent`, `dsh-client-ui-settings-subagent`). No plugin was installed, executed, or copied.
- **Status:** evidence only. No build decision is recorded here.
- **Evidence marks:** **S** = source read (README plus published bundle); **R** = README or registry description only.

## Baseline: both capabilities already exist natively

- **Depth is an absolute child ceiling.** `maxDepth` defaults to 1; a child at depth 1 cannot spawn unless the spawn request raises the ceiling to at least `parentDepth + 2`. `maxActiveSubagents` (default 8) bounds the whole root tree. The child prompt is told "remaining levels 0. Do not call". **S** — installed `dsh-subagent`.
- **Stock settings expose both.** `@deepseek-ai/dsh-client-ui-settings-subagent` labels the controls "Maximum recursion depth" and "Subagent parallelism limit", and edits the routes agents may choose. **S** — installed bundle.
- **The stock route gate is opt-in and frozen.** `subagent`/`subagent_fork` accept provider/model/reasoning only when the session's route policy allows; the policy is copied at child creation. The gate lives in `dsh-tool-subagent` execute. Anything that calls `ctx.subagents.startActivation` or `ctx.agents.create` below it skips the check. **S** — installed packages.
- **Consequence.** A "nesting" plugin is usually a preset or team convention plus a `maxDepth` the *user* must raise; a "model choice" plugin is usually a default applied at `agent/created`, not a spawn-time parameter.

## Axis A — can a subagent summon further subagents?

| Package @ version | Mechanism | Depth control | Per-child model | Ev. |
|---|---|---|---|---|
| `dsh-recursive-best-of-n@1.4.0` | Preset: every internal node fans out N `subagent` calls in one message, forwards the best result upward; leaves do the work | Read per request from the user's native `maxDepth`; width solved against `maxActiveSubagents`; no knob of its own | Inherits; no route arguments | S |
| `dsh-root-planner-preset@1.6.1` | Worker preset whose own two delegation rows carry `agentPreset: root-planner-worker`, so each level re-enters the same preset (root → child → grandchild) | Native `maxDepth`; the preset documents the 2/3 settings needed | Inherits | S |
| `dsh-orchestrator-kit@0.4.0` | Four-level role pipeline: Lead → run-conductor → specialist → scout; children dispatch via `subagent_role` | Native `maxDepth`; its panel recommends ≥ 8 and can raise the setting ("Apply recommended limits") | Per-role provider/model/effort + quota-fallback routing | S |
| `dsh-plugin-subagent-director@0.9.2` | `subagent_role` tool with its own absolute `maxDepth: 3`; a child recurses only if its card's `agentPreset` grants delegation (default worker preset is leaf-like) | Own tool config (3), enforced by the native service | Per-card model binding; hard error outside `allowedModels` | S |
| `@nanmicoder/dsh-agent-teams@0.1.31` | Captain + members on a shared task DAG, mailbox, tool policies | Own `memberMaxDepth`: default **0** (no nesting); **1** permits one descendant level and counts code-tool calls too | Optional `provider`/`model`/`effort` per member | S |
| `dsh-subagent-hub@0.14.0` | Configures native depth instead of inventing one; route guards + model allowlists | Default `maxDepth=1` rejects grandchildren; nesting needs host depth ≥ 3 plus `allowedAgentPresets` | Guard only: "v2 never chooses a model" | S |
| `dsh-orchestrator@0.3.0` | Orchestration mode: main decomposes; `agent_spawn` creates persistent, continuable, mesh-capable workers | Own absolute `maxDepth: 2` for `agent_spawn` children; the README never says workers receive the spawn tool | Explicit `provider`/`model`/`maxTokens`/`effort` per spawn, strictly validated | S / R |
| `dsh-agent-tree@0.8.1` | Display only: Lead→member→grandchild lineage and live status | None; needs host `maxDepth ≥ 2` and agent-teams `memberMaxDepth 1` just to show grandchildren | Routing center writes the grandchild default into director settings, converging to the allowlist | S |
| `dsh-swarm-orchestrator@0.6.34` | Parallel role DAG, **deliberately flat**: "Task agents cannot spawn hidden sub-agents of their own" | Own `maxSubagentDepth` default 1 | Per-role pin + fallback chain + effort ladder | S |

**Flat after checking (no nesting knob found):** `@wjj865-code/dsh-orchestrator@0.46.2` (coordinator → child sessions), `@sshirkit/dsh-orchestrator@1.0.7` (staged workers, leaf supervision), `dsh-multi-model-orchestrator@0.2.2` (explicitly prevents re-decomposition), `dsh-whalepod@0.6.1` (executor depth depends on Agent Teams being enabled — undeclared), `dsh-agent-team-presets@0.3.6`, `dsh-hive-swarm@1.8.0`, `dsh-subagent-control@1.0.12` (steers existing depth-2 agents, creates none), `dsh-expert-orchestrator@2.14.3` (origin chain rejects repeated hops), `dsh-agent-team-auto-orchestrator@1.5.14` (flat 2–16 lane fan-out).

**Pattern.** True recursion is rare. One preset derives a capacity-aware tree, two presets re-enter a fixed preset per level, two plugins allow exactly one extra level, and the closest team products default to zero. Hidden grandchildren are treated as a cost/safety risk; even the one visualizer only displays them.

## Axis B — can the caller choose the child's model?

Grouped by where the decision is made and where it is enforced.

- **Defaults / UI, enforced at `agent/created` via `agent.model.select()`.** `dsh-subagent-models@0.1.5` (profile default + per-conversation chip), `dsh-subagent-plus@0.0.4` (pinned / round-robin / random / priority / team-name map; **overrides an explicit caller by default** unless `respectExplicit`), `dsh-subagent-custom@0.1.1` (classifier rewrites depth>0 children, overriding caller args). **S**
- **All spawn paths, filled only when the caller is silent.** `dsh-subagent-default-model@2.3.0` wraps `ctx.subagents.startActivation`, covering stock `subagent`, custom tools, and agent-team `spawn_teammate`, with spread and cross-provider failover. **S**
- **Own role tool that still respects the native gate.** `dsh-subagent-conductor@0.2.10` layers root-session and global defaults plus `subagent_role`; stock tools untouched. `dsh-plugin-subagent-director@0.9.2` takes explicit provider/model per delegation and rejects anything outside `allowedModels`. `dsh-submodel@0.4.2` classifies economy vs expert, rewrites args, then calls the native tool through `ctx.tools.execute`. **S**
- **Argument rewrite before the call.** `@lucagiftzek/dsh-subagent-tiering@0.1.0` picks a cheaper sibling of the parent's model and leaves explicit routes untouched. `dsh-delegate-router@0.4.5` routes Flash/Pro automatically with `/delegate` overrides, budget caps, and a ledger; explicit per-call routes win. **S**
- **Orchestration-pinned.** `dsh-orchestrator` (per worker), `dsh-orchestrator-kit` (per role + quota fallback), `dsh-swarm-orchestrator` (per role + fallback), agent-teams (per member). **S**
- **Guard, not chooser.** `dsh-subagent-hub@0.14.0` rejects routes outside its table before `subagent`/`fork`/team creation; the table is allowlist plus model-facing metadata. **S**
- **Not native subagents.** `dsh-subagent-codex-pro` / `dsh-subagent-claude-code-pro` carry model + effort per call on their own CLI/SDK tools. **R**

## Packages that cover both axes

| | Nested summoning | Per-child model |
|---|---|---|
| `dsh-orchestrator-kit@0.4.0` | 4-level role pipeline | per role + quota fallback |
| `dsh-plugin-subagent-director@0.9.2` | own cap 3, opt-in via card preset | per card / per delegation |
| `@nanmicoder/dsh-agent-teams@0.1.31` | opt-in one level | per member |
| `dsh-orchestrator@0.3.0` | cap 2; worker toolset unverified | explicit per worker |
| `dsh-subagent-hub@0.14.0` | configures native depth (needs host ≥ 3) | guard only |
| `dsh-root-planner-preset@1.6.1` | recursive preset rows | inherits |
| `dsh-recursive-best-of-n@1.4.0` | capacity-aware best-of-N tree | inherits |
| **`dsh-multitask-dispatcher`** | dispatcher→dispatcher; workers are leaves | required per spawn, returned to caller |

## Where the dispatcher differs

- **Depth is computed at spawn.** Dispatcher spawn passes `maxDepth = parentDepth + 2` (one hop for the child dispatcher, one for its workers), so a tree works under the host default of 1. Director uses a static 3; orchestrator a static 2; root-planner and recursive-best-of-n need the user's setting; hub needs host depth ≥ 3. ([ADR-0025](../adr/0025-chief-of-staff-dispatcher-mitosis.md))
- **Recursion is dispatcher-only, but leaf workers are not unique.** Workers are leaves and never address the user. Director's default worker preset is leaf-like, swarm forbids hidden agents, and multi-model-orchestrator forbids re-decomposition. The difference is that our nesting split is dispatcher mitosis, not a fixed role ladder or a preset that re-enters itself at every level.
- **Route is an input and an output.** Our spawn requires a route, reads the plugin-owned gate at spawn time, and records the resolved route. The stock gate is copied and frozen per chat; conductor, director, and hub validate against the host allowlist but do not own the decision; plus/custom/default-model mutate children at creation and can override the caller.
- **No additional bound of our own.** The only limits are host `maxDepth` per spawn and the 8-active-descendant root pool.

## Gaps this scan exposes

- **Spawn coverage:** `dsh-subagent-default-model` sits at `startActivation` and covers every spawn path, including other plugins' children. Our route gate only sees spawns our dispatcher initiates.
- **Topology:** orchestrator-kit's four-level role pipeline with quota fallback and a panel that auto-raises native limits; root-planner's recursive preset rows, per-worker workspace isolation, and structural depth/capacity errors.
- **Automation:** no automatic cheap/strong routing, failover pool, or budget cap (tiering, plus, delegate-router, free-subagents).
- **Selection:** no best-of-N comparison (recursive-best-of-n).
- **Operations:** no lineage tree panel (agent-tree), no DAG review loops or crash-recovery dashboard (swarm, teams), no per-provider token ledger (multi-model-orchestrator, delegate-router).
- **Continuity:** workers are not persistent chat peers (orchestrator's cold revive, teams' mailbox/DAG).

## Traction snapshot (2026-12-01, context only)

Stars measure repo attention, not adoption, and npm download counts include CI. This is market context; the capability ranking above rests on source evidence, not popularity.

| Repo | Stars | Last push | Downloads/mo |
|---|---:|---|---:|
| NanmiCoder/dsh-agent-teams | 3,153 | 2026-11-18 | 58,569 |
| angel291592/dsh-submodel | 38 | 2026-11-26 | 1,858 |
| SeverusZh/dsh-plugin-subagent-director | 25 | 2026-11-28 | 4,224 |
| dingminhua/dsh-subagent-default-model | 18 | 2026-11-26 | 4,392 |
| bloodarea/dsh-agent-team-presets | 17 | 2026-11-29 | 4,651 |
| mario841859784/dsh-expert-orchestrator | 15 | 2026-11-28 | 5,576 |
| linkbag/dsh-swarm-orchestrator | 14 | 2026-11-06 | 2,972 |
| zibo2025/dsh-orchestrator | 8 | 2026-09-01 | 379 |
| ccsert/dsh-subagent-hub | 6 | 2026-11-12 | 2,646 |
| Bazley13/dsh-multi-model-orchestrator | 3 | 2026-09-07 | 1,104 |
| Garybot126/dsh-subagent-models | 2 | 2026-11-09 | 2,362 |
| penguin-oo/dsh-delegate-router | 2 | 2026-09-30 | 1,410 |
| klaus-2/dsh-orchestrator-kit | 1 | 2026-11-23 | 928 |
| xiong4huo/dsh-recursive-best-of-n | 1 | 2026-11-04 | 605 |
| XiaoOu2024/dsh-root-planner-preset | 1 | 2026-10-21 | 1,631 |
| ruaruaTon/dsh-agent-tree | 1 | 2026-11-10 | 1,412 |
| YrracOwl/dsh-subagent-conductor | 1 | 2026-11-09 | 713 |
| boldandigital/dsh-free-subagents | 1 | 2026-11-16 | 2,470 |
| GeerMrc/dsh-subagent-plus | 0 | 2026-11-23 | 611 |
| lucagiftzek/dsh-subagent-tiering | 0 | 2026-11-01 | 1,210 |

**Readings.**

- Among the packages scanned here, `dsh-agent-teams` is the only widely known repo: two orders of magnitude more stars and downloads than the rest of this competitor set. The wider ecosystem is bigger — see the check below.
- Popularity does not track capability. The strongest nesting competitors are near-invisible: orchestrator-kit has 1 star, recursive-best-of-n 1, root-planner 1. Outside agent-teams, the most-starred nesting-capable plugin is director (25), and its default worker preset is a leaf.
- Activity diverges from attention. `dsh-orchestrator` is the closest on paper but last pushed 2026-09-01; `dsh-orchestrator-kit` ships actively with 1 star.

### Wider ecosystem check (2026-12-01)

The shop catalog (33,334 accepted plugins; 32,133 star records; built 2026-11-30) plus GitHub checks puts DS-Bot (`Fei-Craft/DS-Bot`, created 2026-10-07) at **9,432** stars — 9,390 in the catalog. A mirror under `Fei2411/DS-Bot` has 9,403.

- **Same magnitude, native DSH projects:** dsh-purge 13,827; dsh-market 13,814; dsh-web 10,687; treg 9,901 (a DSH wrapper around an older project, so partly inherited); DS-Bot 9,432.
- **Much larger, native:** dsh-our-free-model 91,150 (free-model giveaway, created 2026-09-24); archify 101,448 (skill bundle; the underlying skill predates its DSH packaging).
- **Larger but inherited from upstream projects:** Mole 76,667; reactive-resume 46,230; OpenViking 43,051; WeKnora 38,498; doocs/md 13,575; BrowserSkill 10,817. These are ports/wrappers; their stars measure the upstream, not DSH adoption.
- **Bot/team lane:** nothing else is close. After DS-Bot (9.4k) comes agent-teams (3.1k), then `dsh-model-route-bot` and `dscode` around 1.0k. DS-Bot was created 2026-10-07, so its 9.4k is roughly two months of growth, not a long accumulation.

So the "only widely known repo" reading is true within the nested/model competitor set but false ecosystem-wide.

## Open checks

- Does `dsh-orchestrator` hand `agent_spawn` to depth-1 workers, or only to the main agent? The `maxDepth: 2` cap suggests yes; the README does not show a worker tool list.
- `dsh-agent-team-presets` and `dsh-subagent-hub` both drifted across versions (teams preset 0.3.6 vs 1.1.1; hub router-era vs v2 allowlist). Confirm the version before reusing old write-ups.
- Stars and downloads are context only (traction snapshot above); they do not rank capability.

## Sources

- npm: [dsh-orchestrator](https://www.npmjs.com/package/dsh-orchestrator), [dsh-orchestrator-kit](https://www.npmjs.com/package/dsh-orchestrator-kit), [dsh-agent-teams](https://www.npmjs.com/package/@nanmicoder/dsh-agent-teams), [dsh-recursive-best-of-n](https://www.npmjs.com/package/dsh-recursive-best-of-n), [dsh-root-planner-preset](https://www.npmjs.com/package/dsh-root-planner-preset), [dsh-plugin-subagent-director](https://www.npmjs.com/package/dsh-plugin-subagent-director), [dsh-subagent-hub](https://www.npmjs.com/package/dsh-subagent-hub), [dsh-agent-tree](https://www.npmjs.com/package/dsh-agent-tree), [dsh-swarm-orchestrator](https://www.npmjs.com/package/dsh-swarm-orchestrator), [dsh-multi-model-orchestrator](https://www.npmjs.com/package/dsh-multi-model-orchestrator), [dsh-expert-orchestrator](https://www.npmjs.com/package/dsh-expert-orchestrator), [dsh-agent-team-presets](https://www.npmjs.com/package/dsh-agent-team-presets)
- Routing: [dsh-subagent-default-model](https://www.npmjs.com/package/dsh-subagent-default-model), [dsh-subagent-plus](https://www.npmjs.com/package/dsh-subagent-plus), [dsh-subagent-conductor](https://www.npmjs.com/package/dsh-subagent-conductor), [dsh-subagent-models](https://www.npmjs.com/package/dsh-subagent-models), [dsh-subagent-custom](https://www.npmjs.com/package/dsh-subagent-custom), [dsh-delegate-router](https://www.npmjs.com/package/dsh-delegate-router), [dsh-subagent-tiering](https://www.npmjs.com/package/@lucagiftzek/dsh-subagent-tiering), [dsh-submodel](https://www.npmjs.com/package/dsh-submodel)
- Native baseline: installed `@deepseek-ai/dsh-subagent` (depth resolution), `@deepseek-ai/dsh-tool-subagent` (route gate at execute), `@deepseek-ai/dsh-client-ui-settings-subagent` (settings card).
- Popularity: [dsh-plugin-shop-catalog 2026.1130.0](https://unpkg.com/dsh-plugin-shop-catalog@2026.1130.0/v1/index.json) (stars and plugin metadata), GitHub API and [ungh](https://ungh.cc) for spot checks.
