import type { RebuildReport } from "../core/durability.js";























export const RESTART_NOTICE_HEADING = "## Restart";






export const RESTART_DEGRADED_NOTICE =
  "Worker records from before the restart could not be read. " +
  "Nothing was restored and nothing was replayed.";


export function restartUnknownStateLine(
  count: number,
  ids: readonly string[],
  refs: readonly string[],
): string {
  return (
    `Before the last restart, ${count} worker(s) were still running: ` +
    `${ids.join(", ")}. Their state is unknown — nothing was replayed. ` +
    `Transcripts: ${refs.join(", ")}.`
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
      ),
    );
  }
  if (report.restored.length > 0) {
    lines.push(restartRestoredLine(report.restored.length));
  }
  if (lines.length === 0) return null;
  return [RESTART_NOTICE_HEADING, ...lines].join("\n");
}
