# AGENTS.md

Implementation repo for **dsh** (DeepSeek Harness) multitask dispatcher: a TypeScript Cordis plugin that adds an always-on dispatcher to dsh — a primary chat agent that stays responsive by delegating non-trivial work to blank background workers. Code lives under `src/` (core, adapter, worker, client) with a web client surface under `client/`; `package.json` (npm, not pnpm) drives typecheck, offline tests, and the build.

This file is a **thin pointer stub** (and git-ignored local-only). The rulebook's durable, tracked home is `docs/agents-rulebook.md` — authority stack, settled conflicts, and the moved-rule register proving no rule was lost in the ticket-97 decomposition (2026-09-20).

## Reading order

1. `AGENTS.md` — this stub.
2. `docs/agents-rulebook.md` — the authority stack, settled conflicts, moved-rule register, environment/network.
3. `CONTEXT.md` — shared-language glossary.
4. `PRD-dsh-multitask-dispatcher.md` — product behavior, scope, success criteria. Read before any implementation work.
5. `docs/adr/README.md` — every recorded decision; read the ADRs touching your area.
6. The type-of-work table below.
7. `Issue-tracker/issue-tracker.md` — the tracker guide; log an issue before implementing anything.

## Type-of-work rules live with the work

| Work | Read first |
|---|---|
| Running live dsh/LLM or browser tests | `read-before-running-live-and-browser-tests.md` |
| Touching the reference tree in any way | `read-before-reference-tree-work.md` |
| Filing, claiming, or moving tickets; before implementing anything | `Issue-tracker/issue-tracker.md` |
| Domain vocabulary, ADR conventions, triage labels | `agent.md` (plus `CONTEXT.md`) |
| Cited research findings | `research/research.md` |
| Product behavior, scope, success criteria | `PRD-dsh-multitask-dispatcher.md` |
| Whether a decision is already ruled | `docs/adr/README.md` (and the ticket file itself) |
| GitHub/network trouble | `docs/agents-rulebook.md` §Environment & network |

Safety one-liner (full rules in the guide): before any live dsh/LLM or browser test, read `read-before-running-live-and-browser-tests.md` — kill timers are mandatory at launch, send only trivial tasks, never export the dsh key.

Testing artifacts one-liner (operator rule 2026-09-20): all future evidence/process artifacts (evidence subfolders, boot/teardown logs, probes, kill-timer records, driver scripts+outputs) go under `.scratch/testing/<yyyy-mm-dd>-<slug>/` in the repo, created before the session starts — never new folders on the Desktop, never committed; ticket comments cite the in-repo path. Home: `docs/agents-rulebook.md` §Testing artifacts & evidence layout (also in the live-test guide).

## Authority stack (summary)

Highest first — full version with practice citations in `docs/agents-rulebook.md`; **proposed order, verified against recorded practice — human reversal possible**. If a conflict has no recorded decision covering it, stop and ask the human; never silently pick.

1. Human explicit override (dated rulings, spoken or recorded).
2. Accepted ADRs (ADR-0018 the human-ruled master among them).
3. The PRD as amended (ticket-64 amendments ride with it).
4. Draft ADRs (`-draft-nonhuman-approved`) — move nothing until signed.
5. `CONTEXT.md` — the shared-language glossary.
6. `AGENTS.md` + the `read-before-*.md` guides — process rules.
7. Recorded ticket rulings (agent rulings explicitly subject to human reversal).
8. Research notes (`docs/research/`) — evidence, never rulings.

The stack settles, it does not re-open: S7's grep stays voided (ADR-0018 over stale prose), TypeScript stays the core language (ADR-0001 over the old "Not TypeScript" row), and ADR-0016's fabricated-premise retraction is why premises get verified before recording.

## Non-goals

Do not rebuild dsh inference/transcript/tool runtime, remote sandbox, or peer messaging hub (Phase 2 is optional and separate — that hub row lives in PRD §7.6; the rest live in §2). Do not chase Sand/Cursor/Grok Bot binary or UI parity. Authoritative home: `PRD-dsh-multitask-dispatcher.md` §2 Non-goals.

## Standing rules
1. Summon subagents in background mode by default.
2. Owner works from 2 devices, and the two home directories differ (`TZhen…` and `TZ…`). Never hardcode a home path.
3. Never invent jargon, codenames, or project shorthand. Talk to the human in plain, very concise language, as if he has ADHD: short sentences, concrete words, no metaphors, no private vocabulary. A term that needs explaining to a newcomer is not allowed in a sentence to the owner.
4. Run the smallest test set that can fail. Do not run end-to-end tests when unit tests cover the change. Group tests into one run instead of starting one run per change.
5. Keep code comments minimal: descriptive only, and only where something is hard to tell from the code. Comments carry no instructions; instructions go in docs.
6. Keep tests minimal. A good test defines behavior, not a restrictive gate. Delete a test that only mirrors the working code or locks in an incidental value that may change in a future version.

## Worktrees and temporary files
- New git worktrees go in `worktrees/` inside this repo — for example `git worktree add worktrees/<name> -b <branch>`. Nowhere else.
- Temporary files, scratch notes, throwaway scripts and output go in `scratchpad/` inside this repo. Nowhere else.
- Both folders are gitignored. Never commit anything inside them, and never put worktrees or temporary files anywhere else in this repo.
