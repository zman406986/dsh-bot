/**
 * Composer model menu — client payload parsing (ADR-0038, menu-tier cleanup
 * 2026-12-01). The host sends a ROLE-SCOPED answer: both columns for a root
 * dispatcher, the subagent column alone for a spawned team leader. The client
 * must render exactly the columns it was given — no filler column — so the
 * parser is the seam that decides the board's shape. (The decision itself is
 * pinned in test/model-menu.test.ts; this file pins what the client reads.)
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { parseModelMenuPayload } from "../src/client/model-menu.js";

const WORKER_COLUMN = { default: null, selected: null, options: [] };
const DISPATCHER_COLUMN = {
  default: { provider: "prov-a", model: "alpha" },
  selected: null,
  options: [{ provider: "prov-a", model: "alpha", label: "Alpha" }],
};

function payload(columns: Record<string, unknown>, role?: string): unknown {
  return {
    ok: true,
    sessionId: "session-1",
    eligible: true,
    policy: { enabled: true },
    columns,
    ...(role === undefined ? {} : { role }),
  };
}

describe("client model menu payload — role-scoped columns", () => {
  it("reads a team leader's one-column answer as the subagent column only", () => {
    const parsed = parseModelMenuPayload(
      payload({ worker: WORKER_COLUMN }, "team-leader"),
      "session-1",
    );
    assert.ok(parsed, "the answer parses");
    assert.ok(parsed.snapshot, "eligible answer carries a snapshot");
    assert.equal(parsed.snapshot.role, "team-leader");
    assert.deepEqual(parsed.snapshot.columnKinds, ["worker"]);
    assert.equal(parsed.snapshot.columns.dispatcher, undefined);
    assert.ok(parsed.snapshot.columns.worker);
  });

  it("reads a root dispatcher's two-column answer in display order", () => {
    const parsed = parseModelMenuPayload(
      payload({ dispatcher: DISPATCHER_COLUMN, worker: WORKER_COLUMN }, "dispatcher"),
      "session-1",
    );
    assert.ok(parsed?.snapshot);
    assert.equal(parsed.snapshot.role, "dispatcher");
    assert.deepEqual(parsed.snapshot.columnKinds, ["dispatcher", "worker"]);
    assert.equal(parsed.snapshot.columns.dispatcher?.selected, null);
  });

  it("infers the role for an older host that predates the field", () => {
    const twoColumns = parseModelMenuPayload(
      payload({ dispatcher: DISPATCHER_COLUMN, worker: WORKER_COLUMN }),
      "session-1",
    );
    assert.equal(twoColumns?.snapshot?.role, "dispatcher");
    // A one-column answer without a role field can only be a team leader's.
    const oneColumn = parseModelMenuPayload(payload({ worker: WORKER_COLUMN }), "session-1");
    assert.equal(oneColumn?.snapshot?.role, "team-leader");
  });

  it("rejects an empty column record, an unknown role, and a foreign session", () => {
    assert.equal(parseModelMenuPayload(payload({}, "dispatcher"), "session-1"), null);
    assert.equal(
      parseModelMenuPayload(payload({ worker: WORKER_COLUMN }, "root"), "session-1"),
      null,
    );
    assert.equal(
      parseModelMenuPayload(payload({ worker: WORKER_COLUMN }), "session-2"),
      null,
    );
  });
});
