



























































export interface WindowViewport {
  readonly width: number;
  readonly height: number;
}


export interface FloatingWindowState {
  
  readonly open: boolean;
  





  readonly openEpoch: number;
  
  readonly x: number;
  readonly y: number;
  




  readonly width: number;
  readonly height: number;
  




  readonly maximized: boolean;
}


export interface FloatingWindowBox {
  readonly state: FloatingWindowState;
  readonly version: number;
}

export interface FloatingWindowStore {
  subscribe(listener: () => void): () => void;
  getBox(): FloatingWindowBox;
  






  open(viewport?: WindowViewport): void;
  
  close(): void;
  
  toggle(viewport?: WindowViewport): void;
  





  moveBy(dx: number, dy: number, viewport: WindowViewport): void;
  








  resizeBy(
    edge: FloatingWindowResizeEdge,
    dx: number,
    dy: number,
    viewport: WindowViewport,
  ): void;
  





  toggleMaximize(viewport: WindowViewport): void;
}


export const FLOATING_WINDOW_WIDTH = 760;
export const FLOATING_WINDOW_HEIGHT = 520;







export const FLOATING_WINDOW_MIN_WIDTH = 320;
export const FLOATING_WINDOW_MIN_HEIGHT = 240;







export type FloatingWindowResizeEdge =
  | "n"
  | "s"
  | "e"
  | "w"
  | "ne"
  | "nw"
  | "se"
  | "sw";




export const FLOATING_WINDOW_MARGIN = 24;






export const FLOATING_WINDOW_MIN_PEEK = 64;






export const FALLBACK_VIEWPORT: WindowViewport = { width: 1280, height: 800 };






export function defaultWindowPlacement(
  state: Pick<FloatingWindowState, "width" | "height">,
  viewport: WindowViewport,
): { x: number; y: number } {
  return clampWindowPosition(
    viewport.width - state.width - FLOATING_WINDOW_MARGIN,
    FLOATING_WINDOW_MARGIN,
    state.width,
    state.height,
    viewport,
  );
}







export function clampWindowPosition(
  x: number,
  y: number,
  width: number,
  height: number,
  viewport: WindowViewport,
): { x: number; y: number } {
  const peek = FLOATING_WINDOW_MIN_PEEK;
  const minX = peek - width;
  const maxX = Math.max(minX, viewport.width - peek);
  const minY = 0;
  const maxY = Math.max(minY, viewport.height - peek);
  return {
    x: Math.min(maxX, Math.max(minX, x)),
    y: Math.min(maxY, Math.max(minY, y)),
  };
}


function clampScalar(value: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, value));
}








export function maximizedWindowPlacement(viewport: WindowViewport): {
  x: number;
  y: number;
  width: number;
  height: number;
} {
  const width = Math.max(
    FLOATING_WINDOW_MIN_WIDTH,
    viewport.width - 2 * FLOATING_WINDOW_MARGIN,
  );
  const height = Math.max(
    FLOATING_WINDOW_MIN_HEIGHT,
    viewport.height - 2 * FLOATING_WINDOW_MARGIN,
  );
  const placed = clampWindowPosition(
    FLOATING_WINDOW_MARGIN,
    FLOATING_WINDOW_MARGIN,
    width,
    height,
    viewport,
  );
  return { x: placed.x, y: placed.y, width, height };
}


function sameWindowGeometry(
  a: Pick<FloatingWindowState, "x" | "y" | "width" | "height" | "maximized">,
  b: Pick<FloatingWindowState, "x" | "y" | "width" | "height" | "maximized">,
): boolean {
  return (
    a.x === b.x &&
    a.y === b.y &&
    a.width === b.width &&
    a.height === b.height &&
    a.maximized === b.maximized
  );
}

