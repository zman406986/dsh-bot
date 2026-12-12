/**
 * Resolve the address a dispatcher uses for one of ITS workers (ADR-0041).
 *
 * Why this exists: the stock spawn ack hands the dispatcher a name
 * (`{kind:'activation', name}`, or `lead/agent-2` as a tree path), and the
 * settle notice is the only place a session id appeared. A stop must work at
 * the moment it matters — while the worker is still running — so the verb
 * accepts every address the dispatcher can actually hold: the session id, the
 * stock name, the path form the listing shows, and the plain title a human
 * would say out loud.
 *
 * Ambiguity is a refusal, never a guess. Candidates are narrowed to live
 * workers first (a finished worker with the same title must not steal a stop
 * aimed at a running one); several live matches answer `ambiguous` with the
 * labels so the model can disambiguate by id.
 */

import { isTerminalStatus, type WorkerSummary } from "./types.js";

/** One address, resolved against this dispatcher's own roster. */
export type WorkerAddressResolution =
  | { readonly kind: "resolved"; readonly workerId: string }
  | { readonly kind: "ambiguous"; readonly labels: readonly string[] }
  | { readonly kind: "absent" };

/** How a worker is named back to the model when two addresses collide. */
export function workerAddressLabel(worker: WorkerSummary): string {
  const name =
    typeof worker.name === "string" && worker.name.length > 0
      ? worker.name
      : worker.workerId;
  return name === worker.title ? name : `${name} — ${worker.title}`;
}

/** The last segment of a tree path (`lead/agent-2` → `agent-2`). */
function lastPathSegment(address: string): string | null {
  if (!address.includes("/")) return null;
  const segment = address.slice(address.lastIndexOf("/") + 1).trim();
  return segment.length === 0 ? null : segment;
}

/** Case-insensitive exact match on the human-facing title. */
function titleMatches(worker: WorkerSummary, address: string): boolean {
  return worker.title.trim().toLocaleLowerCase() === address.toLocaleLowerCase();
}

/**
 * Resolve `address` against `roster` (this dispatcher's own workers only).
 *
 * Order: exact session id → exact stock name → path form of that name →
 * unique title. Each step is exact; nothing is fuzzy-matched.
 */
export function resolveWorkerAddress(
  roster: readonly WorkerSummary[],
  address: string,
): WorkerAddressResolution {
  const wanted = address.trim();
  if (wanted.length === 0) return { kind: "absent" };

  const byId = roster.find((worker) => worker.workerId === wanted);
  if (byId !== undefined) return { kind: "resolved", workerId: byId.workerId };

  const byName = roster.find(
    (worker) =>
      typeof worker.name === "string" && worker.name === wanted,
  );
  if (byName !== undefined) return { kind: "resolved", workerId: byName.workerId };

  const segment = lastPathSegment(wanted);
  const pathMatches =
    segment === null
      ? []
      : roster.filter(
          (worker) =>
            typeof worker.name === "string" && worker.name === segment,
        );
  if (pathMatches.length === 1) {
    return { kind: "resolved", workerId: pathMatches[0]!.workerId };
  }
  if (pathMatches.length > 1) {
    return ambiguous(pathMatches);
  }

  const titleMatchesAll = roster.filter((worker) => titleMatches(worker, wanted));
  if (titleMatchesAll.length === 0) return { kind: "absent" };
  return ambiguous(titleMatchesAll);
}

/**
 * Narrow colliding candidates to the live ones, then decide.
 *
 * One live match resolves even when finished rows share the title (the stop
 * targets the running worker). Several live matches are `ambiguous`. With no
 * live match, a single finished candidate resolves and the core answers
 * `already-settled`; several stay ambiguous.
 */
function ambiguous(candidates: readonly WorkerSummary[]): WorkerAddressResolution {
  const live = candidates.filter((worker) => !isTerminalStatus(worker.status));
  if (live.length === 1) {
    return { kind: "resolved", workerId: live[0]!.workerId };
  }
  const pool = live.length > 0 ? live : candidates;
  if (pool.length === 1) {
    return { kind: "resolved", workerId: pool[0]!.workerId };
  }
  return { kind: "ambiguous", labels: pool.map(workerAddressLabel) };
}
