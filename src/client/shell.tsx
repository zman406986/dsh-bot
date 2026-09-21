



































































import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { ComponentType, JSX } from "react";
import type { TranslateFn } from "./overlay.js";
import { formatTemplate, rosterBlockedKey } from "./roster-store.js";
import {
  describeAddPicker,
  describeRowPreview,
  describeShellPanes,
  describeShellSidebar,
  SHELL_DELETE_CONFIRM_MS,
  SHELL_DELETE_IDLE,
  shellDeletePress,
  type DispatcherShellStore,
  type ShellDeleteArmState,
  type ShellRowView,
  type ShellState,
  type ShellWaitingMarker,
} from "./shell-store.js";


export const SHELL_CLASS = "multitask-dispatcher-shell";








export const SHELL_CSS = `
.multitask-dispatcher-shell{display:grid;grid-template-columns:minmax(180px,240px) minmax(0,1fr) minmax(200px,280px);width:100%;height:100%;min-height:0;background:var(--dsw-alias-bg-layer-1);font-size:13px;line-height:1.5}
.multitask-dispatcher-shell__sidebar{display:flex;flex-direction:column;gap:6px;min-height:0;padding:10px 8px;background:var(--dsw-alias-bg-layer-3);border-right:1px solid var(--dsw-alias-border-l3);overflow-y:auto}
.multitask-dispatcher-shell__sidebar-title{font-weight:600;opacity:.75;padding:0 6px}
.multitask-dispatcher-shell__empty{opacity:.7;padding:0 6px}
.multitask-dispatcher-shell__list{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:2px}
.multitask-dispatcher-shell__row{display:flex;flex-direction:column;gap:2px;padding:6px 8px;border-radius:8px;border:1px solid transparent;cursor:pointer;min-width:0;text-align:left;background:transparent;color:inherit;font:inherit}
.multitask-dispatcher-shell__row:hover{background:color-mix(in srgb,var(--dsw-alias-bg-layer-1) 75%,transparent)}
.multitask-dispatcher-shell__row[data-selected="true"]{background:var(--dsw-alias-bg-layer-1);border-color:var(--dsw-alias-border-l3)}
.multitask-dispatcher-shell__row-head{display:flex;align-items:center;gap:6px;min-width:0}
.multitask-dispatcher-shell__dot{flex:none;width:8px;height:8px;border-radius:50%;background:var(--dsw-alias-label-tertiary)}
.multitask-dispatcher-shell__dot[data-presence="working"]{background:var(--dsw-alias-state-business-primary)}
.multitask-dispatcher-shell__dot[data-presence="needs-you"]{background:var(--dsw-alias-state-warn-primary)}
.multitask-dispatcher-shell__dot[data-presence="finished"]{background:var(--dsw-alias-state-success-primary)}
.multitask-dispatcher-shell__row-title{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.multitask-dispatcher-shell__row-presence{display:flex;gap:6px;flex-wrap:wrap;font-size:11px;opacity:.8}
.multitask-dispatcher-shell__chip--working{color:var(--dsw-alias-state-business-primary)}
.multitask-dispatcher-shell__chip--needs-you{color:var(--dsw-alias-state-warn-primary)}
.multitask-dispatcher-shell__chip--finished{color:var(--dsw-alias-state-success-primary)}
.multitask-dispatcher-shell__chip--unavailable{color:var(--dsw-alias-label-tertiary)}
.multitask-dispatcher-shell__chip--waiting{max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding:0 6px;border-radius:8px;border:1px solid currentColor;color:var(--dsw-alias-state-warn-primary)}
.multitask-dispatcher-shell__row-preview{display:none;opacity:.6;font-size:11px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.multitask-dispatcher-shell__row:hover .multitask-dispatcher-shell__row-preview,.multitask-dispatcher-shell__row:focus-visible .multitask-dispatcher-shell__row-preview{display:block}
.multitask-dispatcher-shell__row-actions{display:flex;align-self:flex-start;gap:10px}
.multitask-dispatcher-shell__row-copy{display:none}
.multitask-dispatcher-shell__list li:hover .multitask-dispatcher-shell__row-copy,.multitask-dispatcher-shell__row-actions:focus-within .multitask-dispatcher-shell__row-copy{display:inline}
.multitask-dispatcher-shell__row-actions button{border:none;padding:0;background:transparent;color:inherit;font:inherit;font-size:11px;opacity:.55;cursor:pointer;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.multitask-dispatcher-shell__row-actions button:hover{opacity:.9;text-decoration:underline}
.multitask-dispatcher-shell__row-actions button[data-armed="true"]{opacity:1;color:var(--dsw-alias-state-warn-primary)}
.multitask-dispatcher-shell__row-menu{position:fixed;z-index:1001;min-width:180px;padding:4px;background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l3);border-radius:8px}
.multitask-dispatcher-shell__row-menu-item{display:block;width:100%;border:none;border-radius:6px;padding:5px 8px;background:transparent;color:inherit;font:inherit;font-size:12px;opacity:.85;cursor:pointer;text-align:left;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.multitask-dispatcher-shell__row-menu-item:hover{background:color-mix(in srgb,var(--dsw-alias-bg-layer-3) 75%,transparent);opacity:1}
.multitask-dispatcher-shell__row-menu-item[data-armed="true"]{opacity:1;color:var(--dsw-alias-state-warn-primary)}
.multitask-dispatcher-shell__add{position:sticky;bottom:0;z-index:1;margin-top:auto;padding:6px 6px 2px;border-top:1px solid var(--dsw-alias-border-l3);background:var(--dsw-alias-bg-layer-3)}
.multitask-dispatcher-shell__add-toggle{width:100%;border:none;padding:4px 2px;background:transparent;color:inherit;font:inherit;font-size:12px;opacity:.7;cursor:pointer;text-align:left}
.multitask-dispatcher-shell__add-toggle:hover{opacity:1;text-decoration:underline}
.multitask-dispatcher-shell__add-list{list-style:none;margin:4px 0 0;padding:0;display:flex;flex-direction:column;gap:2px}
.multitask-dispatcher-shell__add-option{width:100%;border:1px solid transparent;border-radius:8px;padding:5px 8px;background:transparent;color:inherit;font:inherit;font-size:12px;opacity:.85;cursor:pointer;text-align:left;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.multitask-dispatcher-shell__add-option:hover{background:color-mix(in srgb,var(--dsw-alias-bg-layer-1) 75%,transparent);border-color:var(--dsw-alias-border-l3);opacity:1}
.multitask-dispatcher-shell__add-empty{font-size:11px;opacity:.6;padding:4px 2px}
.multitask-dispatcher-shell__main{display:flex;flex-direction:column;min-width:0;min-height:0}
.multitask-dispatcher-shell__main-header{padding:10px 14px;border-bottom:1px solid var(--dsw-alias-border-l3);font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.multitask-dispatcher-shell__conversation-pending{padding:14px;opacity:.6}
.multitask-dispatcher-shell__noselection{margin:auto;opacity:.6;padding:14px}
.multitask-dispatcher-shell__right{min-height:0;overflow-y:auto;border-left:1px solid var(--dsw-alias-border-l3);background:var(--dsw-alias-bg-layer-3);padding:10px}
`;







