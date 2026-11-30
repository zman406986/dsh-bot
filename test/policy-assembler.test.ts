import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { describe, it } from "node:test";
import {
  assemblePeerWakeTurn,
  assembleSessionPolicy,
  assembleTurnReminder,
  assembleWakeTurn,
  noticeFromSettled,
  type WakeNotice,
} from "../src/core/policy/assembler.js";
import {
  DELIVER_RESULT_TOOL,
  DISPATCHER_TOOL_NAMES,
  MESSAGE_AGENT_TOOL,
  MODEL_CHOICE_TOOL,
  PEER_ROSTER_INTRO,
  POLICY_LANGUAGES,
  POLICY_SECTION_HEADINGS,
  POLICY_SECTION_HEADINGS_ZH,
  SPAWN_DISPATCHER_TOOL,
  TOOL_DESCRIPTIONS,
  TOOL_DESCRIPTIONS_ZH,
  buildDispatcherPolicySection,
  buildPeerWakeInstructionsBlock,
  buildStandingRulesBlock,
  buildWakeInstructionsBlock,
  buildWorkerReplyWakeInstructionsBlock,
  formatSummoningDispatcherHandoffLine,
  resolvePolicyLanguage,
  SUMMONING_DISPATCHER_ID_HANDOFF_LABEL,
} from "../src/core/policy/prompts.js";
import type { PeerNotice } from "../src/core/peer-types.js";
import { bindDispatcherLifecycle } from "../src/adapter/parent-agent.js";
import type { AdapterContext, AgentLike, CordisDshHost } from "../src/adapter/cordis-dsh-host.js";
import { createMultitask } from "../src/core/multitask.js";
import { emptyReportPlaceholder, REPORT_CLAMP_CHARS } from "../src/core/report-clamp.js";
import {
  formatMessageAgentDormantSteerNote,
  formatMessageAgentRefusal,
  formatMessageAgentSteerNote,
  formatSpawnDispatcherNote,
} from "../src/core/tool-results.js";
import { WAKE_CUE } from "../src/adapter/wake-copy.js";
import type { TodoItem } from "../src/core/todo-reconciler.js";

/** ADR-0018 no-verbatim identifiers. */
const FORBIDDEN_VOCAB = ["sand", "executor", "MessageSubagent", "SAND_MULTITASK_"];

/** Machinery-UI vocabulary that must never leak into model-facing narration. */
const MACHINERY_TOKENS = [
  "console",
  "subagent",
  "toolview",
  "overlay",
  "timeline",
  "progress bar",
  "streaming",
];

function todo(overrides: Partial<TodoItem> & { id: string }): TodoItem {
  return {
    sessionId: "session-1",
    title: "Task",
    status: "pending",
    streamKey: null,
    workerId: null,
    delivered: false,
    redriveAttempts: 0,
    disposition: null,
    dispositionReason: null,
    external: null,
    createdAtMs: 0,
    updatedAtMs: 0,
    ...overrides,
  };
}

function notice(overrides: Partial<WakeNotice> = {}): WakeNotice {
  return {
    workerId: "w-1",
    title: "Rewrite auth docs",
    status: "completed",
    report: "Auth docs rewritten.",
    transcriptRef: "child-1",
    ...overrides,
  };
}

/** Every model-facing copy surface the plugin ships. */
function modelFacingCopy(): string[] {
  return [
    buildDispatcherPolicySection("user"),
    buildDispatcherPolicySection("spawned"),
    ...POLICY_LANGUAGES.flatMap((language) =>
      (["user", "spawned"] as const).map((origin) =>
        [
          buildStandingRulesBlock(language, origin),
          buildWakeInstructionsBlock(language, origin),
          buildPeerWakeInstructionsBlock(language, origin),
        ].join("\n"),
      ),
    ),
    PEER_ROSTER_INTRO,
    WAKE_CUE,
    ...DISPATCHER_TOOL_NAMES.map((name) => TOOL_DESCRIPTIONS[name]),
  ];
}

/** The pinned team-leader copy (ticket 175; step 3 revised by lane C3). */
const TEAM_LEADER_STANDING_RULES_EN = [
  "## Standing rules",
  "- Chunk down tasks as much as you can, run as many lanes in parallel as you can. If any task can be run in parallel chunks, do that instead of giving to a single agent.",
  "- Keep turns short: dispatch or re-chunk, then end the turn. Do not wait or poll — a worker's completion notice starts a new turn and carries its closing message.",
  "- A correction is `send_message` to the worker, not a cloned worker. When a part is running and the direction changes, send it the new direction.",
  "- Plain and concise language, no jargon. Lead with what is now unblocked, not \"it worked\".",
  "- Update the ledger and keep it lean. It is how you see what is running, what is parked, and what still needs splitting.",
].join("\n");

const TEAM_LEADER_WAKE_EN = [
  "## What to do now",
  "",
  "1. Match each settled worker to its ledger entry (`todo_id` on the worker record). A settle closes one part, not the job.",
  "2. Re-chunk what is left. A finished part usually changes the split: decide what can run in parallel now, and dispatch it before you answer anyone.",
  "3. Report back to whoever gave the task order: your final answer is pushed to the dispatcher that summoned you automatically when you go idle, so do not resend it with `message_agent`. Use `message_agent` (to the session id on the \"Summoning dispatcher session id\" line of your handoff prompt) only for interim upward notes that the summoner needs before you are done; if the user directly ordered something from you, state the result in your reply to the user — that reply is the channel they read — and close its ledger entry with `deliver_result(todo_id=...)`.",
  "4. Report failures early instead of exhausting save attempts. If the approach looks like a dead end, report at the first sign.",
  "5. Silence is a valid outcome only when nothing changed for anyone above you.",
].join("\n");

const TEAM_LEADER_PEER_WAKE_EN = [
  "## What to do now",
  "",
  "1. Treat every message above as coming from another assistant — not from the user.",
].join("\n");

