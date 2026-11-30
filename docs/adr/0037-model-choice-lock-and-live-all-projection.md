# Model choice is a profile-wide lock, and unlocked-wide mode is a live projection

**Status:** accepted for the shipped model-choice shape — owner-instructed record 2026-11-30 (instruction quoted verbatim below); the removal seam is recorded as the binding end state, with its implementation pass tracked by ticket 305; individual design choices were not separately ruled, and the ADR-0035 open questions this instruction does not settle stay open.

**Numbering:** 0037, the first free number at filing (2026-11-30; the highest number in use was 0036). Implementation history is ticket 285; the removal seam is ticket 305.

**Amends:** ADR-0035 in part — see "Relationship to ADR-0035".

**Partly superseded by [ADR-0039](0039-plugin-owned-model-route-settings-and-spawn-time-gate.md) (2026-11-30):** the plugin now owns model-route settings (default worker and team-leader routes plus an allowed list, edited in its settings card) and enforces them on its own spawn paths at spawn time. Section 5's scope — a change never rewrites a running session's policy — no longer describes dsh-bot's own spawns or the stock-verb bridge, which re-read the settings on every spawn; and section 8 (iii)'s remedy for a frozen chat ("open a new chat") is replaced on the bridge path by a direct spawn past the frozen policy. The lock, the `all` projection, the revision-guarded write, the reconcile and the removal seam stand unchanged and stay authoritative whenever the allowed list is empty.

**Owner instruction, 2026-11-30, verbatim:**

> do the housekeeping, commit and record. send glm5.3 flash subagents to do review test whatever else you need to test, only glm5.3 flash subagents allowed for alternative testing, use inherited agents by default for other work. fix plugin removal seam to not sabotage sessions or the harness

## Context

ADR-0035 made model choice an opt-in per-spawn argument: only an explicit argument chose a route; otherwise work inherited. That left no profile-wide lock — any caller could pick any live catalog route, and nothing distinguished "allowed to choose" from "allowed to choose these". Native dsh also has a per-profile subagent model-selection settings row (`enabled` + `allowedModels`) that it samples when it creates a new top-level session, so a plugin-only gate cannot constrain spawns that bypass it.

Two stores therefore exist: the plugin's mode row (authoritative) and one DSH settings row per profile (the allowlist native dsh honors). This ADR records the shipped resolution — one profile-wide lock, a live allowlist projection for the unlocked-wide case, an explicit subset otherwise, and the seam left behind when the plugin goes away.

## Decision

**1. One profile-wide state, three values.** `locked` | `all` | `subset`, one row per active DSH profile in the plugin's existing `multitask_dispatcher` storage domain (table `model_choice`, key `profile_<base64url(profile name)>`). Not per session. Default `locked` and fail-closed: no row, a pre-mode row, an unreadable row, unparseable routes, `subset` with no valid route, and a legacy `{unlocked: true}` row all read as locked; the legacy row is not migrated into an unlock. A failed refresh re-locks, and a failed write leaves the shown mode untouched.

**2. `all` is a live projection, not a frozen list.** In `all`, the settings row's allowlist is re-derived from the live catalog and re-projected at unlock, at boot reconcile, at each new-top-level-session reconcile, and on `llm/models-updated` / `llm/adapters-updated`. A model added to the catalog becomes usable without a second unlock. The mode row stores no routes for `all`; the row is a projection, the mode row is the only source of truth.

**3. `subset` is an explicit per-model set.** Unlock with explicit routes validates each against the live catalog (exact, then case-insensitive; the canonical spelling is written), writes exactly those routes, then sets `subset`. Widening means unlocking again with a longer explicit list; a bare unlock (no routes) switches to `all` and writes every live route. Routes that leave the catalog stay in the durable subset but are dropped from the row, so the row never claims a route the catalog cannot serve.

**4. Reconcile never hands the profile a wider row than the mode justifies.** `locked` never adopts the row as an allowlist — the lock beats it — but it does read an existing row to neutralise an invalid one (enabled with an empty list, or malformed) into `{enabled: false, allowedModels: []}` before native dsh's session-created listener can see it; an absent row stays absent, and a valid row (even enabled) is left untouched. An unlocked mode over a missing or empty row relocks instead of leaving an unlocked-empty gate. A row whose route hash differs from the hash the mode row last wrote is treated as someone else's edit and adopted as a `subset`, never overwritten with an `all` projection. An unreadable catalog, or one with no readable route, never causes an enabled-empty write.

**5. Scope is per profile, not per session.** A change rewrites profile state and one settings row; it never rewrites a running session's policy. DSH samples the row when a top-level session is created, so already-running chats keep the policy they were created with — expected, not a failure. They pick up a change only when they act: a new chat is created (the next sampling), or the next delegated spawn asks the live accessor. *(Partly superseded by ADR-0039: for dsh-bot's own spawn paths and the stock-verb bridge, the plugin's settings are read at spawn time and so do reach running chats; the stock verb's own per-chat copy is still never rewritten.)* `lock` deliberately leaves a valid DSH row alone; an invalid one is neutralised (see 4).

