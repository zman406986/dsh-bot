# 307 — Upstream: dsh-file-reference-local throws on `fiber.dispose().catch` at agent/disposed

**Status:** deferred (upstream dsh 0.2.2-rc.1 defect; not a dsh-bot defect, no local fix)
**Labels:** ready-for-human
**Type:** bug
**Severity:** P3
**Ship blocker:** no

## Problem and impact

Every dsh teardown that disposes a session agent logs one host warning:

```
[host-log ... warn agent-registry] agent "session-...": agent/disposed listener threw: TypeError: Cannot read properties of undefined (reading 'catch')
```

It is log noise only. The agent-registry catches the listener throw, disposal continues, and the model-choice settings row is unaffected. But it makes every plugin-enabled teardown look broken, and it was reported as a dsh-bot defect (2026-11-30 E2E re-test) because a stock-profile control appeared to have no such line.

## Evidence

Exact stack observed on the installed host (dsh 0.2.2-rc.1), copied from `.scratch/diag-2026-11-30/out-trace/dsh.err.log`:

```
TypeError: Cannot read properties of undefined (reading 'catch')
    at disposePrompt (file:///C:/Users/TZ/AppData/Roaming/npm/node_modules/@deepseek-ai/dsh/node_modules/@deepseek-ai/dsh-file-reference-local/lib/index.js:356:32)
    at Object.<anonymous> (.../dsh-file-reference-local/lib/index.js:371:4)
    at Proxy.emitDisposed (.../dsh-agent/lib/index.js:685:21)
    at Proxy.detachEntered (.../dsh-agent/lib/index.js:675:8)
    at detach (.../dsh-agent/lib/index.js:664:9)
    at .../dsh-agent-loop/lib/index.js:1503:18
```

- The throwing listener is the host's file-reference plugin, not dsh-bot: its `agent/disposed` listener calls `disposePrompt(agent)` (lib/index.js:371), which does `const task = fiber.dispose().catch(...)` (lib/index.js:356). Cordis `Fiber.dispose()` returns `undefined` when the fiber is already disposed, so `.catch` on undefined throws.
- The prompt fiber is always already disposed at that point: `dsh-agent-loop`'s teardown disposes `machine.scope` (the agent's ctx) before `detachAgent()` emits `agent/disposed` (lib/index.js:1493 vs :1503). The file-reference prompt section was installed with `agent.ctx.inject(["systemPrompt", "tools"], ...)` (dsh-file-reference-local lib/index.js:342), i.e. as a child of that disposed scope; a scratch probe read `fiber.state === 4` (disposed) at listener time.
- **The earlier stock-profile control was false.** `.scratch/verify-2026-11-30/run-case.mjs` passes `REPRO_PATCHES: ''` in stock mode and therefore never loads `dev/e2e-diagnostics.patch.yml`, the exporter that forwards host logger records to stderr as `[host-log ...]` lines. With that exporter loaded in a stock profile and **no dsh-bot code loaded at all**, the identical TypeError line appears on `session/create` → SIGTERM (scratch run `out-stock-fiber-probe2`, 2026-11-30). So the absence of the line in the stock control was an artifact of the missing exporter, not a difference caused by this plugin.
- No dsh-bot frames are in the stack. A dsh-bot `agent/disposed` listener exists, but it is not the thrower.

## Why this is not fixed here

Fixing it needs a host change: guard the return value (`void Promise.resolve(fiber.dispose()).catch(...)`) or try/catch around the dispose, or drop the map entry from the dispose path. The plausible in-repo workarounds were rejected by the dispatcher on 2026-11-30: monkey-patching cordis `Fiber.prototype.dispose`, reaching into `fileReferences.promptFibers`, or replacing the host `file-reference-local` row with a vendored copy. All are host-internal patching, out of scope for a plugin, and would break on the next dsh update.

## Reproduction

1. Stock dsh 0.2.2-rc.1 profile (no dsh-bot patch), with the host logger exporter from `dev/e2e-diagnostics.patch.yml` loaded.
2. Create one session (which creates an agent), then SIGTERM.
3. Observe the `agent/disposed listener threw: TypeError ... reading 'catch'` warning in stderr.

Recommendation: report upstream with the stack above; keep the line out of dsh-bot acceptance criteria until then.
