/**
 * Defensive-coding audit: a recoverable registry read must not refuse the
 * worker spawn. The fixed deny list and the execution guard are both safe
 * barrier seams; only a host with neither may refuse.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  applyWorkerComposition,
  type WorkerCompositionContext,
} from "../src/worker/preset.js";
import { createWorkerAgentDef } from "../src/worker/agent-def.js";

type Guard = (execution: unknown) => string | { readonly reason: string } | undefined;

describe("worker composition defensive audit", () => {
  it("falls back to tools.guard() when restrict() is unavailable", () => {
    const guards: Guard[] = [];
    const warnings: string[] = [];
    const ctx = {
      tools: {
        getAll: () => [{ name: "deliver_result" }, { name: "read" }],
        guard: (guard: Guard) => {
          guards.push(guard);
          return () => {};
        },
      },
    } as unknown as WorkerCompositionContext;

    const applied = applyWorkerComposition(ctx, createWorkerAgentDef(), {}, [], (message) =>
      warnings.push(message),
    );

    assert.equal(applied, 1);
    assert.equal(guards.length, 1);
    assert.ok(warnings.some((line) => /restrict\(\) is unavailable/u.test(line)));
    assert.ok(guards[0]!({ name: "spawn_dispatcher" }));
    assert.ok(guards[0]!({ name: "present" }));
    assert.equal(guards[0]!({ name: "send_message" }), undefined);
  });

  it("applies the fixed deny list to an unreadable legacy listing when restrict() accepts it", () => {
    const restrictions: Array<{ readonly deny: readonly string[] }> = [];
    const warnings: string[] = [];
    const ctx = {
      tools: {
        schemas: () => {
          throw new Error("listing exploded");
        },
        restrict: (filter: { readonly deny: readonly string[] }) => {
          restrictions.push(filter);
          return () => {};
        },
      },
    } as unknown as WorkerCompositionContext;

    applyWorkerComposition(ctx, createWorkerAgentDef(), {}, [], (message) => warnings.push(message));

    assert.equal(restrictions.length, 1);
    assert.ok((restrictions[0]?.deny.length ?? 0) > 10);
    assert.ok(warnings.some((line) => /unreadable \(threw\).*fixed deny list/u.test(line)));
  });

  it("continues when the trusted scoped listing is empty at composition", () => {
    const warnings: string[] = [];
    const ctx = {
      tools: {
        schemas: () => [],
        restrict: () => () => {},
      },
    } as unknown as WorkerCompositionContext;

    assert.doesNotThrow(() =>
      applyWorkerComposition(ctx, createWorkerAgentDef(), {}, [], (message) => warnings.push(message)),
    );
    assert.ok(warnings.some((line) => /scoped tool set is empty at composition/u.test(line)));
  });

  it("preserves the registry error when restrict() fails and no guard exists", () => {
    const ctx = {
      tools: {
        getAll: () => [{ name: "deliver_result" }],
        restrict: () => {
          throw new Error("restrict exploded");
        },
      },
    } as unknown as WorkerCompositionContext;

    assert.throws(() => applyWorkerComposition(ctx, createWorkerAgentDef(), {}), /restrict exploded/u);
  });
});
