





























































import { Component, useSyncExternalStore, createElement } from "react";
import type { JSX, PointerEvent as ReactPointerEvent } from "react";
import { createPortal } from "react-dom";
import type {
  FloatingWindowState,
  FloatingWindowStore,
} from "./floating-window-store.js";
import { FALLBACK_VIEWPORT } from "./floating-window-store.js";


export const FLOATING_WINDOW_CLASS = "multitask-dispatcher-fwin";











export const FLOATING_WINDOW_CSS = `
.multitask-dispatcher-fwin-chip{display:inline-flex;align-items:center;gap:6px;padding:4px 10px;border-radius:999px;border:1px solid var(--dsw-alias-border-l3);background:var(--dsw-alias-bg-layer-3);font-size:12px;font-weight:600;opacity:.85;cursor:pointer;color:inherit;font-family:inherit}
.multitask-dispatcher-fwin-chip:hover{opacity:1}
.multitask-dispatcher-fwin-chip[aria-pressed="true"]{border-color:var(--dsw-alias-state-business-primary)}
.multitask-dispatcher-fwin{position:fixed;z-index:1000;display:flex;flex-direction:column;background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l3);border-radius:10px;overflow:hidden;font-size:13px;line-height:1.5;font-family:inherit;color:inherit}
.multitask-dispatcher-fwin__titlebar{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:6px 8px 6px 12px;background:var(--dsw-alias-bg-layer-3);border-bottom:1px solid var(--dsw-alias-border-l3);cursor:move;user-select:none;touch-action:none}
.multitask-dispatcher-fwin__title{font-weight:600;opacity:.75;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.multitask-dispatcher-fwin__close{flex:none;border:none;background:transparent;color:inherit;font:inherit;font-size:14px;opacity:.6;cursor:pointer;padding:0 6px}
.multitask-dispatcher-fwin__close:hover{opacity:.95}
.multitask-dispatcher-fwin__body{flex:1;min-height:0}
.multitask-dispatcher-fwin__failed{padding:14px;opacity:.7}
`;


export interface FloatingWindowChrome {
  
  readonly title: string;
  
  readonly close: string;
  
  readonly failed: string;
}





export function floatingWindowChrome(t: (key: string) => string): FloatingWindowChrome {
  return {
    title: t("shell.title"),
    close: t("launcher.window.close"),
    failed: t("launcher.window.failed"),
  };
}








export class DispatcherWindowBoundary extends Component<
  { readonly failed: string; readonly children: JSX.Element },
  { readonly failed: boolean }
> {
  constructor(props: { readonly failed: string; readonly children: JSX.Element }) {
    super(props);
    this.state = { failed: false };
  }

  
  static getDerivedStateFromError(): { readonly failed: boolean } {
    return { failed: true };
  }

  
  componentDidCatch(_error: unknown, _info: unknown): void {}

  override render(): JSX.Element {
    if (this.state.failed) {
      return (
        <div className={`${FLOATING_WINDOW_CLASS}__failed`} data-window="failed">
          {this.props.failed}
        </div>
      );
    }
    return this.props.children;
  }
}


export interface FloatingWindowActions {
  readonly onClose: () => void;
  readonly onTitlebarPointerDown: (event: ReactPointerEvent<HTMLDivElement>) => void;
}











export function describeFloatingWindow(
  state: FloatingWindowState,
  chrome: FloatingWindowChrome,
  actions: FloatingWindowActions,
  content: JSX.Element,
  openEpoch: number,
): JSX.Element {
  return (
    <div
      className={FLOATING_WINDOW_CLASS}
      data-window="dispatcher"
      style={{
        left: state.x,
        top: state.y,
        width: state.width,
        height: state.height,
      }}
    >
      <style>{FLOATING_WINDOW_CSS}</style>
      <div
        className={`${FLOATING_WINDOW_CLASS}__titlebar`}
        data-window-drag-handle="true"
        onPointerDown={actions.onTitlebarPointerDown}
      >
        <span className={`${FLOATING_WINDOW_CLASS}__title`}>{chrome.title}</span>
        <button
          type="button"
          className={`${FLOATING_WINDOW_CLASS}__close`}
          aria-label={chrome.close}
          title={chrome.close}
          onClick={actions.onClose}
        >
          ×
        </button>
      </div>
      <div className={`${FLOATING_WINDOW_CLASS}__body`}>
        <DispatcherWindowBoundary key={openEpoch} failed={chrome.failed}>
          {content}
        </DispatcherWindowBoundary>
      </div>
    </div>
  );
}









let layer: HTMLDivElement | null = null;

export function windowLayer(): HTMLDivElement | null {
  if (typeof document === "undefined") return null;
  if (layer === null || !layer.isConnected) {
    layer = document.createElement("div");
    layer.className = `${FLOATING_WINDOW_CLASS}-layer`;
    document.body.appendChild(layer);
  }
  return layer;
}


export function disposeWindowLayer(): void {
  if (layer !== null) {
    layer.remove();
    layer = null;
  }
}


function liveViewport(): { width: number; height: number } {
  if (typeof window === "undefined") return FALLBACK_VIEWPORT;
  return { width: window.innerWidth, height: window.innerHeight };
}
















function beginDrag(
  event: ReactPointerEvent<HTMLDivElement>,
  store: FloatingWindowStore,
): void {
  if (event.button !== 0) return;
  let lastX = event.clientX;
  let lastY = event.clientY;
  const onMove = (move: PointerEvent) => {
    const dx = move.clientX - lastX;
    const dy = move.clientY - lastY;
    lastX = move.clientX;
    lastY = move.clientY;
    store.moveBy(dx, dy, liveViewport());
  };
  const onUp = () => {
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
    window.removeEventListener("pointercancel", onUp);
  };
  window.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", onUp);
  window.addEventListener("pointercancel", onUp);
}










export function createFloatingWindow(
  t: (key: string) => string,
  store: FloatingWindowStore,
  content: JSX.Element,
): () => JSX.Element | null {
  const chrome = floatingWindowChrome(t);
  return () => {
    const box = useSyncExternalStore(store.subscribe, store.getBox);
    const target = windowLayer();
    if (!box.state.open || target === null) return null;
    return createPortal(
      describeFloatingWindow(
        box.state,
        chrome,
        {
          onClose: () => store.close(),
          onTitlebarPointerDown: (event) => beginDrag(event, store),
        },
        content,
        box.state.openEpoch,
      ),
      target,
    );
  };
}








export function createLauncherChip(
  t: (key: string) => string,
  store: FloatingWindowStore,
  content: JSX.Element,
): () => JSX.Element {
  const Window = createFloatingWindow(t, store, content);
  return () => {
    const box = useSyncExternalStore(store.subscribe, store.getBox);
    return (
      <>
        <button
          type="button"
          className={`${FLOATING_WINDOW_CLASS}-chip`}
          data-launcher="dispatcher"
          aria-pressed={box.state.open}
          onClick={() => store.toggle(liveViewport())}
        >
          {t("launcher.chip.label")}
        </button>
        {createElement(Window)}
      </>
    );
  };
}