**6. The gate refuses; it does not silently ignore.** While locked, an explicit `provider` / `model` / `reasoning_effort` on a stock subagent, or `model` / `worker_model` on `spawn_dispatcher`, is refused with copy that says the profile is locked, gives the unlock commands, and gives the omitted-argument remedy. Omitted means inherit by default; a stored worker default is applied only while unlocked. The prompt rule matches the gate: pass `provider` / `model` / `reasoning_effort` only when that route is unlocked.

**7. The settings write is revision-guarded.** Each write reads the row's revision, sends it as the expected revision, and retries once on conflict. A second conflict fails with nothing written and the stored mode unchanged, so a concurrent profile edit is never clobbered blind.

**8. Seven review defects are fixed and pinned by regression tests.** (i) The stock-subagent bridge could bypass the lock; it now fails closed when it cannot install. (ii) `reasoning_effort` was dropped when a route was applied; it now rides the injected route unless the call names its own. (iii) A frozen-chat route rejection surfaced stock's internal "not allowed for this Session" error; it is now restated with the exact route and the real remedy — this chat started before the route was unlocked, so open a new chat to use it. (iv) An unreadable state was reported as "locked"; it is now a distinct read error, so the gate never invents a lock it did not observe. (v) The settings write had no revision; it is guarded as above. (vi) A reported stale inherited marker was investigated and refuted — the marker is the invoking session's own live route, and a summoner or model switch cannot move it; a regression test pins that. (vii) A stale catalog could leave a wrong hash after unlock; routes are re-read immediately before the write, and the hash covers exactly the written list.

## Removal seam

This is the end state the plugin must leave, not a particular cleanup routine. After a graceful disable or removal:

- (a) a new top-level session is created normally on the inherited route;
- (b) no route is silently granted that a plugin-absent dsh would not have granted — a locked or never-unlocked profile ends with no widened allowlist;
- (c) the row left behind is valid (never `enabled` with an empty, malformed, or duplicated list); a valid row someone else edited is left as found and reported, an invalid one is healed to neutral, and every unrelated profile setting is untouched;
- (d) already-running chats are unaffected; cleanup happens at the lifecycle seam only.

Teardown follows one fixed order. It blocks the settings write gate first, so a write that starts after teardown begins rejects with a typed not-written signal (`ModelChoiceSettingsNotWrittenError` / `MODEL_CHOICE_SETTINGS_NOT_WRITTEN_CODE`) instead of resolving; a reconcile that catches it aborts the whole transaction — no mode change, no settings-hash record — so a restart cannot silently change or lose the unlock. In-flight writes are then drained before anything is read, bounded by the same 5-second teardown-only constant as the restore write (`RESTORE_WRITE_TIMEOUT_MS`); a drain that hits the bound logs that it did not drain and still proceeds. Only then is the row inspected fresh: absent stays absent and is never created; invalid is healed to neutral (below); a row the plugin never wrote is left as found; a valid row that changed after the plugin's last write is left in place and reported; and a row still equal to the last write gets the pre-plugin boot payload back exactly when that payload was valid, neutral otherwise. That restore write is bounded by the same 5 seconds, and exactly one re-inspect follows; if a late write landed, one bounded correction write and one final inspect follow, and a second mismatch is logged as residual and accepted. There is no loop and no general cap.

Invalid means `enabled: true` with an empty or malformed route list — the shape native dsh throws on when it creates a top-level session. Teardown heals that row to neutral `{enabled: false, allowedModels: []}` even when it differs from the plugin's last write or the plugin never wrote it, and logs the heal. A valid external edit is still respected and reported; only an invalid row is overwritten.

On a graceful process stop (SIGTERM/SIGINT) that teardown order is too late: dsh-settings deactivates before this plugin's entry disposes, so the settings write path is already unusable when the disposer runs (a read fails with an inactive-context error, or a write never settles). The plugin therefore takes dsh's two signal listeners over when it loads and holds them for its lifetime. The first SIGTERM/SIGINT runs the same memoized block → drain → restore task with the app still up, bounded at 2.5 seconds, then puts the held listeners back and re-emits the signal, so dsh's shutdown controller disposes exactly as before. A second signal during the restore hands over immediately; plugin unload/HMR releases the listeners without a restore. The disposer calls the same memoized task, so one stop never restores twice. The 2.5-second bound is a shutdown-latency policy, not a guarantee that the restore finished: a settings service slower than it hands over before the restore's own 5-second write bound, and the outcome is then whatever the disposing tree allows (logged, never silent). A stop that never raises these signals cannot use this window at all; `ctx.appExit` is the non-signal case named under Consequences.

