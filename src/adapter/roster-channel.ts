import { ROSTER_SETTINGS_KEY, type RosterSnapshot } from "../core/roster-snapshot.js";
import type { SettingsOwnerScopeLike } from "./settings-section.js";




































export interface RosterChannelStats {
  
  readonly attached: boolean;
  
  readonly writes: number;
  
  readonly failures: number;
  
  readonly skipped: number;
}

export interface SettingsRosterChannel {
  
  attach(scope: SettingsOwnerScopeLike): void;
  
  publish(snapshot: RosterSnapshot): void;
  
  readonly lastSnapshot: RosterSnapshot | null;
  
  readonly stats: RosterChannelStats;
}

export function createSettingsRosterChannel(): SettingsRosterChannel {
  let scope: SettingsOwnerScopeLike | null = null;
  let lastSnapshot: RosterSnapshot | null = null;
  const stats = { attached: false, writes: 0, failures: 0, skipped: 0 };

  function write(snapshot: RosterSnapshot): void {
    if (scope === null || typeof scope.update !== "function") {
      stats.skipped += 1;
      return;
    }
    try {
      scope.update({ [ROSTER_SETTINGS_KEY]: snapshot });
      stats.writes += 1;
    } catch {
      stats.failures += 1;
    }
  }

  return {
    attach(attached: SettingsOwnerScopeLike): void {
      scope = attached;
      stats.attached = true;
      
      
      if (lastSnapshot !== null) write(lastSnapshot);
    },
    publish(snapshot: RosterSnapshot): void {
      lastSnapshot = snapshot;
      write(snapshot);
    },
    get lastSnapshot(): RosterSnapshot | null {
      return lastSnapshot;
    },
    stats,
  };
}
