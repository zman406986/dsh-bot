


























export interface ModelChoiceRoute {
  provider: string;
  model: string;
}


export type ModelChoiceRouteListResult =
  | { kind: "omitted" }
  | { kind: "routes"; routes: ModelChoiceRoute[] }
  | { kind: "error"; message: string };


const ROUTE_SHAPE =
  '"provider/model" (exactly one slash, non-empty provider and model, no whitespace inside either side)';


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








export function parseRouteToken(token: string): ModelChoiceRoute | Error {
  if (typeof token !== "string") return invalidToken(token);
  const trimmed = token.trim();
  if (trimmed === "") return invalidToken(trimmed);

  
  
  if (/\s/.test(trimmed)) return invalidToken(trimmed);

  const parts = trimmed.split("/");
  
  if (parts.length !== 2) return invalidToken(trimmed);

  const provider = parts[0] ?? "";
  const model = parts[1] ?? "";
  if (provider === "" || model === "") return invalidToken(trimmed);

  return { provider, model };
}


function splitTokens(segment: string): string[] {
  return segment
    .split(/[\s,]+/)
    .map((token) => token.trim())
    .filter((token) => token !== "");
}










export function parseRouteList(
  input: string | readonly string[] | undefined,
): ModelChoiceRouteListResult {
  if (input === undefined) return { kind: "omitted" };

  const tokens: string[] = [];
  if (typeof input === "string") {
    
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


export function formatRoute(route: ModelChoiceRoute): string {
  return `${route.provider}/${route.model}`;
}








export function formatRouteList(routes: readonly ModelChoiceRoute[]): string {
  return routes.map((route) => formatRoute(route)).join(", ");
}
