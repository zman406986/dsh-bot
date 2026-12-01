/**
 * Peer messages that reach the dispatcher while it cannot take them — it is
 * mid-turn, or its wake was delivered but not yet drained — come back as ONE
 * turn: every message aboard, in arrival order, each under its sender's name.
 *
 * Each test drives a shipped seam (the wake bus, the core, the wake-text
 * composer) with a fake host; none inspect private state. The last one covers
 * the other direction — a correction steered into a running worker is
 * last-wins and never restarts it.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { FakeDshHost } from "../src/core/fake-host.js";
import { createMultitask, DORMANT_WAKE_IN_FLIGHT_TTL_MS } from "../src/core/multitask.js";
import { toPeerNotice, type PeerEnvelope } from "../src/core/peer-types.js";
import { wrapParentCorrection } from "../src/core/steer-queue.js";
import { createWakeBus, type WakeEvent } from "../src/core/wake-bus.js";
import { composeWakeText } from "../src/plugin.js";

const SESSION = "dispatcher-1";

/** A plain peer message, numbered so arrival order shows up in the text. */
function envelope(n: number): PeerEnvelope {
  return {
    messageId: `m-${n}`,
    fromAgentId: `peer-${n}`,
    fromName: `Peer ${n}`,
    to: { kind: "agent", agentId: SESSION },
    conversationId: "c-1",
    text: `message number ${n}`,
    priority: false,
    createdAtMs: 1000 + n,
  };
}

function notice(n: number) {
  return toPeerNotice(envelope(n), false);
}

/** The order the numbered bodies appear in, first to last. */
function arrivalOrder(text: string): number[] {
  return [...text.matchAll(/message number (\d+)/g)].map((m) => Number(m[1]));
}

/** The peer texts aboard a wake, in wake order. */
function texts(wake: WakeEvent): string[] | undefined {
  return wake.peerMessages?.map((m) => m.text);
}

/** A wake bus whose host-side delivery is a plain spy that always succeeds. */
function spyBus() {
  const deliveries: Array<string | undefined> = [];
  const bus = createWakeBus({
    onDeliver: (_sessionId, origin) => {
      deliveries.push(origin?.senderSessionId);
    },
  });
  return { bus, deliveries };
}

test("peer messages queued during a turn leave as one wake, in arrival order", () => {
  const { bus, deliveries } = spyBus();
  bus.noteTurnStarted(SESSION);
  bus.enqueuePeer({ sessionId: SESSION, notice: notice(1), effectivePriority: false });
  bus.enqueuePeer({ sessionId: SESSION, notice: notice(2), effectivePriority: false });
  bus.enqueuePeer({ sessionId: SESSION, notice: notice(3), effectivePriority: false });
  // Mid-turn nothing is handed to the host and nothing can be drained.
  assert.deepEqual(deliveries, []);
  assert.equal(bus.drain(SESSION), undefined);

  bus.noteTurnEnded(SESSION);

  // The host is asked for exactly one wake, attributed to the opening sender.
  assert.deepEqual(deliveries, ["peer-1"]);
  const wake = bus.drain(SESSION);
  assert.ok(wake);
  assert.equal(wake.source, "peer");
  assert.deepEqual(texts(wake), [
    "message number 1",
    "message number 2",
    "message number 3",
  ]);
  assert.equal(wake.messageOrigin?.senderSessionId, "peer-1");
  // Nothing is left for a second turn.
  assert.equal(bus.drain(SESSION), undefined);
});

