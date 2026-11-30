# Tests start from zero, guard PRD behavior through public seams, and stay under 500

**Status:** accepted (owner-ruled 2026-11-30, in-session directive)

## Context

By 2026-11-30 the suite had grown to 432 files / 1729 tests, 13 of them failing while every build was green. Most of that growth was not behavior coverage: pinned field lists, "every X is volatile", exact listener/command/effect counts, "registers nothing beyond N", file-list and export-list assertions, source-text greps, snapshots of internal wiring, and "ticket N" scaffolding written to prove a past change rather than a current behavior. The reference implementation carries a far larger test volume, and the project had been imitating that volume as if it were a feature.

The owner's ruling (2026-11-30, in-session; verbatim intent): *"Too many tests already. If the product is fine but tests fail, get rid of the test. Prune tests aggressively, especially tests that are just mirroring working code or inventing gates. Keep tests below 500 as a hard limit in AGENTS.md."* A pruning pass by bucketing every file was started and then inverted by the owner in the same session: *"I'm fine with 0 tests remaining; work from 0 upward to see what to keep, instead of scanning for what to remove."*

## Decision

1. **The suite was reset to zero and rebuilt upward.** Every `*.test.ts`, helper, and fixture under `test/` was deleted (134 files, 1729 tests). Ten tests were then written fresh against the current code — not resurrected from the old files — each passing, each driving a PRD-named behavior through a public seam with a fake host, a fake wake delivery, or a spy.
2. **Hard limit: under 500 tests**, checked by the `npm test` total. This is a deliberate **divergence** from the reference's test volume, not an imitation of it. Under ADR-0004 the reference is a feature inventory; test volume is not a feature, and ADR-0018's master rule does not reach it.
3. **A test earns its place only when** (a) it guards a behavior the PRD names and (b) it asserts an observable outcome through a public seam with fakes. Tests that mirror code structure or invent gates — counts, pinned lists, source greps, snapshots of wiring — are deleted on sight, whether or not they pass.
4. **One or two tests per behavior.** Near the limit, adding a test means removing or merging one.
5. **A failing test is deleted when the product behavior is correct, and fixed only when it caught a real bug.** `src/` is never changed to satisfy a test.

What the ten tests guard: peer messages queued while the dispatcher cannot take them (mid-turn, or delivered but not yet drained) leave as one wake in arrival order; the composed wake turn carries every message under its sender exactly once; a steer is last-wins and never restarts the worker; worker route resolution runs explicit → stored default → settings default → inherit; an empty allowed list gates nothing; a non-empty list refuses an off-list route and names the allowed ones; a licensed frozen-policy refusal spawns the same request directly exactly once; an unlicensed one is translated and never spawned; a route-less request inherits and is never refused by the bridge (ADR-0039).

## Consequences

- `npm test`: 10 tests, 0 failing (from 1729 tests, 13 failing). `npm run typecheck`, `build`, `build:client`, and `check:build` are unaffected.
- `tsconfig.test.json` excludes no test file any more; the typecheck gate covers every test.
- Citations of deleted test files in tickets, ADRs, research notes, and `docs/surfaces.md` are left as records of their time and are not maintained as a live index.
- Two behaviors are recorded as **not yet testable**, not as gaps to fill with wiring tests, because no public seam reaches them without a fake of the whole cordis host: duplicate child-state notices collapsing to the latest (inside `cordis-dsh-host.ts`'s settled-child path), and a marked dispatcher's single resume turn (`createCordisDshHost` needs about eight fake dsh services).
- Coverage of client UI, adapter internals, tool schemas, and copy is now by the `npm run e2e` lane and by reading, not by unit pins. This is the accepted trade.
- `docs/clean-room-license-audit.md`'s note that the only forbidden-vocabulary hits under `test/` are intentional negative-test arrays is moot — there are no such arrays. The S7 grep runs over the shipped tree and is unaffected.

## Addendum (2026-11-30): two held fixes added one test each

Two held model-choice fixes were ported onto this tree after the reset (see [ADR-0037](0037-model-choice-lock-and-live-all-projection.md) and [ADR-0038](0038-wake-backlog-one-turn-and-child-state-collapse.md)). Each brought **one new behavior test**, not a resurrected file: the graceful-stop restore in `test/graceful-stop-removal-seam.test.ts`, and the once-per-result body presentation in `test/wake-coalescing.test.ts`. `npm test` is now **12 tests, 0 failing**, still far under the 500 hard limit. No deleted test was re-added; the old branches' test files stayed deleted.

## Alternatives considered

1. **Prune from 1729 to about 400 by bucketing every file** — started, then inverted by the owner in-session: scanning for what to remove anchors on the old tests; building from zero asks what each behavior is worth.
2. **Keep zero tests** — permitted by the owner; declined as wasteful of the few behaviors that have cheap public seams and a real bug history (the 2026-11-30 wake-coalescing fix).
3. **Keep the suite and fix the 13 failures** — rejected: the failures asserted behavior the product had deliberately changed. The product was fine; the tests were wrong.
