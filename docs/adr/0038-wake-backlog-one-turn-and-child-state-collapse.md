# Wake backlog arrives as one turn, and per-child state notices collapse

**Status:** proposed, agent-drafted 2026-11-30, records a recommendation, not an owner ruling.

**Numbering:** 0038, the first free number at filing — 0037 was already in use (0037-model-choice-lock-and-live-all-projection.md, filed the same day), so this record takes the next slot.

**Thesis.** A dispatcher that is idle, or coming back from being idle, must see everything that piled up while it was away in a **single turn**, in arrival order — not as N dribbling turns for N messages. This ADR fixes the four paths where queued work could still drip or fragment (peer backlog behind an undelivered peer wake, the resume turn after a dormant stretch, duplicate child-state notices, and the inbox replay at boot), and makes a second revive of the same worker a no-op while the first is in flight. D1/D2/D4 extend the existing wake-coalescing imitation line; D3/D5 are additions beyond the PRD's worker lifecycle.

## Context

**The outage scenario.** A dispatcher sits dormant (session idle, host process restarted, or its wake delivery previously failed). While it is away, several messages arrive — peer notices, external-inbox jobs, a revive notice. The old arrangement parked or fragmented them:

- **Peer backlog parked separately.** A non-priority peer message arriving while the session was idle but already held an **undelivered** ready peer wake (the dead-dispatcher state) was parked for a later turn instead of joining the pending wake. The old "separate turns" rule produced one turn per queued message: N messages, N wake turns (```src/core/wake-bus.ts:898```, the peer enqueue path).
- **The resume turn lost the payload.** When a dormant dispatcher was reactivated, ```resumeDormantDispatcher``` sent only a generic resume cue (```src/adapter/cordis-dsh-host.ts:2449```); the parked ready wake then dripped out as further later turns rather than arriving inside the resume turn.
- **Duplicate child-state notices could stack.** The settled-notice lane (```enqueueWorkerSettled```, ```src/core/wake-bus.ts:858```) had no per-worker collapse, so a re-settle for the same child id queued a second notice. This lane is defensive today — it has zero shipped callers since the stock-subagent swap (```src/core/wake-bus.ts:6-9```; the host opens settle turns itself) — but the defect was real on inspection.
- **Inbox replay fragmented.** At boot/activation, owed external-inbox jobs were enqueued one at a time (awaited between enqueues), so each could produce its own wake instead of one batch (```src/plugin.ts:2480```, ```rescanInboxCheckpoints```).

**What the reference arrangement already gives us.** The wake bus is the imitation of the upstream wake scheduler recorded in ```docs/research/upstream-wake-scheduler-study.md```: merge-and-defer without dropping events, an opt-in idle-side coalescing window (ticket 108), pending-preservation, and an injected clock. The join rule that lets enqueues landing together share one wake already exists (```src/core/wake-bus.ts:921-948```). The reference restart model is "restart loses in-memory state; a durable pending-wake ledger survives; the agent reports honestly" (```docs/research/always-on-dispatcher-behavior.md``` area 7) — one wake bus, several producer kinds. Nothing here diverges from that; we only stop routing around it at the four edges above.

**dsh's stock notices are outside this repo.** The stock host emits its own completion notices for workers, and the plugin cannot intercept them (they are emitted by the host on delivery to the parent, not through any seam we own). So N notice *turns* may still arrive from the host side; what the plugin controls is that they cause at most one revive and one dispatcher turn of ours.

## Decision

1. **Peer backlog joins the ready wake.** A non-priority peer message arriving while the session is idle with an **undelivered** ready peer wake now joins that wake's pending peer items in arrival order, instead of being parked for a later turn. The priority lane, user-wake precedence, mid-run steer injection, and the peer-vs-settled rank separation are unchanged (```src/core/wake-bus.ts:898```). Before: one turn per queued message; after: one turn carrying all of them, in arrival order.

2. **The resume turn carries the backlog.** The single resume followup for a dormant dispatcher is now the resume cue **plus the composed text of the parked ready wake**, via the existing wake-composition callback wired in ```src/plugin.ts:1369```; on delivery failure the wake is re-parked exactly as before (```src/adapter/cordis-dsh-host.ts:2449```). Previously only the generic cue was sent and the wake dripped out as later turns.