export function createFloatingWindowStore(): FloatingWindowStore {
  let state: FloatingWindowState = {
    open: false,
    openEpoch: 0,
    x: 0,
    y: 0,
    width: FLOATING_WINDOW_WIDTH,
    height: FLOATING_WINDOW_HEIGHT,
    maximized: false,
  };
  
  
  
  let preMaximize: {
    x: number;
    y: number;
    width: number;
    height: number;
  } | null = null;
  let version = 0;
  let box: FloatingWindowBox = { state, version };
  const listeners = new Set<() => void>();

  function emit(next: FloatingWindowState): void {
    state = next;
    version += 1;
    box = { state, version };
    for (const listener of [...listeners]) listener();
  }

  
  function restoredState(viewport: WindowViewport): FloatingWindowState {
    const remembered = preMaximize ?? {
      x: state.x,
      y: state.y,
      width: state.width,
      height: state.height,
    };
    const placed = clampWindowPosition(
      remembered.x,
      remembered.y,
      remembered.width,
      remembered.height,
      viewport,
    );
    return {
      ...state,
      maximized: false,
      x: placed.x,
      y: placed.y,
      width: remembered.width,
      height: remembered.height,
    };
  }

  function open(viewport?: WindowViewport): void {
    if (state.open) return;
    const vp = viewport ?? FALLBACK_VIEWPORT;
    const firstOpen = state.openEpoch === 0;
    let rect: { x: number; y: number; width: number; height: number };
    if (!firstOpen && state.maximized) {
      
      
      rect = maximizedWindowPlacement(vp);
    } else {
      const placed = firstOpen
        ? defaultWindowPlacement(state, vp)
        : 
          clampWindowPosition(state.x, state.y, state.width, state.height, vp);
      rect = {
        x: placed.x,
        y: placed.y,
        width: state.width,
        height: state.height,
      };
    }
    emit({
      ...state,
      open: true,
      openEpoch: state.openEpoch + 1,
      x: rect.x,
      y: rect.y,
      width: rect.width,
      height: rect.height,
    });
  }

  function close(): void {
    if (!state.open) return;
    emit({ ...state, open: false });
  }

  return {
    getBox() {
      return box;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    open,
    close,
    toggle(viewport) {
      if (state.open) close();
      else open(viewport);
    },
    moveBy(dx, dy, viewport) {
      if (!state.open) return;
      if (state.maximized) {
        
        
        
        const restored = restoredState(viewport);
        if (!sameWindowGeometry(restored, state)) emit(restored);
      }
      const placed = clampWindowPosition(
        state.x + dx,
        state.y + dy,
        state.width,
        state.height,
        viewport,
      );
      if (placed.x === state.x && placed.y === state.y) return;
      emit({ ...state, x: placed.x, y: placed.y });
    },
    resizeBy(edge, dx, dy, viewport) {
      if (!state.open || state.maximized) return;
      let x = state.x;
      let y = state.y;
      let width = state.width;
      let height = state.height;
      
      
      if (edge === "e" || edge === "ne" || edge === "se") {
        width = clampScalar(
          state.width + dx,
          FLOATING_WINDOW_MIN_WIDTH,
          Math.max(FLOATING_WINDOW_MIN_WIDTH, viewport.width - state.x),
        );
      }
      
      
      
      if (edge === "w" || edge === "nw" || edge === "sw") {
        const left = clampScalar(
          state.x + dx,
          0,
          state.x + state.width - FLOATING_WINDOW_MIN_WIDTH,
        );
        width = state.x + state.width - left;
        x = left;
      }
      
      if (edge === "s" || edge === "se" || edge === "sw") {
        height = clampScalar(
          state.height + dy,
          FLOATING_WINDOW_MIN_HEIGHT,
          Math.max(FLOATING_WINDOW_MIN_HEIGHT, viewport.height - state.y),
        );
      }
      
      if (edge === "n" || edge === "ne" || edge === "nw") {
        const top = clampScalar(
          state.y + dy,
          0,
          state.y + state.height - FLOATING_WINDOW_MIN_HEIGHT,
        );
        height = state.y + state.height - top;
        y = top;
      }
      
      
      
      const placed = clampWindowPosition(x, y, width, height, viewport);
      x = placed.x;
      y = placed.y;
      if (
        x === state.x &&
        y === state.y &&
        width === state.width &&
        height === state.height
      ) {
        return;
      }
      emit({ ...state, x, y, width, height });
    },
    toggleMaximize(viewport) {
      if (!state.open) return;
      if (state.maximized) {
        const restored = restoredState(viewport);
        if (!sameWindowGeometry(restored, state)) emit(restored);
        return;
      }
      preMaximize = {
        x: state.x,
        y: state.y,
        width: state.width,
        height: state.height,
      };
      const fill = maximizedWindowPlacement(viewport);
      emit({
        ...state,
        maximized: true,
        x: fill.x,
        y: fill.y,
        width: fill.width,
        height: fill.height,
      });
    },
  };
}


















export const CAPSULE_NOMINAL_WIDTH = 96;
export const CAPSULE_NOMINAL_HEIGHT = 32;








export function clampCapsulePosition(
  x: number,
  y: number,
  viewport: WindowViewport,
): { x: number; y: number } {
  const maxX = Math.max(0, viewport.width - CAPSULE_NOMINAL_WIDTH);
  const maxY = Math.max(0, viewport.height - CAPSULE_NOMINAL_HEIGHT);
  return {
    x: Math.min(maxX, Math.max(0, x)),
    y: Math.min(maxY, Math.max(0, y)),
  };
}







export function defaultCapsulePlacement(viewport: WindowViewport): {
  x: number;
  y: number;
} {
  return clampCapsulePosition(
    FLOATING_WINDOW_MARGIN,
    FLOATING_WINDOW_MARGIN,
    viewport,
  );
}


export interface CapsuleState {
  
  readonly x: number;
  readonly y: number;
}


export interface CapsuleBox {
  readonly state: CapsuleState;
  readonly version: number;
}

export interface CapsuleStore {
  subscribe(listener: () => void): () => void;
  getBox(): CapsuleBox;
  






  moveBy(dx: number, dy: number, viewport: WindowViewport): void;
}

export function createCapsuleStore(): CapsuleStore {
  
  
  
  let state: CapsuleState = defaultCapsulePlacement(FALLBACK_VIEWPORT);
  let version = 0;
  let box: CapsuleBox = { state, version };
  const listeners = new Set<() => void>();

  function emit(next: CapsuleState): void {
    state = next;
    version += 1;
    box = { state, version };
    for (const listener of [...listeners]) listener();
  }

  return {
    getBox() {
      return box;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    moveBy(dx, dy, viewport) {
      const placed = clampCapsulePosition(state.x + dx, state.y + dy, viewport);
      if (placed.x === state.x && placed.y === state.y) return;
      emit(placed);
    },
  };
}
