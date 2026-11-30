/**
 * Pure route-token parsing for the model-choice surfaces.
 *
 * Every model-choice entry point — command, tool argument, settings form —
 * speaks the same `provider/model` vocabulary. This module is the single
 * parser for that vocabulary: no dsh imports, no catalog lookup, no provider
 * allowlist, no I/O. Whether a parsed provider still exists is the adapter's
 * question, asked separately.
 *
 * The contract, in one place:
 *
 * - A token is `provider/model` with EXACTLY one slash; provider and model are
 *   non-empty with no whitespace, and only edge whitespace is trimmed. Case is
 *   preserved.
 * - A list splits on commas and whitespace. Any invalid token rejects the
 *   whole list with a message naming that token and the expected shape.
 * - `undefined`, `""`, and whitespace-only strings mean absence, i.e. "all
 *   mode" (`omitted`). An explicitly empty list (`[]`) or a non-empty string
 *   of separators only (",") is an error: "explicitly asked for nothing" is
 *   not the same request as "asked for everything".
 * - Duplicates collapse by provider+model, keeping the first occurrence.
 *
 * Nothing here validates a route against a live catalog, and nothing here
 * knows which provider ids exist.
 */

/** One explicitly chosen model route. */
export interface ModelChoiceRoute {
  provider: string;
  model: string;
}

/** What {@link parseRouteList} answers. */
export type ModelChoiceRouteListResult =
  | { kind: "omitted" }
  | { kind: "routes"; routes: ModelChoiceRoute[] }
  | { kind: "error"; message: string };

/** The shape every rejection names, so a caller can fix the token it sent. */
const ROUTE_SHAPE =
  '"provider/model" (exactly one slash, non-empty provider and model, no whitespace inside either side)';

/** The one hint both empty-input errors repeat. */
const LIST_HINT =
  'expected at least one "provider/model" token, or omit the option for all mode';

function quote(value: unknown): string {
  return typeof value === "string" ? `"${value}"` : String(value);
}

function invalidToken(token: unknown): Error {
  return new Error(
    `Invalid model route token ${quote(token)}: expected ${ROUTE_SHAPE}.`,
  );
}

/**
 * Parse one route token. Returns the trimmed `{provider, model}` or a plain
 * `Error` value (never a throw) whose message names the rejected token and
 * the expected shape. Keeping the failure as a value lets
 * {@link parseRouteList} reject the first bad token in a list without a
 * try/catch around every entry.
 */
export function parseRouteToken(token: string): ModelChoiceRoute | Error {
  if (typeof token !== "string") return invalidToken(token);
  const trimmed = token.trim();
  if (trimmed === "") return invalidToken(trimmed);

  // Only edge whitespace is trimmed; whitespace anywhere inside the token —
  // including around the slash — is not part of a valid route.
  if (/\s/.test(trimmed)) return invalidToken(trimmed);

  const parts = trimmed.split("/");
  // "Exactly one slash": zero or two-plus are both the same malformed shape.
  if (parts.length !== 2) return invalidToken(trimmed);

  const provider = parts[0] ?? "";
  const model = parts[1] ?? "";
  if (provider === "" || model === "") return invalidToken(trimmed);

  return { provider, model };
}

/** Split on commas and/or whitespace, dropping the empty pieces. */
function splitTokens(segment: string): string[] {
  return segment
    .split(/[\s,]+/)
    .map((token) => token.trim())
    .filter((token) => token !== "");
}

/**
 * Parse a whole route selection.
 *
 * `undefined` and whitespace-only strings are absence ("all mode"); an empty
 * array or a non-empty separators-only string is an explicit selection with
 * no routes, and therefore an error. Every token is validated before the
 * first duplicate is dropped, so a bad token always fails the list no matter
 * where it sits.
 */
export function parseRouteList(
  input: string | readonly string[] | undefined,
): ModelChoiceRouteListResult {
  if (input === undefined) return { kind: "omitted" };

  const tokens: string[] = [];
  if (typeof input === "string") {
    // Absence first: " " is not an explicit empty selection.
    if (input.trim() === "") return { kind: "omitted" };
    tokens.push(...splitTokens(input));
    if (tokens.length === 0) {
      return {
        kind: "error",
        message: `Model route list ${quote(input)} contains only separators: ${LIST_HINT}.`,
      };
    }
  } else {
    for (const entry of input) {
      if (typeof entry !== "string") {
        return { kind: "error", message: invalidToken(entry).message };
      }
      tokens.push(...splitTokens(entry));
    }
    if (tokens.length === 0) {
      return {
        kind: "error",
        message: `Model route list is an explicitly empty list (or only separators): ${LIST_HINT}.`,
      };
    }
  }

  const routes: ModelChoiceRoute[] = [];
  const seen = new Set<string>();
  for (const token of tokens) {
    const parsed = parseRouteToken(token);
    if (parsed instanceof Error) return { kind: "error", message: parsed.message };
    const key = formatRoute(parsed);
    if (seen.has(key)) continue;
    seen.add(key);
    routes.push(parsed);
  }
  return { kind: "routes", routes };
}

/** Render one normalized route as `provider/model`. */
export function formatRoute(route: ModelChoiceRoute): string {
  return `${route.provider}/${route.model}`;
}

/**
 * Render a list as comma+space separated `provider/model` tokens — the same
 * text {@link parseRouteList} reads back. An empty list renders as `""`,
 * which parses as `omitted` (all mode): the parser deliberately cannot tell
 * "nothing chosen" from "no choice given", so callers that must round-trip an
 * empty selection should send `[]` (an error by design) rather than `""`.
 */
export function formatRouteList(routes: readonly ModelChoiceRoute[]): string {
  return routes.map((route) => formatRoute(route)).join(", ");
}
