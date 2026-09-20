


































































import { LOCALE_NAMESPACE } from "./overlay.js";
import type { RosterPanelState } from "./roster-store.js";
import type { ShellMirror } from "./shell-store.js";









export const MAIN_PAGE_SLOT = "main";






export const SHIPPED_MAIN_PAGE_KEY = "conversation";






export const SHELL_PAGE_KEY = "multitask-dispatcher-shell";


export interface ShellPageRegistrationOptions {
  
  readonly name: string;
  
  readonly key: string;
  
  readonly locale: string;
}


export function shellPageRegistration(): ShellPageRegistrationOptions {
  return {
    name: MAIN_PAGE_SLOT,
    key: SHELL_PAGE_KEY,
    locale: LOCALE_NAMESPACE,
  };
}











export const ROOT_FRAME_SLOT = "root";







































export const SHELL_ROOT_DYNAMIC_PRIORITY = -1;

















export interface ShellRootRegistrationOptions {
  
  readonly name: string;
  
  readonly locale: string;
  




  readonly priority: number;
}












export function shellRootRegistration(): ShellRootRegistrationOptions {
  return {
    name: ROOT_FRAME_SLOT,
    locale: LOCALE_NAMESPACE,
    priority: SHELL_ROOT_DYNAMIC_PRIORITY,
  };
}


export interface ShellCellEntry {
  
  readonly entryId: string;
  




  readonly priority: number;
  



  readonly abdicated?: boolean;
}










export function shellCellWinner(
  entries: readonly ShellCellEntry[],
): ShellCellEntry | null {
  let winner: ShellCellEntry | null = null;
  for (const entry of entries) {
    if (entry.abdicated === true) continue;
    if (winner === null || entry.priority < winner.priority) winner = entry;
  }
  return winner;
}















export function shellSeatPanelState(
  mirror: ShellMirror | undefined,
): RosterPanelState | null {
  if (mirror === undefined || mirror.kind === "cleared") return null;
  if (mirror.kind === "unavailable") return { kind: "invalid" };
  return { kind: "snapshot", snapshot: mirror.snapshot };
}








export function shellSeatHostsPanel(mirror: ShellMirror | undefined): boolean {
  return shellSeatPanelState(mirror) !== null;
}
