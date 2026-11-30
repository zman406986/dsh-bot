# 308 — False restore-failure warning on a fast second signal

**Status:** resolved (2026-11-30 — durable profile-patch verification shipped; see Fix)
**Labels:** ready-for-agent
**Type:** bug
**Severity:** P2
**Ship blocker:** no

## Problem and impact

With a throwaway `DSH_HOME`, a plugin-enabled profile and the real installed dsh, unlock model choice so `subagent-model-selection-settings` is widened, then send SIGINT followed by a second SIGINT at about +120 ms. The process stops promptly and the durable row ends restored (`enabled: false`, `allowedModels: []`), but stderr logs:

```
model-choice settings restore: writing the DSH settings row subagent-model-selection-settings failed after one conflict retry (cannot get required service "configEditor" in inactive context); the row may still grant the stale allowlist. Recovery: ...
```

That warning is false: the row was restored. Operators reading the log would think the lock leaked when it did not. Evidence: `.scratch/verify-2026-11-30/out-neutral-sigint2/report.txt` (second signal at +144 ms, row `{"enabled":false,"routes":[]}`, warning present).

## Root cause

`dsh-settings`'s `update` is `write()` → `configEditor.edit()` (atomic patch write + loader reconcile) **then** `this.describe()` as a post-write readback (dsh-settings lib/index.js:470-472, 536). A second signal hands the process to dsh's shutdown controller at once; the controller deactivates `configEditor`/the settings entry in the window between the atomic write and the readback. `update` then rejects with `cannot get required service "configEditor" in inactive context` even though the write landed and the row is already restored. The teardown restore treated every rejection as "the row may still grant the stale allowlist" without checking the durable row.

## Fix

- The settings seam captures the active profile patch path at apply time, while `profileContext` is alive (`resolveProfilePatchPath` in [plugin.ts](../../src/plugin.ts)), and exposes `inspectDurable()`, which reads and parses that file with no live service.
- `restoreSubagentModelSelectionSettings` now verifies a **rejected or timed-out** restore write against the durable patch row before warning:
  - target payload present → `restored-boot`/`restored-neutral` with no warning;
  - row absent → `left-absent` with no warning (nothing can be granted);
  - row invalid → an accurate invalid-row warning;
  - row widened or unreadable → the warning stays, now quoting the durable state.
- The patch reader accepts only the block style the host's config editor writes; flow collections, anchors, block scalars, multiple documents, duplicate rows and non-row documents answer `unreadable` (which keeps the conservative warning). It never guesses.
- The +30 ms edge is unchanged and deliberately left as a documented residual: there the row really does stay widened and the warning is accurate. Closing it would mean waiting out the restore before the impatient second-signal handover.

## Verification

- [test/model-choice-durable-restore.test.ts](../../test/model-choice-durable-restore.test.ts): 15 cases — block-row parsing (neutral, widened, quoted id/name, comments), absent inputs, duplicate/flow/mapping refusals, invalid classification, seam durable read from a temp file and no-path fallback, failed-write + target (silent `restored-neutral`), failed-write + boot target (silent `restored-boot`), failed-write + widened (warning), failed-write + unreadable (honest warning), failed-write + absent (silent), timed-out + target (silent), timed-out + widened (warning).
- Real installed-host re-run on the fixed tree, SIGINT gap 133 ms: `ROW VALUE {"enabled":false,"routes":[]} MATCH=true`, `RESTORE-FAILURE LINES IN STDERR: 0`; SIGINT gap 30 ms: row stays widened and the warning appears with the durable state quoted.
