
























export type LookupFn = (key: string) => string;







export function formatTemplate(
  template: string,
  values: Readonly<Record<string, string>>,
): string {
  return template.replace(/\{([a-z]+)\}/g, (match, key: string) =>
    key in values ? (values[key] as string) : match,
  );
}








export function formatCount(
  lookup: LookupFn,
  keyBase: string,
  count: number,
): string {
  const form = count === 1 ? "one" : "other";
  return formatTemplate(lookup(`${keyBase}.${form}`), {
    count: String(count),
  });
}





export function formatDuration(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const days = Math.floor(totalSeconds / 86_400);
  const hours = Math.floor((totalSeconds % 86_400) / 3_600);
  const minutes = Math.floor((totalSeconds % 3_600) / 60);
  const seconds = totalSeconds % 60;
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  if (minutes > 0) return `${minutes}m ${seconds}s`;
  return `${seconds}s`;
}


export const FACT_SEPARATOR = "\u0020\u00b7\u0020";






export function selectFacts(
  facts: readonly (string | null | undefined)[],
): string[] {
  const selected: string[] = [];
  const seen = new Set<string>();
  for (const fact of facts) {
    if (selected.length >= 2) break;
    if (typeof fact !== "string") continue;
    const text = fact.trim();
    if (text.length === 0 || seen.has(text)) continue;
    seen.add(text);
    selected.push(text);
  }
  return selected;
}


export function formatFacts(
  facts: readonly (string | null | undefined)[],
): string {
  return selectFacts(facts).join(FACT_SEPARATOR);
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;


function tail(raw: string, n: number): string {
  return raw.length <= n ? raw : raw.slice(-n);
}













export function shortRef(id: string, kind?: string | null): string {
  const raw = id.trim();
  if (raw.length === 0) return "";
  if (UUID_RE.test(raw)) {
    return `${kind ?? "worker"} …${tail(raw, 4)}`;
  }
  const prefixed = /^(session|worker|todo|dispatcher|agent|w)-(.+)$/.exec(raw);
  if (prefixed !== null) {
    const prefix = prefixed[1] ?? "";
    const rest = prefixed[2] ?? "";
    const label = prefix === "w" ? "worker" : prefix;
    if (label === "session") return `session …${tail(rest, 4)}`;
    if (rest.length <= 12) return `${label} ${rest}`;
    return `${label} …${tail(rest, 4)}`;
  }
  if (raw.length >= 24 || /^[0-9a-f]{12,}$/i.test(raw)) {
    return `${kind ?? "worker"} …${tail(raw, 4)}`;
  }
  const label =
    typeof kind === "string" && kind.trim().length > 0 ? kind.trim() : null;
  return label === null ? raw : `${label} ${raw}`;
}


export interface DisplaySubjectInput {
  readonly title?: string | null;
  readonly id?: string | null;
  readonly kind?: string | null;
}





export function displaySubject(input: DisplaySubjectInput): string | null {
  const title =
    typeof input.title === "string" ? input.title.trim() : "";
  if (title.length > 0) return title;
  const id = typeof input.id === "string" ? input.id.trim() : "";
  if (id.length === 0) return null;
  const kind =
    typeof input.kind === "string" && input.kind.trim().length > 0
      ? input.kind.trim()
      : null;
  return shortRef(id, kind);
}


export type StatusWord =
  | "starting"
  | "working"
  | "adjusting"
  | "done"
  | "failed"
  | "stopped";

const STATUS_WORD_BY_RAW: Readonly<Record<string, StatusWord>> = {
  spawned: "starting",
  running: "working",
  steering: "adjusting",
  completed: "done",
  error: "failed",
  aborted: "stopped",
};






export function statusWord(status: string | null | undefined): StatusWord | null {
  if (typeof status !== "string") return null;
  return STATUS_WORD_BY_RAW[status] ?? null;
}


export function statusWordKey(
  status: string | null | undefined,
): string | null {
  const word = statusWord(status);
  return word === null ? null : `status.${word}`;
}