test("peer messages arriving after a delivered-but-undrained wake join that same wake", () => {
  const { bus, deliveries } = spyBus();
  // Idle: the first message is handed to the host at once — but the
  // dispatcher has not taken it yet (the "dead dispatcher" window).
  bus.enqueuePeer({ sessionId: SESSION, notice: notice(1), effectivePriority: false });
  assert.deepEqual(deliveries, ["peer-1"]);

  // Two more arrive before the first is drained.
  bus.enqueuePeer({ sessionId: SESSION, notice: notice(2), effectivePriority: false });
  bus.enqueuePeer({ sessionId: SESSION, notice: notice(3), effectivePriority: false });

  // One wake only: no second delivery, all three aboard, in order.
  assert.deepEqual(deliveries, ["peer-1"]);
  const wake = bus.drain(SESSION);
  assert.ok(wake);
  assert.deepEqual(texts(wake), [
    "message number 1",
    "message number 2",
    "message number 3",
  ]);
  assert.equal(bus.drain(SESSION), undefined, "no second turn");
});

test("the composed wake turn carries every queued message under its sender, once", () => {
  const host = new FakeDshHost();
  const core = createMultitask(host, {});
  // The dispatcher is mid-turn: three sends are accepted, none can open a turn.
  core.wakeBus.noteTurnStarted(SESSION);
  for (const n of [1, 2, 3]) {
    assert.equal(core.sendPeer(SESSION, envelope(n)).ok, true);
  }
  assert.deepEqual(host.wakeCalls, []);

  core.wakeBus.noteTurnEnded(SESSION);
  // Exactly one wake request reaches the host, attributed to the first sender.
  assert.deepEqual(host.wakeCalls, [SESSION]);
  assert.equal(host.wakeOrigins[0]?.origin?.senderSessionId, "peer-1");

  // The turn the host opens: all three, each under its sender, in arrival order.
  const turn = composeWakeText(core, SESSION);
  assert.ok(turn !== null);
  assert.match(turn, /not from the user/);
  assert.deepEqual(arrivalOrder(turn), [1, 2, 3]);
  const headings = ["### Peer 1 (peer-1)", "### Peer 2 (peer-2)", "### Peer 3 (peer-3)"];
  const positions = headings.map((heading) => {
    const at = turn.indexOf(heading);
    assert.ok(at >= 0, `turn is missing "${heading}"`);
    return at;
  });
  assert.deepEqual(positions, [...positions].sort((a, b) => a - b), "senders in arrival order");
  for (const [i, at] of positions.entries()) {
    assert.ok(
      at < turn.indexOf(`message number ${i + 1}`),
      `"${headings[i]}" must precede its body`,
    );
  }
  // Nothing is left for a second turn, and no second wake was requested.
  assert.equal(composeWakeText(core, SESSION), null);
  assert.equal(host.wakeCalls.length, 1);
});

test("a steer is last-wins: two corrections before the next step deliver only the newest, with no restart", async () => {
  const host = new FakeDshHost();
  const core = createMultitask(host, {});
  const spawned = await core.spawnWorker({
    parentSessionId: SESSION,
    streamKey: "stream-1",
    title: "digest",
    prompt: "do the thing",
  });
  assert.ok(spawned.ok);
  const worker = spawned.workerId;
  core.noteTurnStarted(worker); // the worker is mid-run

  assert.deepEqual(await core.steerWorker(worker, "first correction"), { ok: true });
  assert.deepEqual(await core.steerWorker(worker, "second correction"), { ok: true });

  // The worker reaches its next step boundary: one delivery, the newest text.
  await host.fireStepBoundary(worker);
  assert.deepEqual(host.sendMessageCalls.map((c) => c.message), [
    wrapParentCorrection("second correction"),
  ]);
  // Nothing older is still parked for a later step.
  await host.fireStepBoundary(worker);
  assert.equal(host.sendMessageCalls.length, 1);
  // The worker was nudged toward its delivery point once, never restarted.
  assert.equal(host.interruptCalls.length, 1);
  assert.equal(host.spawnCalls.length, 1);
});