## Relationship to ADR-0035

ADR-0035 is **amended in part**, not superseded in full, because a real remainder stands: optional tool parameters instead of prompt directives, the `provider/model-id` value syntax with bare-id resolution, precedence (worker override → leader's durable `worker_model` → inherited route), the fallback for a bad value while unlocked, and the durable worker default. A full supersede would falsely retire those.

What 0037 replaces: 0035 decision 4's "never refuse" becomes conditional — while unlocked a bad value still falls back, while locked an explicit route is refused; 0035 decision 6's dropped reasoning effort and open question 7 are replaced by "the effort rides the route"; open question 4 takes the same lock/fallback split; and 0035's per-spawn-only framing becomes a profile-wide state with a live `all` projection. 0035's body is untouched; its Status line carries the dated pointer, and the remaining questions stay open.

## Consequences

- Fail-closed default: a profile that never unlocks cannot choose a route. That is the intent, and the refusal names the unlock command.
- Unlock is profile-wide: one dispatcher's unlock affects every new top-level session on that profile. Per-session isolation is deliberately absent.
- Live projection trades determinism for freshness: a new model appears without a re-unlock; a vanished model leaves the row but stays in the remembered subset.
- `lock` deliberately leaves a valid DSH row alone, so a plugin-absent dsh could still allow those routes; an invalid row is neutralised even while locked, because there is nothing valid to preserve. The removal seam bounds that for graceful disable; hard removal is a named residual.
- A running chat can look stuck on its old route after an unlock; the error copy now points at the real fix (open a new chat).
- The row is shared with native dsh, so a concurrent settings edit can conflict; the revision guard surfaces it instead of overwriting.
- Single-instance assumption: two plugin instances on one profile are unsupported. The boot snapshot and last-written record are per instance, so restore is last-writer-wins and one instance can misread or overwrite the other's row.
- Restore compares the payload only (`enabled` plus `allowedModels`), so unknown extra keys a user added to the row can be dropped when the plugin restores it (LOW risk).
- Hard removal without a teardown pass still leaves the row: the widened allowlist survives with no loaded plugin locking it, and an unreadable row cannot be verified. There is no delete API to clear it, so the residual must be named to the operator.
- Non-signal graceful exits are a named residual. `ctx.appExit` calls the launcher's `shutdown.shutdown(code)`, which queues `fiber.dispose` on a microtask; dsh exposes no pre-dispose event or callback, and the exit function is captured by its consumers (the one-shot runner, the stdin-EOF watcher, and the cmdline parser) before this plugin mounts, so it cannot be wrapped. One-shot completion, stdin EOF, and help/version/parse-error exits therefore dispose with the settings service already inactive: the restore reports the row as untouched ("could not be read") and a widened row survives the exit, exactly as it does a force-kill or hard removal. Covering it needs host support (a pre-dispose hook, or an appExit wrapper installed before its consumers capture the function).
- Bounded teardown wait: unload/HMR can wait up to the 5-second teardown constant for in-flight writes and again for the restore write, so a stuck settings service delays teardown by that bound instead of hanging forever; a timed-out drain still proceeds to restore.

## Alternatives

1. **Freeze the `all` list** — every new model needs a manual re-unlock, and a stale list silently omits models that exist.
2. **Per-session lock state** — native dsh samples the row at top-level session creation, so per-session state cannot govern what dsh allows; the lock would be advisory only.
3. **Silently ignore explicit routes while locked** — the caller believes it chose a route that was not used; a refusal is honest and names the remedy.
4. **Gate in-plugin only** — native dsh would either deny routes the plugin intends to allow, or, with a stale-wide row, allow routes nothing gates (ticket 305).
5. **Best-effort write without revision** — a concurrent profile edit would be overwritten without notice.

## Open questions

- ADR-0035 Q1 (a live self-switch) stays open and out of scope: there is still no tool to change a running session's route.
- The operator-facing name and repair step for the hard-removal residual are not settled here.
- Nothing else in ADR-0035 is closed by this record; its remaining open questions keep their agent-drafted status until the owner rules.

## Traceability

Tickets 285 (opt-in model choice), 299 (stored worker default bypassed by stock spawn), 305 (plugin removal leaves widened model routes). Source: `src/core/model-choice.ts`, `src/core/model-choice-action.ts`, `src/core/model-choice-reconcile.ts`, `src/adapter/model-choice-settings.ts`, `src/adapter/graceful-stop-restore.ts`, `src/adapter/stock-worker-model-default.ts`, `src/core/tools.ts`. Tests: the model-choice suites under `test/`, including `test/model-choice-removal-seam.test.ts`, `test/model-choice-restore.test.ts` and `test/graceful-stop-restore.test.ts`.
