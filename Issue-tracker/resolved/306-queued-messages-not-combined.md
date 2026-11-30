# 306 — Queued messages for dispatchers are not properly combined

**What to build:** Everything that piles up while a dispatcher is idle or dormant — peer notices, external-inbox jobs, a dormant-resume — must arrive as one dispatcher turn, in arrival order, instead of N turns for N queued messages; duplicate child-state notices for the same worker id must collapse (latest state wins), and a second revive while one is in flight must be a no-op.

**Status:** resolved

- [x] A non-priority peer message arriving while the session is idle with an undelivered ready peer wake joins that wake, in arrival order — one turn for the whole backlog (priority lane, user precedence, mid-run steer, and peer-vs-settled rank separation unchanged).
- [x] The dormant-dispatcher resume followup carries the resume cue plus the composed text of the parked wake; delivery failure re-parks it as before.
- [x] A re-settle for the same worker id replaces its queued/ready notice in place (latest state wins; distinct children keep arrival order).
- [x] Boot/activation inbox replay enqueues owed jobs back-to-back so the bus join rule delivers them as one wake in arrival order; live-claim arrivals keep the opt-in ticket-108 window semantics.
- [x] A second revive of the same worker while its resume is in flight is a no-op; stock host completion notices (which the plugin cannot intercept) cause at most one revive turn.
- [x] Offline tests cover each behavior (wake-bus-peer, dispatcher-resume-reactivation, wake-bus-coalesce, inbox-end-to-end, inbox-core, plus revive idempotence next to the dormant-steer tests).

## Implementation notes

- Design recorded in [ADR-0038](../../docs/adr/0038-wake-backlog-one-turn-and-child-state-collapse.md): D1/D2/D4 extend the ticket-108 wake-coalescing imitation line (no divergence); D3/D5 are additions beyond the PRD §7.2 lifecycle (no FSM change). PRD §6.4 and §7.4 carry dated amendment lines pointing at the ADR.
- Key sites: `src/core/wake-bus.ts` (peer join, per-worker settle collapse), `src/adapter/cordis-dsh-host.ts` (resume followup payload), `src/plugin.ts` (inbox replay enqueue, wake composition wiring).
- Known limit: the stock host's own completion notice turns can still arrive from dsh core; only their effect is bounded to one revive.

## Comments

- Resolved 2026-11-30; recorded by ADR-0038 (filed as 0038 because 0037 was already in use for the model-choice record filed the same day).
