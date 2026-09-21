















































































import { Component, useSyncExternalStore, createElement } from "react";
import type { JSX, PointerEvent as ReactPointerEvent } from "react";
import { createPortal } from "react-dom";
import type {
  CapsuleStore,
  FloatingWindowResizeEdge,
  FloatingWindowState,
  FloatingWindowStore,
} from "./floating-window-store.js";
import {
  createCapsuleStore,
  FALLBACK_VIEWPORT,
} from "./floating-window-store.js";
import type { DispatcherShellStore } from "./shell-store.js";
import { describeCapsuleCounts } from "./shell-store.js";
import { formatTemplate } from "./roster-store.js";


export const FLOATING_WINDOW_CLASS = "multitask-dispatcher-fwin";


































export const CAPSULE_CSS = `
.multitask-dispatcher-fwin__capsule{position:fixed;z-index:1001;display:inline-flex;align-items:center;gap:6px;padding:4px 12px;border-radius:999px;border:1px solid var(--dsw-alias-border-l3);background:var(--dsw-alias-bg-layer-3);font-size:12px;font-weight:600;letter-spacing:.04em;opacity:.85;cursor:grab;user-select:none;touch-action:none;color:inherit;font-family:inherit}
.multitask-dispatcher-fwin__capsule:hover{opacity:1}
.multitask-dispatcher-fwin__capsule:active{cursor:grabbing}
.multitask-dispatcher-fwin__capsule[aria-pressed="true"]{border-color:var(--dsw-alias-state-business-primary)}
`;















export const FLOATING_WINDOW_CSS = `
.multitask-dispatcher-fwin{position:fixed;z-index:1000;display:flex;flex-direction:column;background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l3);border-radius:10px;overflow:hidden;font-size:13px;line-height:1.5;font-family:inherit;color:inherit}
.multitask-dispatcher-fwin__titlebar{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:6px 8px 6px 12px;background:var(--dsw-alias-bg-layer-3);border-bottom:1px solid var(--dsw-alias-border-l3);cursor:move;user-select:none;touch-action:none}
.multitask-dispatcher-fwin__title{font-weight:600;opacity:.75;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.multitask-dispatcher-fwin__close{flex:none;border:none;background:transparent;color:inherit;font:inherit;font-size:14px;opacity:.6;cursor:pointer;padding:0 6px}
.multitask-dispatcher-fwin__close:hover{opacity:.95}
.multitask-dispatcher-fwin__maximize{flex:none;border:none;background:transparent;color:inherit;font:inherit;font-size:12px;opacity:.6;cursor:pointer;padding:0 6px}
.multitask-dispatcher-fwin__maximize:hover{opacity:.95}
.multitask-dispatcher-fwin__maximize[aria-pressed="true"]{opacity:.95}
.multitask-dispatcher-fwin__resize-e{position:absolute;top:0;right:0;width:6px;height:100%;cursor:ew-resize;touch-action:none}
.multitask-dispatcher-fwin__resize-w{position:absolute;top:0;left:0;width:6px;height:100%;cursor:ew-resize;touch-action:none}
.multitask-dispatcher-fwin__resize-s{position:absolute;left:0;bottom:0;width:100%;height:6px;cursor:ns-resize;touch-action:none}
.multitask-dispatcher-fwin__resize-se{position:absolute;right:0;bottom:0;width:12px;height:12px;cursor:nwse-resize;touch-action:none}
.multitask-dispatcher-fwin__resize-sw{position:absolute;left:0;bottom:0;width:12px;height:12px;cursor:nesw-resize;touch-action:none}
.multitask-dispatcher-fwin[data-window-maximized="true"] [data-resize-edge]{pointer-events:none}
.multitask-dispatcher-fwin__body{flex:1;min-height:0}
.multitask-dispatcher-fwin__failed{padding:14px;opacity:.7}
`;


export interface FloatingWindowChrome {
  
  readonly title: string;
  
  readonly close: string;
  
  readonly maximize: string;
  
  readonly restore: string;
  
  readonly failed: string;
}