export const SHELL_ROW_MENU_BOX = { width: 190, height: 38 } as const;






export function clampRowMenuPosition(
  clientX: number,
  clientY: number,
  viewportWidth: number,
  viewportHeight: number,
): { readonly left: number; readonly top: number } {
  const maxLeft = Math.max(0, viewportWidth - SHELL_ROW_MENU_BOX.width);
  const maxTop = Math.max(0, viewportHeight - SHELL_ROW_MENU_BOX.height);
  return {
    left: Math.min(Math.max(0, clientX), maxLeft),
    top: Math.min(Math.max(0, clientY), maxTop),
  };
}





export interface ShellRowMenuState {
  readonly sessionId: string;
  readonly clientX: number;
  readonly clientY: number;
}







export function describePresenceDot(
  row: Pick<ShellRowView, "presence" | "presenceAvailable">,
): "working" | "needs-you" | "finished" | "idle" | "unavailable" {
  const presence = row.presence;
  if (!row.presenceAvailable || presence === null) return "unavailable";
  if (presence.working > 0) return "working";
  if (presence.needsYou > 0) return "needs-you";
  if (presence.finished > 0) return "finished";
  return "idle";
}







export function waitingPhrase(
  t: TranslateFn,
  waiting: Exclude<ShellWaitingMarker, null>,
): string {
  if (waiting.kind === "landed") return t("roster.landed");
  const template = t(rosterBlockedKey(waiting.blocked.class));
  const safe =
    template === rosterBlockedKey(waiting.blocked.class)
      ? t("roster.blocked.other")
      : template;
  return formatTemplate(safe, { target: waiting.blocked.target });
}














export interface ShellHosts {
  






  readonly rosterPanel?: ComponentType<{ readonly sessionId: string }>;
  







