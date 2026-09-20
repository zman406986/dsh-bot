




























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
}


export const FLOATING_WINDOW_WIDTH = 760;
export const FLOATING_WINDOW_HEIGHT = 520;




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

export function createFloatingWindowStore(): FloatingWindowStore {
  let state: FloatingWindowState = {
    open: false,
    openEpoch: 0,
    x: 0,
    y: 0,
    width: FLOATING_WINDOW_WIDTH,
    height: FLOATING_WINDOW_HEIGHT,
  };
  let version = 0;
  let box: FloatingWindowBox = { state, version };
  const listeners = new Set<() => void>();

  function emit(next: FloatingWindowState): void {
    state = next;
    version += 1;
    box = { state, version };
    for (const listener of [...listeners]) listener();
  }

  function open(viewport?: WindowViewport): void {
    if (state.open) return;
    const vp = viewport ?? FALLBACK_VIEWPORT;
    const firstOpen = state.openEpoch === 0;
    const placed = firstOpen
      ? defaultWindowPlacement(state, vp)
      : 
        clampWindowPosition(state.x, state.y, state.width, state.height, vp);
    emit({
      ...state,
      open: true,
      openEpoch: state.openEpoch + 1,
      x: placed.x,
      y: placed.y,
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
  };
}
