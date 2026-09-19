import { ROSTER_SETTINGS_KEY, type RosterSnapshot } from "../core/roster-snapshot.js";
import type { SettingsOwnerScopeLike } from "./settings-section.js";





















































export interface RosterChannelStats {
  
  readonly attached: boolean;
  
  readonly writes: number;
  
  readonly failures: number;
  



  readonly asyncFailures: number;
  
  readonly skipped: number;
}








export const ROSTER_SESSION_KEY_PREFIX = "roster.";


export function rosterSessionKey(sessionId: string): string {
  return `${ROSTER_SESSION_KEY_PREFIX}${sessionId}`;
}






export function sessionOfRosterKey(key: string): string | null {
  return key.startsWith(ROSTER_SESSION_KEY_PREFIX)
    ? key.slice(ROSTER_SESSION_KEY_PREFIX.length)
    : null;
}

export interface SettingsRosterChannel {
  
  attach(scope: SettingsOwnerScopeLike): void;
  






  publish(snapshot: RosterSnapshot): void;
  






  clearSession(sessionId: string): void;
  



  clearAllSessions(): void;
  
  readonly lastSnapshot: RosterSnapshot | null;
  
  readonly stats: RosterChannelStats;
}

export function createSettingsRosterChannel(): SettingsRosterChannel {
  let scope: SettingsOwnerScopeLike | null = null;
  let lastSnapshot: RosterSnapshot | null = null;
  const writtenSessions = new Set<string>();
  const stats = {
    attached: false,
    writes: 0,
    failures: 0,
    asyncFailures: 0,
    skipped: 0,
  };

  







  function write(document: Record<string, unknown>): boolean {
    if (scope === null || typeof scope.update !== "function") {
      stats.skipped += 1;
      return false;
    }
    let result: unknown;
    try {
      result = scope.update(document);
    } catch {
      stats.failures += 1;
      return false;
    }
    stats.writes += 1;
    if (
      typeof result === "object" &&
      result !== null &&
      typeof (result as PromiseLike<unknown>).then === "function"
    ) {
      void Promise.resolve(result).then(undefined, () => {
        stats.asyncFailures += 1;
      });
    }
    return true;
  }

  








  function publishDocument(snapshot: RosterSnapshot): void {
    writtenSessions.add(snapshot.dispatcherSessionId);
    write({
      [ROSTER_SETTINGS_KEY]: snapshot,
      [rosterSessionKey(snapshot.dispatcherSessionId)]: snapshot,
    });
  }

  return {
    attach(attached: SettingsOwnerScopeLike): void {
      scope = attached;
      stats.attached = true;
      
      
      if (lastSnapshot !== null) publishDocument(lastSnapshot);
    },
    publish(snapshot: RosterSnapshot) {
      lastSnapshot = snapshot;
      publishDocument(snapshot);
    },
    clearSession(sessionId) {
      if (typeof sessionId !== "string" || sessionId.length === 0) return;
      write({ [rosterSessionKey(sessionId)]: null });
    },
    clearAllSessions() {
      for (const sessionId of [...writtenSessions]) {
        write({ [rosterSessionKey(sessionId)]: null });
      }
    },
    get lastSnapshot(): RosterSnapshot | null {
      return lastSnapshot;
    },
    stats,
  };
}