  readonly conversation?: ComponentType<{ readonly sessionId: string }>;
  





  readonly onSelectSession?: (sessionId: string) => void;
  








  readonly onboarding?: ComponentType | undefined;
  








  readonly copyToClipboard?: (text: string) => void | Promise<void>;
  






  readonly onAddDispatcherSession?: (sessionId: string) => void;
  







  readonly onDeleteDispatcherSession?: (sessionId: string) => void;
  












  readonly onCloseDispatcherSession?: (sessionId: string) => void;
}


function defaultCopyToClipboard(text: string): void {
  try {
    void navigator.clipboard?.writeText(text);
  } catch {
    
    
  }
}

















function ShellRow(props: {
  t: TranslateFn;
  row: ShellRowView;
  onSelect: (sessionId: string) => void;
  onCopyId: (sessionId: string) => void;
  onDelete?: ((sessionId: string) => void) | undefined;
  onRowContextMenu?:
    | ((sessionId: string, clientX: number, clientY: number) => void)
    | undefined;
}): JSX.Element {
  const { t, row, onSelect, onCopyId, onDelete, onRowContextMenu } = props;
  const [arm, setArm] = useState<ShellDeleteArmState>(SHELL_DELETE_IDLE);
  const armedHere = arm.armedSessionId === row.sessionId;
  
  
  
  
  useEffect(() => {
    if (!armedHere) return;
    const remaining = arm.armedAtMs + SHELL_DELETE_CONFIRM_MS - Date.now();
    if (remaining <= 0) {
      setArm(SHELL_DELETE_IDLE);
      return;
    }
    const timer = setTimeout(() => setArm(SHELL_DELETE_IDLE), remaining);
    return () => clearTimeout(timer);
  }, [armedHere, arm.armedAtMs]);
  const presence = row.presence;
  const presenceAvailable = row.presenceAvailable;
  const dot = describePresenceDot(row);
  const preview = describeRowPreview(row, presenceAvailable);
  const onDeleteClick = () => {
    const sessionId = row.sessionId;
    const press = shellDeletePress(arm, sessionId, Date.now());
    setArm(press.state);
    if (press.action === "confirm") onDelete?.(sessionId);
  };
  return (
    <li>
      <button
        type="button"
        className={`${SHELL_CLASS}__row`}
        data-session-id={row.sessionId}
        data-dispatcher={row.dispatcher ? "true" : "false"}
        data-selected={row.selected ? "true" : "false"}
        data-presence={dot}
        onClick={() => onSelect(row.sessionId)}
        onContextMenu={
          onRowContextMenu !== undefined && row.dispatcher
            ? (event) => {
                
                
                
                
                event.preventDefault();
                onRowContextMenu(row.sessionId, event.clientX, event.clientY);
              }
            : undefined
        }
      >
        <span className={`${SHELL_CLASS}__row-head`}>
          <span
            className={`${SHELL_CLASS}__dot`}
            data-presence={dot}
            aria-hidden="true"
          />
          <span className={`${SHELL_CLASS}__row-title`}>{row.title}</span>
        </span>
        <span className={`${SHELL_CLASS}__row-presence`}>
          {!presenceAvailable || presence === null ? (
            <span className={`${SHELL_CLASS}__chip--unavailable`}>
              {t("shell.row.presence-unavailable")}
            </span>
          ) : (
            <>
              {presence.working > 0 ? (
                <span className={`${SHELL_CLASS}__chip--working`}>
                  {formatTemplate(t("shell.row.working"), {
                    count: String(presence.working),
                  })}
                </span>
              ) : null}
              {presence.needsYou > 0 ? (
                <span className={`${SHELL_CLASS}__chip--needs-you`}>
                  {formatTemplate(t("shell.row.needs-you"), {
                    count: String(presence.needsYou),
                  })}
                </span>
              ) : null}
              {presence.finished > 0 ? (
                <span className={`${SHELL_CLASS}__chip--finished`}>
                  {formatTemplate(t("shell.row.finished"), {
                    count: String(presence.finished),
                  })}
                </span>
              ) : null}
              {row.waiting !== null ? (
                <span className={`${SHELL_CLASS}__chip--waiting`}>
                  {waitingPhrase(t, row.waiting)}
                </span>
              ) : null}
            </>
          )}
        </span>
        {preview !== null ? (
          <span
            className={`${SHELL_CLASS}__row-preview`}
            data-preview-kind={preview.kind}
            aria-hidden="true"
          >
            {preview.kind === "waiting"
              ? waitingPhrase(t, preview.waiting)
              : preview.text}
          </span>
        ) : null}
      </button>
      {row.dispatcher ? (
        <span className={`${SHELL_CLASS}__row-actions`}>
          <button
            type="button"
            className={`${SHELL_CLASS}__row-copy`}
            data-copy-id={row.sessionId}
            aria-label={t("shell.row.copy-id")}
            title={row.sessionId}
            onClick={() => onCopyId(row.sessionId)}
          >
            {row.sessionId}
          </button>
          {onDelete !== undefined ? (
            <button
              type="button"
              className={`${SHELL_CLASS}__row-delete`}
              data-delete-id={row.sessionId}
              data-armed={armedHere ? "true" : "false"}
              aria-label={
                armedHere ? t("shell.row.delete-confirm") : t("shell.row.delete")
              }
              title={t("shell.row.delete-title")}
              onClick={onDeleteClick}
            >
              {armedHere ? t("shell.row.delete-confirm") : t("shell.row.delete")}
            </button>
          ) : null}
        </span>
      ) : null}
    </li>
  );
}