/** A peer note that is NOT a worker reply, so the peer block is selected. */
function peerNote(): PeerNotice {
  return {
    messageId: "msg-1",
    fromAgentId: "peer-session-1",
    fromName: "Peer A",
    to: { kind: "agent", agentId: "self-session" },
    conversationId: "conv-1",
    text: "How is the migration going?",
    priority: false,
    createdAtMs: 1_700_000_000_000,
  };
}

/** A worker's mid-task reply, so the worker-reply block is selected. */
function workerReplyNote(): PeerNotice {
  return {
    messageId: "msg-2",
    fromAgentId: "w-1",
    fromName: "worker reply (blocked) — Rewrite auth docs",
    to: { kind: "agent", agentId: "self-session" },
    conversationId: "conv-1",
    text: "I cannot reach the auth fixtures.",
    priority: false,
    createdAtMs: 1_700_000_000_001,
    origin: { kind: "worker-reply", workerId: "w-1", status: "blocked" },
  };
}

const countHeadings = (text: string, heading: string): number =>
  text.split(heading).length - 1;

describe("policy assembler", () => {
  it("flag OFF yields an empty policy in every origin and language", () => {
    for (const origin of ["user", "spawned"] as const) {
      for (const language of POLICY_LANGUAGES) {
        assert.equal(assembleSessionPolicy(false, origin, 2, language), "");
      }
    }
    assert.equal(assembleSessionPolicy(true).length > 0, true);
  });

  it("the dispatcher tool list is exactly the four custom verbs stock DSH lacks, in order", () => {
    // Workers, status, steering and stopping are the preset's stock
    // `subagent` / `list_agents` / `send_message` / `interrupt_agent`, so the
    // plugin registers only what the stock surface does not cover.
    assert.deepEqual([...DISPATCHER_TOOL_NAMES], [
      DELIVER_RESULT_TOOL,
      MESSAGE_AGENT_TOOL,
      MODEL_CHOICE_TOOL,
      SPAWN_DISPATCHER_TOOL,
    ]);
    const STOCK_WORKER_VERBS = [
      "subagent",
      "list_agents",
      "send_message",
      "interrupt_agent",
    ] as const;
    for (const stock of STOCK_WORKER_VERBS) {
      assert.ok(
        !(DISPATCHER_TOOL_NAMES as readonly string[]).includes(stock),
        `${stock} is the preset's, never ours to register`,
      );
    }
    for (const name of DISPATCHER_TOOL_NAMES) {
      assert.ok(TOOL_DESCRIPTIONS[name].length > 20, `thin description: ${name}`);
    }
  });

  it("the retired send_peer name is gone from every model-facing surface", () => {
    for (const text of modelFacingCopy()) {
      assert.ok(!text.includes("send_peer"), `retired tool name in: ${text.slice(0, 60)}`);
    }
  });

  it("no model-facing copy carries a forbidden identifier or machinery token", () => {
    // The machinery vocabulary (PRD §6.1: the machinery stays invisible) binds
    // the narration surfaces — wake turn, wake cue, standing/wake rules, notes.
    const narration = [
      assembleWakeTurn([notice(), notice({ workerId: "w-2", status: "error", report: "Boom." })]),
      WAKE_CUE,
      buildWakeInstructionsBlock(),
      buildStandingRulesBlock(),
      // Ticket 175: the team-leader faces are model-facing copy too, so the
      // machinery vocabulary binds them exactly as it binds the chief's.
      buildStandingRulesBlock("en", "spawned"),
      buildWakeInstructionsBlock("en", "spawned"),
      buildPeerWakeInstructionsBlock("en", "spawned"),
      formatSpawnDispatcherNote({ title: "t", dispatcherId: "disp-1" }),
      formatMessageAgentSteerNote("t"),
      formatMessageAgentDormantSteerNote("t"),
      formatMessageAgentRefusal({ reason: "unknown-target", target: "x" }),
    ];
    for (const text of [...narration, ...modelFacingCopy()]) {
      const lower = text.toLowerCase();
      for (const token of FORBIDDEN_VOCAB) {
        assert.ok(!lower.includes(token.toLowerCase()), `"${token}" in: ${text.slice(0, 60)}`);
      }
    }
    for (const text of narration) {
      // The stock tool names ARE the tool contract now (a backticked
      // `subagent` is how a dispatcher starts a worker), so identifiers are
      // removed before the machinery sweep. What must stay invisible is the
      // bare vocabulary, never the model-facing tool name.
      const lower = text.replace(/`[^`]+`/g, " ").toLowerCase();
      for (const token of MACHINERY_TOKENS) {
        assert.ok(!lower.includes(token), `machinery token "${token}" in: ${text.slice(0, 60)}`);
      }
    }
  });

  it("keeps ADR-0007: a settle completes nothing until the dispatcher delivers", () => {
    const wake = buildWakeInstructionsBlock();
    assert.ok(wake.includes("A settle does not complete anything"));
    // Closing the ledger entry is named, not left as an unspecified "mark
    // completed": zero deliver_result calls across ~330 dispatcher tool calls
    // was the observable defect this wording fixes.
    assert.ok(wake.includes("deliver_result(todo_id=...)"));
    for (const text of [assembleSessionPolicy(true), wake]) {
      assert.ok(!text.includes("user has the result"));
      assert.ok(!text.includes("user actually has the result"));
    }
    // Ticket 175: the team-leader face restates the same discipline — a
    // settle closes one part, and nothing is marked completed there.
    const leaderWake = buildWakeInstructionsBlock("en", "spawned");
    assert.ok(leaderWake.includes("A settle closes one part, not the job"));
  });

  it("the chief-of-staff blocks are byte-identical to the shipped bytes (ticket 175 sha pins)", () => {
    // Ticket 175 split three blocks into two classes each. These shas pin the
    // chief-of-staff bytes the user still reads, so any drift in that class
    // fails here.
    const SHIPPED = {
      // Re-pinned for the stock-subagent re-authoring: the standing rules now
      // name the stock `subagent` / `send_message` verbs and end the turn
      // instead of waiting, and wake step 5 retries with a stock `subagent`.
      // Peer step 4 gained the worker-vs-peer split. No other drift allowed.
      standing: "eaed5fc7001a1d202772fa4d240206c223f62dc5491efbb9acd01fb6eaa30f58",
      wake: "cb236393fcaa7c650fbdb227b68f7b59a299eb626218980c2cb45d6a080f0ff8",
      peer: "5a32dbbd241feeae78c7c930791d4ea421b5c0ada31bb7e81b27e532d28cfa2e",
    } as const;
    const sha = (text: string) =>
      createHash("sha256").update(text, "utf8").digest("hex");
    // Omitted class and explicit `user` are the same bytes.
    assert.equal(sha(buildStandingRulesBlock()), SHIPPED.standing);
    assert.equal(sha(buildStandingRulesBlock("en", "user")), SHIPPED.standing);
    assert.equal(sha(buildWakeInstructionsBlock()), SHIPPED.wake);
    assert.equal(sha(buildWakeInstructionsBlock("en", "user")), SHIPPED.wake);
    assert.equal(sha(buildPeerWakeInstructionsBlock()), SHIPPED.peer);
    assert.equal(sha(buildPeerWakeInstructionsBlock("en", "user")), SHIPPED.peer);
  });

  it("the team-leader faces carry the pinned text (ticket 175, C3 step 3)", () => {
    assert.equal(buildStandingRulesBlock("en", "spawned"), TEAM_LEADER_STANDING_RULES_EN);
    assert.equal(buildWakeInstructionsBlock("en", "spawned"), TEAM_LEADER_WAKE_EN);
    assert.equal(buildPeerWakeInstructionsBlock("en", "spawned"), TEAM_LEADER_PEER_WAKE_EN);
    // The owner's 2026-11-03 deletions must not come back.
    for (const text of [
      buildStandingRulesBlock("en", "spawned"),
      buildWakeInstructionsBlock("en", "spawned"),
    ]) {
      assert.ok(!text.includes("Tell the user what you are doing"));
      assert.ok(!text.includes("whether the user should hear about it"));
      assert.ok(!text.includes("retry as a new spawn"));
    }
  });

  it("the three blocks branch on the class and stay distinct per class", () => {
    for (const language of POLICY_LANGUAGES) {
      for (const block of [
        buildStandingRulesBlock,
        buildWakeInstructionsBlock,
        buildPeerWakeInstructionsBlock,
      ] as const) {
        assert.notEqual(block(language, "user"), block(language, "spawned"), language);
        // Both faces are H2-led and keep their section marker.
        assert.ok(block(language, "spawned").startsWith("## "), language);
      }
    }
    // Team-leader faces are SHORTER than the chief-of-staff faces: 5 vs 6
    // standing rules, 5 vs 6 wake steps, 1 vs 5 peer steps.
    const bullets = (text: string) =>
      text.split("\n").filter((line) => line.startsWith("- ")).length;
    const numbers = (text: string) =>
      text.split("\n").filter((line) => /^\d+\. /.test(line)).length;
    assert.deepEqual(
      [bullets(buildStandingRulesBlock("en", "user")), bullets(buildStandingRulesBlock("en", "spawned"))],
      [6, 5],
    );
    assert.deepEqual(
      [numbers(buildWakeInstructionsBlock("en", "user")), numbers(buildWakeInstructionsBlock("en", "spawned"))],
      [6, 5],
    );
    assert.deepEqual(
      [
        numbers(buildPeerWakeInstructionsBlock("en", "user")),
        numbers(buildPeerWakeInstructionsBlock("en", "spawned")),
      ],
      [5, 1],
    );
  });

  it("every caller-level assembler threads the class through", () => {
    // A team leader's reminder carries its rules; a user chat the others.
    assert.ok(
      assembleTurnReminder([], null, "en", "spawned").includes(
        "Chunk down tasks as much as you can",
      ),
    );
    assert.ok(
      !assembleTurnReminder([], null, "en", "user").includes(
        "Chunk down tasks as much as you can",
      ),
    );
    // Defaults stay chief of staff — the pre-175 bytes. The peer argument's
    // default is `undefined` (no roster question asked) and it is NOT the same
    // as the wake composer's explicit `null` (freshness-only line), so the
    // omitted-argument form is pinned against `undefined`, not `null`.
    assert.equal(assembleTurnReminder([]), assembleTurnReminder([], undefined, "en", "user"));

    assert.ok(
      assembleWakeTurn([notice()], "en", "spawned").includes("Re-chunk what is left"),
    );
    assert.ok(
      !assembleWakeTurn([notice()], "en", "user").includes("Re-chunk what is left"),
    );
    assert.equal(assembleWakeTurn([notice()]), assembleWakeTurn([notice()], "en", "user"));

    assert.ok(
      assemblePeerWakeTurn([peerNote()], "en", "spawned").includes(
        "Treat every message above as coming from another assistant",
      ),
    );
    assert.ok(
      !assemblePeerWakeTurn([peerNote()], "en", "spawned").includes(
        "never the user-facing send",
      ),
      "the leader's peer face keeps only the provenance rule",
    );
    assert.equal(
      assemblePeerWakeTurn([peerNote()]),
      assemblePeerWakeTurn([peerNote()], "en", "user"),
    );
  });

  it("the user-started policy is byte-identical to the shipped bytes (ticket 141 sha pin)", () => {
    // Re-pinned per ticket: 151, 166, 170, 2026-11-02's chief-of-staff
    // rewrite, then the stock-subagent re-authoring (the stock `subagent` /
    // `list_agents` / `send_message` / `interrupt_agent` rules), then the
    // model-choice lock rule, then the top-level `/model-choice` human command
    // and the one-team rule, then the per-route unlock copy (all-models mode vs
    // a listed route set), then the host-route rejection wording. Any OTHER
    // drift still fails here.
    const SHIPPED_SHA256 =
      "6e260c2d1f7378efee4faf4d974df710ee704389d19dbb0b0b11eb59e7d65ced";
    const text = buildDispatcherPolicySection("user");
    assert.equal(createHash("sha256").update(text, "utf8").digest("hex"), SHIPPED_SHA256);
    // The generation argument can never reach either class.
    for (const origin of ["user", "spawned"] as const) {
      assert.equal(buildDispatcherPolicySection(origin, 7), buildDispatcherPolicySection(origin, 2));
    }
    assert.ok(!text.toLowerCase().includes("generation"));
  });

  it("the two dispatcher classes are distinct and both H1-led", () => {
    const user = buildDispatcherPolicySection("user");
    const spawned = buildDispatcherPolicySection("spawned");
    assert.notEqual(user, spawned);
    assert.ok(user.startsWith("# ") && spawned.startsWith("# "));
    // The shared doctrine stays in the standing rules, not in either class.
    const rules = buildStandingRulesBlock();
    assert.ok(rules.includes("end the turn"));
    assert.ok(rules.includes("Do not wait or poll"));
    // The stock worker verbs are named; the retired custom wait verb is not.
    assert.ok(rules.includes("send_message"));
    assert.ok(rules.includes("subagent"));
    assert.ok(!rules.includes("await_agent"));
  });

  it("the no-summon rule is stated to the team leader only (ticket 176)", () => {
    // Owner ruling 2026-11-03: a summoned dispatcher may not summon further
    // dispatchers. The tool surface withholds the verb (pinned in
    // `test/spawn-dispatcher-activation.test.ts`) and the host refuses the
    // call (pinned in `test/spawn-dispatcher-host.test.ts`); this is the third
    // layer — the leader is TOLD the rule, so it does not spend a turn
    // discovering the tool is missing.
    const spawned = buildDispatcherPolicySection("spawned");
    assert.ok(spawned.includes("You do not spawn other dispatchers."));
    assert.ok(
      spawned.includes("report back to the dispatcher that summoned you"),
    );
    // The chief of staff may summon, so it must never carry the same rule.
    assert.ok(!buildDispatcherPolicySection("user").includes("You do not spawn other dispatchers."));
  });

  it("renders the ledger with the (empty) marker and one line per todo", () => {
    const empty = assembleTurnReminder([]);
    assert.ok(empty.includes("## Ledger") && empty.includes("(empty)"));
    assert.ok(empty.includes("## Standing rules"));

    const filled = assembleTurnReminder([
      todo({ id: "t-1", title: "Summarize RFCs", status: "in_progress" }),
      todo({ id: "t-2", title: "Changelog stub", status: "pending" }),
    ]);
    assert.ok(filled.includes("- t-1 · in_progress · Summarize RFCs"));
    assert.ok(filled.includes("- t-2 · pending · Changelog stub"));
    assert.ok(!filled.includes("(empty)"));
  });

  it("wake turn: sections in order, report clamped, statuses honest", () => {
    const plain = assembleWakeTurn([notice()]);
    assert.ok(
      plain.indexOf("## Settled workers") < plain.indexOf("## What to do now"),
      "sections out of order",
    );
    assert.ok(plain.includes("Silence is a valid"));

    const long = assembleWakeTurn([notice({ report: "R".repeat(REPORT_CLAMP_CHARS + 500) })]);
    assert.ok(long.includes("report truncated"));
    assert.ok(long.includes("Full transcript: child-1"), "transcript pointer attaches");

    assert.ok(assembleWakeTurn([notice({ report: "" })]).includes(emptyReportPlaceholder()));
    assert.ok(assembleWakeTurn([notice({ status: "error", report: "boom" })]).includes("Worker failed:"));

    // An aborted worker never reads as a completed deliverable. A settle with
    // no text keeps the bookkeeping placeholder; a partial report is kept but
    // explicitly labelled as partial (report-clamp's 2026-11-07 status-aware
    // change — discarding real findings would leave the dispatcher nothing to
    // report).
    const aborted = assembleWakeTurn([notice({ status: "aborted", report: "secret work product" })]);
    assert.ok(aborted.includes("Worker stopped before completion. Partial report:"));
    assert.ok(aborted.includes("secret work product"));
    assert.ok(!aborted.includes(emptyReportPlaceholder()));
    const abortedEmpty = assembleWakeTurn([notice({ status: "aborted", report: "" })]);
    assert.ok(abortedEmpty.includes("Stopped before completion"));
    assert.ok(abortedEmpty.includes("No report"));
  });

  it("wake turn: a re-presented result gets its own block, not a first-time settle", () => {
    const represented = {
      todoId: "t-1",
      workerId: "w-1",
      title: "Rewrite auth docs",
      status: "completed" as const,
      report: "Auth docs rewritten.",
      transcriptRef: "child-1",
    };
    const text = assembleWakeTurn([], "en", "user", [represented]);
    const heading = "## Re-presented — already shown, not yet delivered";
    assert.ok(text.includes(heading), "the distinct block is present");
    assert.ok(text.includes("Auth docs rewritten."), "the real report rides the block");
    assert.ok(!text.includes(emptyReportPlaceholder()));

    const zh = assembleWakeTurn([], "zh", "user", [represented]);
    assert.ok(zh.includes("## 再次呈现——已经展示过，尚未送达"));
    assert.ok(!zh.includes(heading), "the EN heading never leaks into ZH");

    const errored = assembleWakeTurn([], "en", "user", [
      { ...represented, status: "error" as const, report: "npm test failed" },
    ]);
    assert.ok(errored.includes("Worker failed:"), "errors keep their status label");
  });

  it("maps a settled worker notice onto the wake row", () => {
    assert.deepEqual(
      noticeFromSettled(
        { workerId: "w-2", status: "completed", title: "Changelog", resultText: "Drafted." },
        "child-2",
      ),
      { workerId: "w-2", title: "Changelog", status: "completed", report: "Drafted.", transcriptRef: "child-2" },
    );
  });

  it("the surviving tool notes stay narration-shaped and name the channel", () => {
    const note = formatSpawnDispatcherNote({
      title: "Own the login bug",
      dispatcherId: "disp-2",
    });
    assert.ok(note.includes("peer dispatcher"), note);
    assert.ok(note.includes("Message it with message_agent"), note);
    assert.ok(note.includes("Do not wait or poll"), note);
    assert.ok(formatMessageAgentSteerNote("x").includes("no restart"));
    assert.ok(formatMessageAgentDormantSteerNote("x").includes("dormant"));
    assert.ok(
      formatMessageAgentRefusal({ reason: "not-running", target: "w-1" }).includes(
        "NOT delivered",
      ),
    );
    assert.ok(TOOL_DESCRIPTIONS[MESSAGE_AGENT_TOOL].includes("send_message"));
  });
});

describe("dispatcher copy — surface truth and class-aware wakes", () => {
  it("spawn_dispatcher describes a team-leader dispatcher that cannot summon", () => {
    const description = TOOL_DESCRIPTIONS[SPAWN_DISPATCHER_TOOL];
    assert.ok(description.includes("team-leader dispatcher"), description);
    assert.ok(description.includes("own workers, ledger, inbox and user"), description);
    assert.ok(description.includes("cannot summon further dispatchers"), description);
    assert.ok(!description.includes("same dispatcher tools and policy"), description);
    assert.ok(!description.includes("your tools and policy"), description);
    // The ZH face makes the same two claims.
    assert.ok(TOOL_DESCRIPTIONS_ZH[SPAWN_DISPATCHER_TOOL].includes("团队负责人"));
    assert.ok(TOOL_DESCRIPTIONS_ZH[SPAWN_DISPATCHER_TOOL].includes("不能再次召唤"));
    // The result note makes the same promise as the tool description.
    const note = formatSpawnDispatcherNote({
      title: "Own the login bug",
      dispatcherId: "disp-2",
    });
    assert.ok(note.includes("team-leader dispatcher"), note);
    assert.ok(note.includes("cannot summon further dispatchers"), note);
    assert.ok(!note.includes("same dispatcher tools and policy"), note);
  });

  it("the spawn_dispatcher description teaches the optional model arguments (ticket 285)", () => {
    // The schema is the contract; the description is where the model learns
    // the option exists (PLAN §3.1). No policy bullet is added for it.
    // `spawn_worker` is retired, so the summon is the only spawn result left.
    assert.ok(
      TOOL_DESCRIPTIONS[SPAWN_DISPATCHER_TOOL].includes("model"),
      "spawn_dispatcher description never mentions model",
    );
    assert.ok(
      TOOL_DESCRIPTIONS[SPAWN_DISPATCHER_TOOL].includes("worker_model"),
      "spawn_dispatcher description never mentions worker_model",
    );
    // The ZH face names the same two keys; argument names stay ASCII.
    assert.ok(
      TOOL_DESCRIPTIONS_ZH[SPAWN_DISPATCHER_TOOL].includes("model"),
      "ZH spawn_dispatcher description never mentions model",
    );
    assert.ok(
      TOOL_DESCRIPTIONS_ZH[SPAWN_DISPATCHER_TOOL].includes("worker_model"),
      "ZH spawn_dispatcher description never mentions worker_model",
    );
  });

  it("the model_choice description teaches the optional routes array and the all mode", () => {
    // Per-route unlock: the tool copy must name the optional routes array, the
    // all-models mode (live over the profile, not a frozen list), the empty
    // array error, and the existing-chat freeze.
    const description = TOOL_DESCRIPTIONS[MODEL_CHOICE_TOOL];
    assert.ok(description.includes("optional routes array"), description);
    assert.ok(description.includes("all models on the profile"), description);
    assert.ok(
      description.includes("kept in sync as the profile changes"),
      description,
    );
    assert.ok(description.includes("an empty array is an error"), description);
    assert.ok(
      description.includes(
        "an existing chat cannot gain a route unlocked after it was created",
      ),
      description,
    );
    assert.ok(
      description.includes("marks whether all is active or which routes are unlocked"),
      description,
    );
    const zh = TOOL_DESCRIPTIONS_ZH[MODEL_CHOICE_TOOL];
    assert.ok(zh.includes("routes"), zh);
    assert.ok(zh.includes("所有模型"), zh);
    assert.ok(zh.includes("空数组会报错"), zh);
    assert.ok(zh.includes("已有对话不能获得创建之后才解锁的路由"), zh);
  });

  it("both dispatcher classes state the model-choice and one-team rules", () => {
    // The provider/model/reasoning choice is inherited unless that route is
    // unlocked; no delegated work carries these args by default. Unlock is
    // either all-models mode (a live mode over the profile, not a frozen list)
    // or a listed set of routes. The human command is the top-level
    // `/model-choice`; the plugin has no subcommands. The one-team rule keeps
    // a single-team job on `subagent`.
    const inherited =
      "By default use only the inherited provider, model, and reasoning level.";
    const noPassing =
      "Do not pass `provider`, `model`, or `reasoning_effort` to delegated work unless that route is unlocked.";
    const oneTeam =
      "If the job only needs one team, do not spawn a dispatcher. Start the workers yourself with the stock `subagent` tool.";
    for (const origin of ["user", "spawned"] as const) {
      const policy = buildDispatcherPolicySection(origin);
      assert.ok(policy.includes(inherited), `${origin}: model inheritance rule missing`);
      assert.ok(policy.includes(noPassing), `${origin}: model-argument lock missing`);
      assert.ok(
        policy.includes("`model_choice` action `unlock` with an optional `routes` array"),
        `${origin}: model_choice unlock routes missing`,
      );
      assert.ok(
        policy.includes(
          "omit it to unlock all models on the profile (a mode that follows the profile as it changes); an empty array is an error",
        ),
        `${origin}: all-models mode or empty-array error missing`,
      );
      assert.ok(
        policy.includes(
          "bare `/model-choice unlock` does the same, and an explicitly empty list is an error",
        ),
        `${origin}: human bare-unlock or empty-list error missing`,
      );
      for (const command of ["unlock", "lock", "status"]) {
        assert.ok(
          policy.includes(`/model-choice ${command}`),
          `${origin}: human /model-choice ${command} missing`,
        );
      }
      assert.ok(
        policy.includes("`provider/model`, separated by spaces or commas"),
        `${origin}: route syntax missing`,
      );
      assert.ok(
        policy.includes(
          "An existing chat cannot gain a route unlocked after it was created; new chats can.",
        ),
        `${origin}: frozen-existing-chat rule missing`,
      );
      assert.ok(
        policy.includes(
          "rejected by the host as not allowed for this session",
        ),
        `${origin}: outside-route rejection missing`,
      );
      assert.ok(
        policy.includes(
          "`model_choice` action `lock` and `/model-choice lock` close every route.",
        ),
        `${origin}: lock-everything rule missing`,
      );
      assert.ok(
        policy.includes("mark whether all is active or which routes are unlocked"),
        `${origin}: unlocked-route reporting missing`,
      );
      assert.ok(!policy.includes("/dsh-bot"), `${origin}: retired plugin command returned`);
      assert.ok(
        policy.includes(
          "`list` also shows every model available on this profile, derived from the active profile",
        ),
        `${origin}: model list guidance missing`,
      );
      assert.ok(policy.includes(oneTeam), `${origin}: one-team rule missing`);
    }
  });

  it("the team-leader wake names the automatic push, keeping message_agent interim-only", () => {
    // Defect fix (lane C3): the final answer reaches the summoner without the
    // leader calling `message_agent`; that verb is for interim upward notes.
    const en = buildWakeInstructionsBlock("en", "spawned");
    assert.ok(
      en.includes(
        "your final answer is pushed to the dispatcher that summoned you automatically when you go idle",
      ),
      en,
    );
    assert.ok(en.includes("do not resend it with `message_agent`"), en);
    assert.ok(en.includes("only for interim upward notes"), en);

    const zh = buildWakeInstructionsBlock("zh", "spawned");
    assert.ok(
      zh.includes("最终答复会自动推送给召唤你的那个调度器"),
      zh,
    );
    assert.ok(zh.includes("不要再用 `message_agent` 重发一遍"), zh);
    assert.ok(zh.includes("只用于在你做完之前"), zh);

    // The chief-of-staff faces are untouched by this leader-only rule.
    assert.ok(!buildWakeInstructionsBlock("en", "user").includes("automatically when you go idle"));
    assert.ok(!buildWakeInstructionsBlock("zh", "user").includes("自动推送"));
  });

  it("the team leader is told where the summoner id comes from", () => {
    assert.equal(
      formatSummoningDispatcherHandoffLine("disp-1"),
      `${SUMMONING_DISPATCHER_ID_HANDOFF_LABEL}: disp-1`,
    );
    const wake = buildWakeInstructionsBlock("en", "spawned");
    assert.ok(wake.includes(SUMMONING_DISPATCHER_ID_HANDOFF_LABEL), wake);
    assert.ok(wake.includes("handoff prompt"), wake);
    assert.ok(!wake.includes("your parent agent"), wake);
    assert.ok(!wake.includes("to your parent agent"), wake);
    const policy = buildDispatcherPolicySection("spawned");
    assert.ok(policy.includes("handoff prompt"), policy);
  });

  // DELETED with the `steer_worker` handler: its description and ZH face were
  // the only surface that said a dormant worker is resumed. Steering is the
  // preset's stock `send_message` now, whose description is not ours to pin;
  // the dormant-resume behaviour itself stays covered where the adapter
  // handles it.

  it("the re-authored delivery copy no longer echoes the reference phrasing", () => {
    for (const text of [
      TOOL_DESCRIPTIONS[DELIVER_RESULT_TOOL],
      buildStandingRulesBlock("en", "user"),
      buildWakeInstructionsBlock("en", "user"),
      buildWakeInstructionsBlock("en", "spawned"),
    ]) {
      assert.ok(!text.toLowerCase().includes("concrete thing"), text);
    }
    assert.ok(!buildWakeInstructionsBlock("en", "user").includes("it worked"));
  });

  it("the team-leader policy calls workers workers, not subagents (the tool name is fine)", () => {
    for (const language of POLICY_LANGUAGES) {
      const policy = buildDispatcherPolicySection("spawned", 2, language);
      // `subagent` is the stock spawn TOOL now, so it may appear backticked;
      // what must never come back is the retired machinery NOUN for a worker.
      const withoutIdentifiers = policy.replace(/`[^`]+`/g, " ");
      assert.ok(!withoutIdentifiers.toLowerCase().includes("subagent"), language);
    }
    assert.ok(buildDispatcherPolicySection("spawned").includes("worker"));
  });

  it("the peer wake renders its 'What to do now' heading exactly once", () => {
    assert.equal(
      countHeadings(assemblePeerWakeTurn([peerNote()]), "## What to do now"),
      1,
    );
    assert.equal(
      countHeadings(
        assemblePeerWakeTurn([peerNote()], "en", "spawned"),
        "## What to do now",
      ),
      1,
    );
    assert.equal(
      countHeadings(
        assemblePeerWakeTurn([workerReplyNote()], "en", "user"),
        "## What to do now",
      ),
      1,
    );
  });

  it("the peer wake omits the parenthetical when the sender name is its id", () => {
    const text = assemblePeerWakeTurn([{ ...peerNote(), fromName: "peer-session-1" }]);
    assert.ok(text.includes("### peer-session-1\n"), text);
    assert.ok(!text.includes("peer-session-1 (peer-session-1)"), text);
    // A real display name still keeps its address visible.
    const named = assemblePeerWakeTurn([peerNote()]);
    assert.ok(named.includes("### Peer A (peer-session-1)"), named);
  });

  it("worker-reply wakes use the team-leader variant: report upward, not to the user", () => {
    const user = buildWorkerReplyWakeInstructionsBlock("en", "user");
    assert.ok(user.includes("Tell the user when it changes"), "chief bytes preserved");
    assert.ok(!user.includes("report it upward"));

    const leader = buildWorkerReplyWakeInstructionsBlock("en", "spawned");
    assert.ok(leader.includes("report it upward"), leader);
    assert.ok(leader.includes(SUMMONING_DISPATCHER_ID_HANDOFF_LABEL), leader);
    assert.ok(!leader.includes("Tell the user when it changes"), leader);

    // The assembler threads the class into the block it selects.
    const wake = assemblePeerWakeTurn([workerReplyNote()], "en", "spawned");
    assert.ok(wake.includes("report it upward"), wake);
    assert.ok(!wake.includes("Tell the user when it changes"), wake);
    assert.equal(
      assemblePeerWakeTurn([workerReplyNote()]),
      assemblePeerWakeTurn([workerReplyNote()], "en", "user"),
    );
  });
});