export function floatingWindowChrome(t: (key: string) => string): FloatingWindowChrome {
  return {
    title: t("shell.title"),
    close: t("launcher.window.close"),
    maximize: t("launcher.window.maximize"),
    restore: t("launcher.window.restore"),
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
  
  readonly onToggleMaximize: () => void;
  
  readonly onResizePointerDown: (
    edge: FloatingWindowResizeEdge,
    event: ReactPointerEvent<HTMLDivElement>,
  ) => void;
}










const RESIZE_EDGES = ["e", "w", "s", "se", "sw"] as const;















export function describeFloatingWindow(
  state: FloatingWindowState,
  chrome: FloatingWindowChrome,
  actions: FloatingWindowActions,
  content: JSX.Element,
  openEpoch: number,
): JSX.Element {
  const maximizeLabel = state.maximized ? chrome.restore : chrome.maximize;
  return (
    <div
      className={FLOATING_WINDOW_CLASS}
      data-window="dispatcher"
      data-window-maximized={state.maximized || undefined}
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
          className={`${FLOATING_WINDOW_CLASS}__maximize`}
          data-window-maximize="true"
          aria-pressed={state.maximized}
          aria-label={maximizeLabel}
          title={maximizeLabel}
          onClick={actions.onToggleMaximize}
        >
          {state.maximized ? "❐" : "□"}
        </button>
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
      {
}
      {...RESIZE_EDGES.map((edge) => (
        <div
          key={edge}
          className={`${FLOATING_WINDOW_CLASS}__resize-${edge}`}
          data-resize-edge={edge}
          onPointerDown={(event) => actions.onResizePointerDown(edge, event)}
        />
      ))}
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










function beginResize(
  edge: FloatingWindowResizeEdge,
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
    store.resizeBy(edge, dx, dy, liveViewport());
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








export const CAPSULE_DRAG_THRESHOLD_PX = 4;

















function beginCapsuleDrag(
  event: ReactPointerEvent<HTMLButtonElement>,
  store: CapsuleStore,
  onDragged: () => void,
): void {
  if (event.button !== 0) return;
  let lastX = event.clientX;
  let lastY = event.clientY;
  let travelled = 0;
  let reported = false;
  const onMove = (move: PointerEvent) => {
    const dx = move.clientX - lastX;
    const dy = move.clientY - lastY;
    lastX = move.clientX;
    lastY = move.clientY;
    travelled += Math.abs(dx) + Math.abs(dy);
    if (!reported && travelled > CAPSULE_DRAG_THRESHOLD_PX) {
      reported = true;
      onDragged();
    }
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
          onToggleMaximize: () => store.toggleMaximize(liveViewport()),
          onResizePointerDown: (edge, event) =>
            beginResize(edge, event, store),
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
  shellStore: DispatcherShellStore,
  content: JSX.Element,
): () => JSX.Element {
  const Window = createFloatingWindow(t, store, content);
  const capsuleStore = createCapsuleStore();
  
  
  
  let suppressNextClick = false;
  return () => {
    const box = useSyncExternalStore(store.subscribe, store.getBox);
    const shellBox = useSyncExternalStore(shellStore.subscribe, shellStore.getBox);
    const capsuleBox = useSyncExternalStore(
      capsuleStore.subscribe,
      capsuleStore.getBox,
    );
    const counts = describeCapsuleCounts(shellBox.state.mirrors, Date.now());
    const aria = formatTemplate(t("launcher.capsule.aria"), {
      dispatchers: String(counts.dispatchers),
      workers: String(counts.workers),
    });
    
    
    
    
    
    
    const target = windowLayer();
    const capsule = (
      <button
        type="button"
        className={`${FLOATING_WINDOW_CLASS}__capsule`}
        data-launcher="dispatcher"
        aria-pressed={box.state.open}
        aria-label={aria}
        title={aria}
        data-dispatcher-count={counts.dispatchers}
        data-worker-count={counts.workers}
        style={{ left: capsuleBox.state.x, top: capsuleBox.state.y }}
        onClick={() => {
          if (suppressNextClick) {
            suppressNextClick = false;
            return;
          }
          store.toggle(liveViewport());
        }}
        onPointerDown={(event) => {
          suppressNextClick = false;
          beginCapsuleDrag(event, capsuleStore, () => {
            suppressNextClick = true;
          });
        }}
      >
        {`${counts.dispatchers} | ${counts.workers}`}
      </button>
    );
    return (
      <>
        {





}
        <style>{CAPSULE_CSS}</style>
        {target === null ? null : createPortal(capsule, target)}
        {createElement(Window)}
      </>
    );
  };
}
