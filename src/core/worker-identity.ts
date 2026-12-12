/**
 * Worker identity alignment with the stock Agent teamwork board.
 *
 * The stock board resolves a task owner through
 * `subagents.namesOf(caller).self`; when that value equals the caller's
 * Session id the board omits `ownerName` and displays `ownerName ?? ownerId`.
 * dsh-bot therefore persists exactly that value as the worker's stock name and
 * displays `name ?? workerId` wherever a native identity is shown. A missing
 * name is never invented: the Session id is the honest fallback.
 */

/**
 * The name the stock board would record as `ownerName`, or `null` when the
 * stock service supplied none (or only echoed the Session id, which the board
 * treats as an absent ownerName).
 */
export function workerNameFromStock(
  workerId: string,
  name: string | null | undefined,
): string | null {
  if (typeof name !== "string") return null;
  const trimmed = name.trim();
  if (trimmed.length === 0 || trimmed === workerId) return null;
  return trimmed;
}

/** The label the board shows for a member: `ownerName ?? ownerId`. */
export function workerIdentityLabel(
  name: string | null | undefined,
  workerId: string,
): string {
  if (typeof name !== "string") return workerId;
  const trimmed = name.trim();
  return trimmed.length === 0 ? workerId : trimmed;
}