describe("ticket 175 — the class is recorded per session", () => {
  /**
   * Minimal lifecycle harness. The full activation harness lives in
   * `test/adapter-policy-inject.test.ts`, which this lane does not own; what
   * R1 needs here is only the map's behaviour — set at activation, readable
   * while live, cleared at deactivation, null for a dormant session.
   */
  function harness() {
    const listeners = new Map<string, Array<(payload: never) => void>>();
    const ctx = {
      on(name: string, cb: (payload: never) => void) {
        const list = listeners.get(name) ?? [];
        list.push(cb);
        listeners.set(name, list);
        return () => {
          listeners.set(
            name,
            (listeners.get(name) ?? []).filter((entry) => entry !== cb),
          );
        };
      },
      emit(name: string, payload: unknown) {
        for (const cb of [...(listeners.get(name) ?? [])]) cb(payload as never);
      },
      subagents: { startActivation: async () => ({ childId: "x", dispose: async () => {} }) },
      agents: { get: () => undefined },
      jobs: { list: () => [] },
    } as unknown as AdapterContext;
    const host = {
      bindParent() {},
      unbindParent() {},
      workerIdOf: () => undefined,
      peerToolActivity: () => null,
      emitStepBoundary() {},
      hasParent: () => false,
      parentAgentOf: () => undefined,
      listLiveJobs: () => [],
      onWorkerSettled() {},
      onStepBoundary() {},
      onAccessRequest() {},
      async requestDispatcherWakeup() {},
      async spawnWorker() {
        return "stub-worker";
      },
      async interruptWorker() {},
      async sendMessage() {},
      dispose() {},
    } as unknown as CordisDshHost;
    const multitask = createMultitask(host);
    return { ctx, host, multitask };
  }

  function agent(sessionId: string) {
    const injected: unknown[] = [];
    return {
      session: { id: sessionId, header: { parentSession: null, delegationDepth: 0 } },
      injected,
      inject(message: unknown) {
        injected.push(message);
      },
      followup() {},
    } as unknown as AgentLike & { injected: unknown[] };
  }

  it("answers the live class, and null for a dormant or never-activated session", () => {
    const { ctx, host, multitask } = harness();
    const lifecycle = bindDispatcherLifecycle(ctx, host, multitask);

    assert.equal(lifecycle.dispatcherOrigin("never-seen"), null);

    const chief = agent("chat-user");
    const leader = agent("chat-leader");
    assert.deepEqual(lifecycle.activate(chief), { ok: true });
    assert.deepEqual(lifecycle.activate(leader, { origin: "spawned" }), { ok: true });

    assert.equal(lifecycle.dispatcherOrigin("chat-user"), "user");
    assert.equal(lifecycle.dispatcherOrigin("chat-leader"), "spawned");
  });

  it("drops the class at deactivation so a re-activation cannot inherit it", () => {
    const { ctx, host, multitask } = harness();
    const lifecycle = bindDispatcherLifecycle(ctx, host, multitask);

    const leader = agent("chat-1");
    lifecycle.activate(leader, { origin: "spawned" });
    assert.equal(lifecycle.dispatcherOrigin("chat-1"), "spawned");

    lifecycle.deactivate("chat-1");
    assert.equal(lifecycle.dispatcherOrigin("chat-1"), null);

    // The same session id activated later as a user chat: the class is the
    // NEW activation's, not the stale one's.
    const again = agent("chat-1");
    assert.deepEqual(lifecycle.activate(again), { ok: true });
    assert.equal(lifecycle.dispatcherOrigin("chat-1"), "user");
  });

  it("unbind clears every recorded class", () => {
    const { ctx, host, multitask } = harness();
    const lifecycle = bindDispatcherLifecycle(ctx, host, multitask);
    lifecycle.activate(agent("a"), { origin: "spawned" });
    lifecycle.activate(agent("b"));
    lifecycle.unbind();
    assert.equal(lifecycle.dispatcherOrigin("a"), null);
    assert.equal(lifecycle.dispatcherOrigin("b"), null);
  });
});

