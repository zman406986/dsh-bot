




















export const REPORT_CLAMP_CHARS = 4000;


export const ERROR_CLAMP_CHARS = 1200;


export const CHECK_ACTIVITY_CHARS = 200;








export const RECENT_RESULT_EXCERPT_CHARS = 300;


export const TOOL_RESULT_SUMMARY_MAX_ROWS = 20;


export function emptyReportPlaceholder(): string {
  return "(The worker finished but produced no text output. See the transcript for details.)";
}


export function abortedReportBody(): string {
  return "(Stopped before completion. No report.)";
}


export function truncationMarker(shown: number, total: number, transcriptRef: string | null): string {
  const pointer =
    transcriptRef !== null && transcriptRef.length > 0
      ? ` Full transcript: ${transcriptRef}`
      : "";
  return `…\n[report truncated: ${shown} of ${total} characters.${pointer}]`;
}





export function clampReport(
  raw: string | null | undefined,
  options?: {
    limit?: number;
    transcriptRef?: string | null;
  },
): string {
  const limit = options?.limit ?? REPORT_CLAMP_CHARS;
  const transcriptRef = options?.transcriptRef ?? null;
  const text = (raw ?? "").trim();
  if (text.length === 0) return emptyReportPlaceholder();
  if (text.length <= limit) return text;
  const kept = text.slice(0, limit);
  return `${kept}${truncationMarker(limit, text.length, transcriptRef)}`;
}







const EMPTY_ERROR_MARKER = "worker failed with no message";






export function emptyErrorReportBody(
  transcriptRef: string | null = null,
): string {
  const pointer =
    transcriptRef !== null && transcriptRef.length > 0
      ? ` Full transcript: ${transcriptRef}`
      : "";
  return `Worker failed. No error message was recorded.${pointer}`;
}


export function clampError(
  raw: string | null | undefined,
  options?: { limit?: number },
): string {
  const limit = options?.limit ?? ERROR_CLAMP_CHARS;
  const text = (raw ?? "").trim();
  if (text.length === 0) return "No error message was recorded.";
  if (text.length <= limit) return text;
  return `${text.slice(0, limit)}…\n[error truncated: ${limit} of ${text.length} characters.]`;
}















export function formatWakeReportBody(
  status: "completed" | "error" | "aborted",
  report: string | null | undefined,
  transcriptRef: string | null = null,
): string {
  if (status === "aborted") {
    const text = (report ?? "").trim();
    if (
      text.length === 0 ||
      text === emptyReportPlaceholder() ||
      text === abortedReportBody()
    ) {
      return abortedReportBody();
    }
    return `Worker stopped before completion. Partial report:\n${clampReport(text, { transcriptRef })}`;
  }
  if (status === "error") {
    const text = (report ?? "").trim();
    if (
      text.length === 0 ||
      text === emptyReportPlaceholder() ||
      text === EMPTY_ERROR_MARKER
    ) {
      return emptyErrorReportBody(transcriptRef);
    }
    return `Worker failed:\n${clampError(text)}`;
  }
  return clampReport(report, { transcriptRef });
}


export function clampActivity(
  raw: string | null | undefined,
  limit: number = CHECK_ACTIVITY_CHARS,
): string | null {
  if (raw === undefined || raw === null) return null;
  const text = raw.trim();
  if (text.length === 0) return null;
  if (text.length <= limit) return text;
  return `${text.slice(0, limit)}…`;
}








export function clampRecentResultExcerpt(
  raw: string | null | undefined,
  limit: number = RECENT_RESULT_EXCERPT_CHARS,
): string | null {
  if (raw === undefined || raw === null) return null;
  const text = raw.trim();
  if (text.length === 0) return null;
  if (text.length <= limit) return text;
  return `${text.slice(0, limit - 1)}…`;
}
