






export const EMPTY_WORKER_REPORT_PLACEHOLDER =
  "(no text output — the worker finished without a final answer)";


export const EMPTY_WORKER_ERROR_REPORT = "worker failed with no message";




export function normalizeWorkerReport(raw: string | undefined | null): string {
  if (raw === undefined || raw === null) return EMPTY_WORKER_REPORT_PLACEHOLDER;
  const trimmed = raw.trim();
  if (trimmed.length === 0) return EMPTY_WORKER_REPORT_PLACEHOLDER;
  return trimmed;
}




export function normalizeWorkerErrorReport(
  message: string | undefined | null,
): string {
  if (message === undefined || message === null) return EMPTY_WORKER_ERROR_REPORT;
  const trimmed = message.trim();
  if (trimmed.length === 0) return EMPTY_WORKER_ERROR_REPORT;
  return trimmed;
}
