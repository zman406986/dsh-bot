import type { RebuildReport } from "../core/durability.js";
























export const RESTART_NOTICE_HEADING = "## Restart";






export const RESTART_NOTICE_SUMMARY =
  "Restart: worker state from before the last restart";






export const RESTART_DEGRADED_NOTICE =
  "Worker records from before the restart could not be read. " +
  "Nothing was restored and nothing was replayed.";










export function restartUnknownStateLine(
  count: number,
  ids: readonly string[],
  refs: readonly string[],
  streamKeys: readonly string[],
): string {
  const history =
    `Before the last restart, ${count} worker(s) were still running: ` +
    `${ids.join(", ")}. Their state is unknown — nothing was replayed. ` +
    `Transcripts: ${refs.join(", ")}.`;
  if (streamKeys.length === 0) return history;
  return (
    history +
    ` Stream(s) ${streamKeys.join(", ")} are held by them, so re-dispatching ` +
    `onto those streams is refused. If one is still a live child, stop it ` +
    `with interrupt_agent; when there is no live child, the plugin's restart ` +
    `sweep releases the stale hold. Otherwise dispatch under a new stream ` +
    `key.`
  );
}


export function restartRestoredLine(count: number): string {
  return (
    `Restored ${count} finished worker(s) from before the restart; ` +
    `anything undelivered will be reported on the next wake.`
  );
}








export function assembleRestartNotice(
  report: RebuildReport,
  remainingHolds: RebuildReport["unknownState"],
): string | null {
  const lines: string[] = [];
  if (report.unknownState.length > 0) {
    
    
    const refs = report.unknownState.map(
      (worker) => worker.transcriptRef ?? worker.workerId,
    );
    lines.push(
      restartUnknownStateLine(
        report.unknownState.length,
        report.unknownState.map((worker) => worker.workerId),
        refs,
        remainingHolds.map((worker) => worker.streamKey),
      ),
    );
  }
  if (report.restored.length > 0) {
    lines.push(restartRestoredLine(report.restored.length));
  }
  if (lines.length === 0) return null;
  return [RESTART_NOTICE_HEADING, ...lines].join("\n");
}
