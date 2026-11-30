# The plugin owns its model-route settings, enforces them at spawn time, and bridges past the frozen stock policy

**Status:** proposed — agent-drafted 2026-11-30 from the owner's instruction quoted verbatim below; implemented and pinned by the tests named under Traceability. Individual design choices were not separately ruled by the owner.

**Numbering:** 0039, the first free number at filing (2026-11-30; the highest number in use was 0038).

**Amends:** ADR-0037 in part — see "Relationship to ADR-0037".

**Research input:** [docs/research/dsh-plugin-settings-model-routes.md](../research/dsh-plugin-settings-model-routes.md) (how DSH's stock lock and plugin settings actually behave).

**Owner instruction, 2026-11-30, verbatim:**

> make it an option toggled for our plugin — the user chooses the default subagent / team-leader model routes allowed, via a settings menu — instead of triggering unlock via a command each session, which doesn't unlock it for the session anyway.

## Context

DSH's own model-choice lock lives in the stock subagent tool plugin. When a top-level chat is created, that plugin copies the profile's model-selection settings row once into a write-once session event, and the only check (`assertAllowedModelSelection`) runs inside the stock subagent tool's `execute`, only for an explicit provider, model or reasoning effort — pure inheritance is exempt. There is no API to refresh the copy. So the `model_choice` unlock command (ADR-0037) does widen the row, but the chat the user is already in keeps its frozen copy; the remedy the command can offer is "open a new chat". That is the gap the owner named: unlocking by command "doesn't unlock it for the session anyway".

dsh-bot's own spawn paths never went through that check: the host's `spawnWorker` calls the subagents service's `startActivation` directly, and `spawnDispatcher` creates a top-level agent directly. The only gated worker path is the stock `subagent` verb the dispatcher's model calls, which dsh-bot shadows with a bridge that injects a stored default route and restates stock's rejection. Separately, the `spawn_dispatcher` tool refused an explicit `model` / `worker_model` while the command lock was locked — a gate in front of the host, so a setting applied only inside the host would never have been reached for an explicit route.

## Decision

**1. The settings live in the plugin's own settings card.** Five fields on the `dsh-bot` namespace, all volatile (read live, never frozen at apply): the default worker provider and model, the default team-leader provider and model, and the allowed-routes list (each entry a provider/model pair). A default is set only when both of its halves are non-blank. The card draws the halves as catalog-backed dropdowns (the model dropdown lists only its pair provider's models) and the list as a list editor; when the catalog is unreachable from the browser each degrades to a plain text input, so the card never depends on it. The client module's inject list is unchanged.

**2. One pure gate resolves a route for a role.** Order: the explicit route in the call (when allowed) → the role's defaults, highest precedence first (a default this dispatcher was given when summoned, then the settings default for the role) → inherit. An **empty allowed list means the gate is off**: dsh-bot adds no route restriction of its own and whatever gated explicit routes before keeps deciding, unchanged. A **non-empty list means the gate is on and is authoritative on every dsh-bot spawn path**: an explicit route must be on the list or the spawn is refused with a plain message that names every allowed route and the two remedies (omit the route to inherit, or add it under the plugin settings); a default that is not on the list is ignored with a one-line notice and the next default (or inheritance) applies. A default never refuses a spawn — only an explicit route can. Route identity is case-insensitive on both halves, like the other model-choice surfaces.

**3. The settings are read at spawn time, so they reach sessions that already exist.** The host's `spawnWorker` and `spawnDispatcher`, the stock bridge, and the `spawn_dispatcher` tool gate all call the same live reader on every spawn. A change in the card takes effect on the next spawn, in running chats too.

**This is a divergence, not an imitation.** DSH's stock policy applies only to new sessions (the per-chat copy). ADR-0037 section 5 recorded the same scope for the command ("it never rewrites a running session's policy … already-running chats keep the policy they were created with — expected, not a failure"). For dsh-bot's own spawn paths and the bridge that scope is deliberately abandoned: the plugin's settings do govern running sessions' dsh-bot spawns. The stock verb's own frozen copy in an existing chat is untouched — that is stock's, and nothing here rewrites it.

**4. The command and the settings compose by one rule.** Allowed list empty: the `model_choice` command lock decides exactly as before (fail-closed while locked, the stored default applied only while unlocked) — no regression. Allowed list non-empty: the settings own the routes. An explicit route on the list passes whatever the command lock says; one off it is refused with the settings message; the command lock does not additionally refuse. The `spawn_dispatcher` tool checks this before any session exists, so a refused route never leaves a half-created leader behind.