test("a re-presented result keeps its body out of a later wake", async () => {
  const host = new FakeDshHost();
  const core = createMultitask(host, {});
  const session = SESSION;
  core.createTodo({ sessionId: session, id: "todo-dedupe", title: "Research" });
  const spawned = await core.spawnWorker({
    parentSessionId: session,
    streamKey: "stream-dedupe",
    title: "Research",
    prompt: "go",
    todoId: "todo-dedupe",
  });
  assert.ok(spawned.ok);
  if (!spawned.ok) return;
  core.noteTurnStarted(spawned.workerId);

  const report = "Audit report: 42 handlers, all covered.";
  host.fireSettled({
    workerId: spawned.workerId,
    status: "completed",
    report,
    transcriptRef: "transcript-dedupe",
  });
  // The stock completion notice is this session's one presentation.
  core.wakeBus.enqueueWorkerSettled({
    parentSessionId: session,
    workerId: spawned.workerId,
    status: "completed",
    title: "Research",
    resultText: report,
  });
  const first = composeWakeText(core, session);
  assert.ok(first, "the settle wake composes");
  assert.ok(first.includes(report), "the settle notice shows the body once");

  // A peer turn between presentations must not reset the body ledger.
  core.wakeBus.enqueuePeer({
    sessionId: session,
    notice: notice(4),
    effectivePriority: false,
  });
  const peer = composeWakeText(core, session);
  assert.ok(peer, "the peer wake composes");
  assert.ok(!peer.includes(report), "the peer turn carries no worker body");

  // The next delivery retry still knows the body was already shown.
  const redrive = core.redriveUndelivered(session);
  assert.equal(redrive.redriven.length, 1, "the retry turn is owed");
  const retry = composeWakeText(core, session);
  assert.ok(retry, "the retry wake composes");
  assert.ok(
    retry.includes("## Re-presented — already shown, not yet delivered"),
    "the retry is a distinct re-presentation, not a new settle",
  );
  assert.ok(!retry.includes(report), "the full body is not repeated");
  assert.ok(retry.includes("not repeated here"), "the compact stub is rendered");
  assert.ok(
    retry.includes('deliver_result(todo_id="todo-dedupe")'),
    "the stub still says how to deliver it",
  );
});

test("a dormant child revives once per death, not once per notice", async () => {
  let now = 0;
  const host = new FakeDshHost();
  const core = createMultitask(host, {
    now: () => now,
    findDurableWorker: (workerId) =>
      workerId === "worker-a" || workerId === "worker-b"
        ? { parentSessionId: SESSION }
        : undefined,
  });
  const dormantWakes = (workerId: string) =>
    host.dormantWakeCalls.filter((c) => c.workerId === workerId).length;

  const first = await core.steerWorker("worker-a", "first correction");
  assert.ok(first.ok, "the first steer to a dormant child wakes it");
  assert.equal(dormantWakes("worker-a"), 1, "exactly one dormant wake was sent");

  // While the revive is in flight, further steers are refused, not re-woken.
  const second = await core.steerWorker("worker-a", "second correction");
  const third = await core.steerWorker("worker-a", "third correction");
  assert.ok(!second.ok);
  if (!second.ok) assert.equal(second.reason, "already-reviving");
  assert.ok(!third.ok);
  if (!third.ok) assert.equal(third.reason, "already-reviving");
  assert.equal(dormantWakes("worker-a"), 1);

  // A different child is not suppressed by worker-a's in-flight mark.
  const other = await core.steerWorker("worker-b", "other child correction");
  assert.ok(other.ok, "a different dormant child gets its own wake");
  assert.equal(dormantWakes("worker-b"), 1);

  // The host reports worker-a active again: a genuine later death revives it.
  core.reclaimWorker("worker-a", SESSION);
  const revived = await core.steerWorker("worker-a", "after revival");
  assert.ok(revived.ok, "a revived child can be woken again after dying");
  assert.equal(dormantWakes("worker-a"), 2);

  // TTL expiry: a wake that never reported activation cannot lock the child out.
  now += DORMANT_WAKE_IN_FLIGHT_TTL_MS;
  const expired = await core.steerWorker("worker-b", "after ttl");
  assert.ok(expired.ok, "the in-flight mark expires and the child wakes again");
  assert.equal(dormantWakes("worker-b"), 2);
});
