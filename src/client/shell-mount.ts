









































import type { ClientLayoutLike } from "./context.js";
import { LOCALE_NAMESPACE, type SlotRegistrationOptions } from "./overlay.js";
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








export const SHELL_LAUNCHER_ENTRY_ID = "multitask-dispatcher-shell-launcher";







export const SHELL_LAUNCHER_OVERLAY_ORDER = -11;


export function shellLauncherRegistration(): SlotRegistrationOptions {
  return {
    name: "shell.overlay",
    id: SHELL_LAUNCHER_ENTRY_ID,
    order: SHELL_LAUNCHER_OVERLAY_ORDER,
    locale: LOCALE_NAMESPACE,
  };
}


export const SHELL_LAUNCHER_LABEL_KEY = "shell.title";









export type ShellPageOpenOutcome =
  | { readonly kind: "opened" }
  | { readonly kind: "no-layout" }
  | { readonly kind: "panel-not-registered" };







export function openShellPage(
  layout: ClientLayoutLike | undefined,
  pageKey: string,
): ShellPageOpenOutcome {
  if (layout === undefined || typeof layout.selectPanel !== "function") {
    return { kind: "no-layout" };
  }
  try {
    layout.selectPanel(pageKey);
    return { kind: "opened" };
  } catch {
    return { kind: "panel-not-registered" };
  }
}














export interface ShellLauncherLayout {
  
  setFace(face: ClientLayoutLike | undefined): void;
  
  open(): ShellPageOpenOutcome;
}


export function createShellLauncherLayout(
  pageKey: string,
): ShellLauncherLayout {
  let face: ClientLayoutLike | undefined;
  return {
    setFace(next: ClientLayoutLike | undefined) {
      face = next;
    },
    open() {
      return openShellPage(face, pageKey);
    },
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