**5. The bridge bypasses the frozen stock policy on rejection.** The bridge validates the route against dsh-bot's gate first, then calls the stock tool. If stock refuses with its frozen-policy error, the worker is spawned directly through the host — the same `startActivation` stock would have called, with the same request (cwd, prompt, the chosen route, the forwarded reasoning effort) — and the tool result carries a one-line notice that the chat's frozen stock policy was bypassed per the dsh-bot setting; the stock render text stays and the notice follows it. Pure inheritance stays exempt exactly as before. The bypass is licensed by one of two authorities, never by "the command happens to be unlocked" alone: with the allowed list non-empty, the settings gate licenses every route it accepted; with the list empty, only the command's CURRENT allowlist does — `all` allows every route, `subset` only its own routes, `locked` none — so a stale chat gets the remedy without widening what the user's command allowlist excludes. Without the direct-spawn seam wired (an older host, a test double), or for an unlicensed route, the frozen rejection is restated exactly as ADR-0037 recorded it.

**This diverges from ADR-0037 section 8 (iii)**, whose remedy for a frozen chat was "open a new chat". With the seam wired that remedy is no longer needed on the bridge path.

**6. The allowed list is mirrored into the stock row so new chats agree.** When the list is non-empty the stock model-selection row is written as enabled with exactly those routes — but only when the row does not already carry that set, so the write is idempotent and never fights a concurrent writer. When the list is empty the row is left untouched. The mirror runs at startup, when the plugin's own settings document changes, and lazily before every spawn (a no-op when already in sync); a failed write is reported once and retried on the next run. It goes through the same write gate as every other row write, so it stops at teardown like the rest, and the removal seam is unchanged. Interplay with the command's reconcile is as ADR-0037 designed it: while the command is locked the reconcile never reads the row; while it is unlocked a row whose route set differs from what the command last wrote is treated as an external edit and adopted as the command's explicit subset — which is exactly what a settings-page edit is.

## Relationship to ADR-0037

ADR-0037 is **partly superseded**, not retired. Its lock (one profile-wide state, fail-closed default), its `all` projection, its revision-guarded write, its removal seam and its reconcile all stand and are untouched. What 0039 replaces: section 5's scope ("never rewrites a running session's policy") no longer describes dsh-bot's own spawn paths or the bridge — the plugin's settings apply to them at spawn time; and section 8 (iii)'s remedy ("open a new chat") is replaced by the direct-spawn bypass whenever a route has passed dsh-bot's gate. The command lock remains authoritative whenever the allowed list is empty.

## Consequences

- Two sources of routes when the list is empty (the command decides, as before) and one when it is non-empty (the settings decide). The card hint says so in one sentence.
- Because the mirror is a row edit the command's reconcile treats as external, a profile whose command mode was `all` and whose allowed list is later made non-empty will read as `subset` after the next reconcile. That is the command's own rule for row edits, now reachable from the settings card; it is named here rather than hidden.
- The bypass spawns a worker stock would have refused. dsh-bot vouches for that route: it passed the plugin's gate, or the command's current allowlist names it. On the direct path the stock request's preset choice is not forwarded, because stock maps it through its own preset table; cwd, prompt, description, route and effort are.
- The mirror compares before writing, so a command unlock that rewrites the row is honoured until the next dsh-bot spawn re-mirrors the list — at that point the settings are authoritative again, by the rule above.
- The settings card's route fields degrade to free text on a host that does not serve the catalog; a free-text route is validated the same way (one provider/model pair per token, one bad token blocks the save).

## Alternatives

1. **Keep the command as the only mechanism** — the status quo; rejected by the owner's instruction, and it never fixed the running chat.
2. **Only mirror into the stock row, keep no gate of our own** — new chats would agree, running chats never would (stock's per-chat copy is write-once), and the stock verb's refusal would still need "open a new chat".
3. **Retire the command lock entirely** — a regression of ADR-0037's fail-closed default for every profile that never fills the list.
4. **Per-session settings** — stock samples the row once per chat and offers no refresh, so per-session state cannot govern what stock allows; the same reason ADR-0037 rejected a per-session lock.

## Traceability

- Code: `src/core/model-route-gate.ts` (the gate, pure), `src/adapter/model-route-settings-sync.ts` (the row mirror, pure over three seams), `src/adapter/cordis-dsh-host.ts` (`spawnWorker`, `spawnDispatcher`, `spawnWorkerDirect`), `src/adapter/stock-worker-model-default.ts` (the bridge), `src/core/tools.ts` (the `spawn_dispatcher` gate), `src/plugin.ts` (the five Config fields and the live wiring), `src/client/` (the card: store kinds, route controls, catalog feed, locale).
- Tests: `test/model-route-gate.test.ts`, `test/model-route-settings-sync.test.ts`, `test/stock-worker-model-default-fallback.test.ts`; the pinned field and locale lists in `test/client-settings-card.test.ts` and `test/client-face-scaffold.test.ts`.
- Research: [docs/research/dsh-plugin-settings-model-routes.md](../research/dsh-plugin-settings-model-routes.md).
