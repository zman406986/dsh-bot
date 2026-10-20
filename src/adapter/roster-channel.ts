










export const ROSTER_SESSION_KEY_PREFIX = "roster.";


export function rosterSessionKey(sessionId: string): string {
  return `${ROSTER_SESSION_KEY_PREFIX}${sessionId}`;
}






export function sessionOfRosterKey(key: string): string | null {
  return key.startsWith(ROSTER_SESSION_KEY_PREFIX)
    ? key.slice(ROSTER_SESSION_KEY_PREFIX.length)
    : null;
}