3. **Duplicate child-state notices collapse per child id.** A re-settle for the same worker id **replaces** its queued-or-ready notice in place — latest state wins, distinct children keep arrival order (```src/core/wake-bus.ts:858``` with the shared replacement helper at ```src/core/wake-bus.ts:828```). The lane is defensive (no shipped callers since the stock-subagent swap, ```src/core/wake-bus.ts:6-9```), but the invariant now holds by construction. This is an **addition** beyond PRD §7.2: the lifecycle has no dead/failed-revive state, and nothing in the FSM changes.

4. **Inbox replay lands as one turn.** On boot/activation the owed external-inbox jobs are enqueued back-to-back (no await between enqueues), so the existing bus join rule puts them into **one** wake in arrival order; each job is labeled with its arrival time and origin (job directory), like peer items (```src/plugin.ts:2480```). Live-claim arrivals stay governed by the opt-in ticket-108 coalescing window, unchanged. D1/D2/D4 all stay on the imitation line — they use the upstream-style join/pending machinery we already adopted, with no new arrangement.

5. **Idempotent revive.** A second revive of the same worker while its resume is still in flight is a no-op ("already reviving"). Because the stock host's completion notices cannot be intercepted by the plugin, N host notice turns may still arrive; the plugin guarantees they cause at most **one** revive and one of our turns. This too is an **addition** beyond PRD §7.2, not an FSM change.

## Consequences

- **S1 (short dispatcher turns):** one turn per backlog instead of N; the resume turn carries its own payload, so the dormant-return path no longer spends extra turns.
- **S3 (steer preserved):** mid-run steer injection and last-wins semantics are untouched; only idle-side backlog joining changed.
- **S4 (truthful state):** latest state wins per child id (D3) and the revive path cannot double-fire (D5), so the dispatcher never acts on a stale or duplicated state notice.
- **S6 (whole batch in one turn):** peer backlog, inbox replay, and the resume payload all reconcile in a single dispatcher turn, in arrival order.
- **S8 (offline tests):** all of this is covered without network/LLM: ```test/wake-bus-peer.test.ts``` (queued non-priority peer notices behind an undelivered peer wake arrive in one turn, in arrival order), ```test/dispatcher-resume-reactivation.test.ts``` (a resumed dormant dispatcher receives the queued peer messages inside the resume turn), ```test/wake-bus-coalesce.test.ts``` (two new collapse cases), ```test/inbox-end-to-end.test.ts``` and ```test/inbox-core.test.ts``` (replay as one wake, arrival-time/origin labeling), plus revive-idempotence coverage next to the dormant-steer tests.
- **S9 (peer semantics):** priority lane, user precedence, and the pinned peer-vs-settled rank separation are preserved as-is.
- **Tracker updates:** a resolved tracker entry references this ADR ("Queued messages for dispatchers are not properly combined"); the PRD §6.4 and §7.4 sections carry dated amendment lines pointing here.
- **Known limit:** N stock host notice turns can still arrive from dsh core; we bound only their *effect* (one revive, one turn of ours). Removing the duplicate turns themselves would need a host change, out of scope here.
- **Concurrent-work caveat:** D4 and D5 were being implemented by siblings at filing; if the shipped mechanism differs (e.g. replay uses a different enqueue shape), the D4/D5 decision text stays behavior-level and correct, but the cited line numbers should be re-checked at sign-off.

## Alternatives considered

1. **Mix peer messages into settled wakes** — rejected. The pinned rank separation test (```test/wake-bus-peer.test.ts:145```) fixes that peer and settled wakes stay distinct ranks; merging lanes would change wake precedence semantics for no delivery benefit.
2. **Arm the coalesce window during inbox replay** — rejected. The ticket-108 window is opt-in with default 0 = immediate; turning it on for replay would change the window's semantics and silently batch *live* arrivals too. Back-to-back enqueueing through the existing join rule achieves one turn without touching the option.
3. **A bus-level "drain everything now / wake at revive" API** — rejected as larger than needed. The existing pending-list and join machinery already produces one-turn behavior once the four edges stop routing around it; a new imperative drain API would add surface to test and misuse.
4. **Intercept the stock completion-notice text to deduplicate turns** — not possible in-repo. The host emits those notices itself on parent delivery and exposes no seam for the plugin to suppress or rewrite them; only their downstream effect (revive) is ours to bound.