function AddDispatcherSection(props: {
  t: TranslateFn;
  state: ShellState;
  onAdd: (sessionId: string) => void;
}): JSX.Element {
  const { t, state, onAdd } = props;
  const [open, setOpen] = useState(false);
  const picker = describeAddPicker(state);
  return (
    <div className={`${SHELL_CLASS}__add`}>
      <button
        type="button"
        className={`${SHELL_CLASS}__add-toggle`}
        data-add-toggle={open ? "open" : "closed"}
        aria-expanded={open ? "true" : "false"}
        onClick={() => setOpen(!open)}
      >
        {t("shell.add.label")}
      </button>
      {open ? (
        picker.kind === "ready" ? (
          <ul className={`${SHELL_CLASS}__add-list`}>
            {picker.candidates.map((row) => (
              <li key={row.sessionId}>
                <button
                  type="button"
                  className={`${SHELL_CLASS}__add-option`}
                  data-add-id={row.sessionId}
                  title={row.sessionId}
                  onClick={() => {
                    setOpen(false);
                    onAdd(row.sessionId);
                  }}
                >
                  {row.title}
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <div className={`${SHELL_CLASS}__add-empty`} data-add-empty="true">
            {t("shell.add.empty")}
          </div>
        )
      ) : null}
    </div>
  );
}






export function createDispatcherShell(
  t: TranslateFn,
  store: DispatcherShellStore,
  hosts: ShellHosts = {},
): () => JSX.Element {
  return () => {
    const box = useSyncExternalStore(store.subscribe, store.getBox);
    const sidebar = describeShellSidebar(box.state, Date.now());
    const panes = describeShellPanes(box.state);

    
    
    
    
    const [menu, setMenu] = useState<ShellRowMenuState | null>(null);
    const [menuArm, setMenuArm] = useState<ShellDeleteArmState>(
      SHELL_DELETE_IDLE,
    );
    const menuRef = useRef<HTMLDivElement | null>(null);

    const menuVisible = (() => {
      if (menu === null || sidebar.kind !== "ready") return false;
      const row = sidebar.rows.find(
        (candidate) => candidate.sessionId === menu.sessionId,
      );
      return row !== undefined && row.dispatcher;
    })();

    
    
    
    
    
    useEffect(() => {
      if (menu !== null && !menuVisible) setMenu(null);
    }, [menu, menuVisible]);

    
    
    
    
    
    useEffect(() => {
      if (menu === null) return;
      const dismiss = (event: Event): void => {
        if (menuRef.current?.contains(event.target as Node | null)) return;
        setMenu(null);
      };
      const onKey = (event: KeyboardEvent): void => {
        if (event.key === "Escape") setMenu(null);
      };
      const onScroll = (): void => setMenu(null);
      document.addEventListener("pointerdown", dismiss, true);
      document.addEventListener("keydown", onKey);
      document.addEventListener("scroll", onScroll, true);
      return () => {
        document.removeEventListener("pointerdown", dismiss, true);
        document.removeEventListener("keydown", onKey);
        document.removeEventListener("scroll", onScroll, true);
      };
    }, [menu]);

    
    
    
    
    const menuArmedHere =
      menu !== null && menuArm.armedSessionId === menu.sessionId;
    useEffect(() => {
      if (!menuArmedHere) return;
      const remaining = menuArm.armedAtMs + SHELL_DELETE_CONFIRM_MS - Date.now();
      if (remaining <= 0) {
        setMenuArm(SHELL_DELETE_IDLE);
        return;
      }
      const timer = setTimeout(() => setMenuArm(SHELL_DELETE_IDLE), remaining);
      return () => clearTimeout(timer);
    }, [menuArmedHere, menuArm.armedAtMs]);

    const openRowMenu = (
      sessionId: string,
      clientX: number,
      clientY: number,
    ): void => {
      setMenuArm(SHELL_DELETE_IDLE); 
      setMenu({ sessionId, clientX, clientY });
    };
    const menuClosePress = (): void => {
      if (menu === null) return;
      const sessionId = menu.sessionId;
      
      
      
      const press = shellDeletePress(menuArm, sessionId, Date.now());
      setMenuArm(press.state);
      if (press.action === "confirm") {
        setMenu(null);
        hosts.onCloseDispatcherSession?.(sessionId);
      }
    };

    const selectedTitle = (() => {
      if (panes.main.kind !== "conversation") return null;
      const sessionId = panes.main.sessionId;
      if (sidebar.kind !== "ready") return null;
      return sidebar.rows.find((row) => row.sessionId === sessionId)?.title ?? null;
    })();

    return (
      <div className={SHELL_CLASS} data-shell="dispatcher">
        <style>{SHELL_CSS}</style>
        <aside
          className={`${SHELL_CLASS}__sidebar`}
          aria-label={t("shell.sidebar.label")}
        >
          <div className={`${SHELL_CLASS}__sidebar-title`}>
            {t("shell.title")}
          </div>
          {sidebar.kind === "empty" ? (
            <div className={`${SHELL_CLASS}__empty`}>{t("shell.empty")}</div>
          ) : (
            <ul className={`${SHELL_CLASS}__list`}>
              {sidebar.rows.map((row) => (
                <ShellRow
                  key={row.sessionId}
                  t={t}
                  row={row}
                  onSelect={(sessionId) => {
                    store.select(sessionId);
                    hosts.onSelectSession?.(sessionId);
                  }}
                  onCopyId={(sessionId) => {
                    void (hosts.copyToClipboard ?? defaultCopyToClipboard)(
                      sessionId,
                    );
                  }}
                  onDelete={hosts.onDeleteDispatcherSession}
                  onRowContextMenu={
                    hosts.onCloseDispatcherSession !== undefined
                      ? openRowMenu
                      : undefined
                  }
                />
              ))}
            </ul>
          )}
          {hosts.onAddDispatcherSession !== undefined ? (
            <AddDispatcherSection
              t={t}
              state={box.state}
              onAdd={hosts.onAddDispatcherSession}
            />
          ) : null}
        </aside>
        <section className={`${SHELL_CLASS}__main`}>
          {panes.main.kind === "no-selection" ? (
            hosts.onboarding ? (
              
              
              
              
              
              <hosts.onboarding />
            ) : (
              <div className={`${SHELL_CLASS}__noselection`}>
                {t("shell.noselection")}
              </div>
            )
          ) : (
            <>
              <div className={`${SHELL_CLASS}__main-header`}>
                {selectedTitle ?? panes.main.sessionId}
              </div>
              {



}
              {hosts.conversation ? (
                <hosts.conversation sessionId={panes.main.sessionId} />
              ) : (
                <div className={`${SHELL_CLASS}__conversation-pending`}>
                  {t("shell.conversation.pending")}
                </div>
              )}
            </>
          )}
        </section>
        <aside className={`${SHELL_CLASS}__right`} data-pane="right">
          {panes.right.kind === "hosted-roster" && hosts.rosterPanel ? (
            <hosts.rosterPanel sessionId={panes.right.sessionId} />
          ) : null}
        </aside>
        {menu !== null && menuVisible ? (
          
          
          
          <div
            className={`${SHELL_CLASS}__row-menu`}
            data-row-menu={menu.sessionId}
            ref={menuRef}
            style={clampRowMenuPosition(
              menu.clientX,
              menu.clientY,
              window.innerWidth,
              window.innerHeight,
            )}
          >
            <button
              type="button"
              className={`${SHELL_CLASS}__row-menu-item`}
              data-row-menu-close={menu.sessionId}
              data-armed={menuArmedHere ? "true" : "false"}
              aria-label={
                menuArmedHere ? t("shell.row.close-confirm") : t("shell.row.close")
              }
              title={t("shell.row.close-title")}
              onClick={menuClosePress}
            >
              {menuArmedHere
                ? t("shell.row.close-confirm")
                : t("shell.row.close")}
            </button>
          </div>
        ) : null}
      </div>
    );
  };
}
