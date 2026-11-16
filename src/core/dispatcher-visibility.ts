






























import { posix, win32 } from "node:path";


export interface DispatcherVisibilityNode {
  readonly sessionId: string;
  
  readonly parentSessionId?: string;
  
  readonly cwd?: string;
  




  readonly marked?: boolean;
}

const WINDOWS_DRIVE = /^[A-Za-z]:[\\/]/;
const WINDOWS_UNC = /^\\\\/;


function isWindowsPath(path: string): boolean {
  return WINDOWS_DRIVE.test(path) || WINDOWS_UNC.test(path) || path.includes("\\");
}






export function normalizeWorkspaceCwd(
  cwd: string | undefined,
): string | undefined {
  if (typeof cwd !== "string") return undefined;
  const trimmed = cwd.trim();
  if (trimmed === "") return undefined;
  if (isWindowsPath(trimmed)) {
    
    
    const normalized = win32.normalize(win32.resolve(trimmed)).toLowerCase();
    return trimTrailingSeparators(
      normalized,
      "\\",
      win32.parse(normalized).root.length,
    );
  }
  
  
  
  
  return trimTrailingSeparators(posix.normalize(trimmed), "/", 1);
}


function trimTrailingSeparators(
  normalized: string,
  separator: string,
  rootLength: number,
): string {
  let end = normalized.length;
  while (end > rootLength && normalized[end - 1] === separator) end -= 1;
  return normalized.slice(0, end);
}


export function sameWorkspace(
  left: string | undefined,
  right: string | undefined,
): boolean {
  const a = normalizeWorkspaceCwd(left);
  const b = normalizeWorkspaceCwd(right);
  return a !== undefined && b !== undefined && a === b;
}

function parentOf(node: DispatcherVisibilityNode): string | undefined {
  const parent = node.parentSessionId;
  return typeof parent === "string" && parent !== "" ? parent : undefined;
}




export function canSeeDispatcherPeer(
  viewer: DispatcherVisibilityNode,
  target: DispatcherVisibilityNode,
): boolean {
  if (viewer.sessionId === target.sessionId) return false;

  const viewerParent = parentOf(viewer);
  const targetParent = parentOf(target);

  if (viewerParent === undefined) {
    if (viewer.marked === true) {
      
      
      return targetParent === viewer.sessionId;
    }
    
    if (targetParent === undefined) {
      
      if (target.marked === true) return false;
      
      return sameWorkspace(viewer.cwd, target.cwd);
    }
    
    return targetParent === viewer.sessionId;
  }

  
  if (target.sessionId === viewerParent) return true;
  if (targetParent === undefined) return false;
  return targetParent === viewerParent || targetParent === viewer.sessionId;
}