describe("policy language selection", () => {
  it("only the exact shipped id selects ZH; everything else fails closed to EN", () => {
    assert.equal(resolvePolicyLanguage("zh"), "zh");
    for (const other of ["en", "zh-CN", "ZH", "zh_CN", "ja", "", null, undefined, 0, 1, true, {}, []]) {
      assert.equal(resolvePolicyLanguage(other), "en", `not EN: ${String(other)}`);
    }
    assert.deepEqual([...POLICY_LANGUAGES], ["zh", "en"]);
  });

  it("the EN face is byte-stable: neither the language nor the origin moves it", () => {
    const byDefault = buildDispatcherPolicySection();
    assert.equal(buildDispatcherPolicySection("user", 2, "en"), byDefault);
    assert.equal(buildDispatcherPolicySection("user", 7, "en"), byDefault);
    assert.equal(
      assembleSessionPolicy(true, "user", 2, resolvePolicyLanguage("ja")),
      byDefault,
    );
  });
});

describe("policy ZH face — structure, not prose", () => {
  it("each class keeps the ZH headings, in order, and they never leak into EN", () => {
    for (const origin of ["user", "spawned"] as const) {
      const zh = buildDispatcherPolicySection(origin, 2, "zh");
      let last = -1;
      for (const heading of POLICY_SECTION_HEADINGS_ZH) {
        const at = zh.indexOf(heading);
        assert.ok(at > last, `${origin}: ZH heading missing or out of order: ${heading}`);
        last = at;
      }
    }
    assert.equal(
      POLICY_SECTION_HEADINGS.some((heading) => POLICY_SECTION_HEADINGS_ZH.includes(heading as never)),
      false,
    );
  });

  it("ZH mirrors the EN line shape: same lines, same bullets, headings aligned", () => {
    // The two classes have different bullet counts (chief of staff 7, team
    // leader 11 after the model-choice lock rule and the one-team rule joined
    // the stock-subagent rules and the owner's 2026-11-03 rewrite), so the pin
    // is per class.
    const bullets: Record<"user" | "spawned", number> = { user: 7, spawned: 11 };
    for (const origin of ["user", "spawned"] as const) {
      const en = buildDispatcherPolicySection(origin, 2, "en").split("\n");
      const zh = buildDispatcherPolicySection(origin, 2, "zh").split("\n");
      assert.ok(
        zh.join("\n").includes(
          "默认只使用继承来的 `provider`、`model` 和推理等级。",
        ),
        `${origin}: ZH inherited-only rule missing`,
      );
      assert.equal(zh.length, en.length, `${origin}: line count differs`);
      const countBullets = (lines: string[]) => lines.filter((l) => l.startsWith("- ")).length;
      assert.equal(countBullets(zh), countBullets(en), `${origin}: bullet count differs`);
      assert.equal(countBullets(en), bullets[origin], `${origin}: bullet count drifted`);
      en.forEach((line, index) => {
        if (line === "") assert.equal(zh[index], "", `${origin}: blank line ${index} moved`);
        if (line.startsWith("#")) assert.ok(zh[index]?.startsWith("#"), `${origin}: heading ${index} missing in ZH`);
      });
    }
  });

  it("ZH keeps the literal ASCII tool identifiers and names the stock verbs", () => {
    const zh = buildDispatcherPolicySection("user", 2, "zh");
    assert.ok(zh.includes(`${SPAWN_DISPATCHER_TOOL}`));
    // The team-leader faces name the stock worker verbs and never the summon
    // verb; the retired scheduling block that carried `check_workers` stays
    // gone.
    for (const language of ["en", "zh"] as const) {
      const leader =
        buildDispatcherPolicySection("spawned", 2, language) +
        "\n" +
        buildStandingRulesBlock(language, "spawned");
      for (const stock of [
        "subagent",
        "list_agents",
        "send_message",
        "interrupt_agent",
      ]) {
        assert.ok(
          leader.includes(`${stock}`),
          `${language}: team-leader face never names ${stock}`,
        );
      }
      assert.ok(
        !leader.includes(`${SPAWN_DISPATCHER_TOOL}`),
        `${language}: team-leader face names the summon verb`,
      );
    }
    const zhRules = buildStandingRulesBlock("zh");
    assert.ok(zhRules.includes("不要等待"));
    assert.ok(zhRules.includes("轮询"));
  });

  it("ZH carries no untranslated EN words and no forbidden identifier", () => {
    for (const origin of ["user", "spawned"] as const) {
      const zh = buildDispatcherPolicySection(origin, 3, "zh");
      // Ticket 287 F3 quotes the fixed English handoff label in the ZH face;
      // that label is intentional, so it is not an untranslated fragment.
      const withoutLabel = zh.replaceAll("“Summoning dispatcher session id”", " ");
      const withoutIdentifiers = withoutLabel.replace(/`[^`]+`/g, " ");
      assert.deepEqual([...withoutIdentifiers.matchAll(/[A-Za-z]{3,}/g)].map((m) => m[0]), [], origin);
      for (const heading of POLICY_SECTION_HEADINGS) assert.ok(!zh.includes(heading), origin);
      const lower = zh.toLowerCase();
      for (const term of FORBIDDEN_VOCAB) assert.ok(!lower.includes(term.toLowerCase()), term);
    }
  });

  it("no CJK reaches any EN face", () => {
    for (const origin of ["user", "spawned"] as const) {
      assert.doesNotMatch(buildDispatcherPolicySection(origin), /[\u3400-\u9fff]/, origin);
    }
  });

  it("the two ZH classes differ and state no generation number", () => {
    const user = buildDispatcherPolicySection("user", 2, "zh");
    const spawned = buildDispatcherPolicySection("spawned", 2, "zh");
    assert.notEqual(user, spawned);
    for (const zh of [user, spawned]) {
      assert.ok(!/第 *\d+ *代/.test(zh), "a generation number reached the face");
      assert.equal(buildDispatcherPolicySection("user", 9, "zh"), user);
    }
  });
});
