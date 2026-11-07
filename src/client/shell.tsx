





























































import { Component, useEffect, useState, useSyncExternalStore } from "react";
import type { ComponentType, JSX, ReactNode } from "react";
import type { TranslateFn } from "./overlay.js";
import {
  ROSTER_STALE_RECHECK_MS,
  formatCount,
} from "./roster-store.js";
import {
  describeRowPreview,
  describeShellPanes,
  describeShellSidebar,
  type DispatcherShellStore,
  type ShellRowView,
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
.multitask-dispatcher-shell__row-copy{position:absolute;width:1px;height:1px;margin:-1px;padding:0;border:0;overflow:hidden;clip:rect(0 0 0 0);clip-path:inset(50%);white-space:nowrap;background:transparent;color:inherit;font:inherit;font-size:11px;cursor:pointer}
.multitask-dispatcher-shell__row-copy:hover{opacity:.9;text-decoration:underline}
.multitask-dispatcher-shell__list li:hover .multitask-dispatcher-shell__row-copy,.multitask-dispatcher-shell__list li:focus-within .multitask-dispatcher-shell__row-copy{position:static;width:auto;height:auto;max-width:100%;margin:2px 8px 0;padding:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;clip:auto;clip-path:none;opacity:.55}
.multitask-dispatcher-shell__list li:hover .multitask-dispatcher-shell__row-copy:hover,.multitask-dispatcher-shell__list li:focus-within .multitask-dispatcher-shell__row-copy:hover{opacity:.9;text-decoration:underline}
.multitask-dispatcher-shell__main{display:flex;flex-direction:column;min-width:0;min-height:0}
.multitask-dispatcher-shell__main-header{padding:10px 14px;border-bottom:1px solid var(--dsw-alias-border-l3);font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.multitask-dispatcher-shell__conversation-pending{padding:14px;opacity:.6}
.multitask-dispatcher-shell__noselection{margin:auto;opacity:.6;padding:14px}
.multitask-dispatcher-shell__right{min-height:0;overflow-y:auto;border-left:1px solid var(--dsw-alias-border-l3);background:var(--dsw-alias-bg-layer-3);padding:10px}
.multitask-dispatcher-shell__seat-failed{margin:auto;padding:14px;opacity:.7;color:var(--dsw-alias-state-error-primary)}
`;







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
  _waiting: Exclude<ShellWaitingMarker, null>,
): string {
  return t("roster.landed");
}














export interface ShellHosts {
  






  readonly rosterPanel?: ComponentType<{ readonly sessionId: string }>;
  







  readonly conversation?: ComponentType<{ readonly sessionId: string }>;
  







  readonly onSelectSession?: (sessionId: string) => void;
  








  readonly onboarding?: ComponentType | undefined;
  








  readonly copyToClipboard?: (text: string) => void | Promise<void>;
}








function containCopy(write: () => void | Promise<void>): void {
  try {
    void Promise.resolve(write()).catch(() => {});
  } catch {
    
  }
}


function defaultCopyToClipboard(text: string): void {
  containCopy(() => navigator.clipboard?.writeText(text));
}








function ShellRow(props: {
  t: TranslateFn;
  row: ShellRowView;
  onSelect: (sessionId: string) => void;
  onCopyId: (sessionId: string) => void;
}): JSX.Element {
  const { t, row, onSelect, onCopyId } = props;
  const presence = row.presence;
  const presenceAvailable = row.presenceAvailable;
  const dot = describePresenceDot(row);
  const preview = describeRowPreview(row, presenceAvailable);
  return (
    <li>
      <button
        type="button"
        className={`${SHELL_CLASS}__row`}
        data-session-id={row.sessionId}
        data-dispatcher={row.dispatcher ? "true" : "false"}
        data-selected={row.selected ? "true" : "false"}
        data-presence={dot}
        aria-current={row.selected ? "true" : undefined}
        onClick={() => onSelect(row.sessionId)}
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
                  {formatCount(t, "shell.row.working", presence.working)}
                </span>
              ) : null}
              {presence.needsYou > 0 ? (
                <span className={`${SHELL_CLASS}__chip--needs-you`}>
                  {formatCount(t, "shell.row.needs-you", presence.needsYou)}
                </span>
              ) : null}
              {presence.finished > 0 ? (
                <span className={`${SHELL_CLASS}__chip--finished`}>
                  {formatCount(t, "shell.row.finished", presence.finished)}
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
        <button
          type="button"
          className={`${SHELL_CLASS}__row-copy`}
          data-copy-id={row.sessionId}
          aria-label={`${t("shell.row.copy-id")}: ${row.sessionId}`}
          title={row.sessionId}
          onClick={() => onCopyId(row.sessionId)}
        >
          {row.sessionId}
        </button>
      ) : null}
    </li>
  );
}











export class ShellSeatBoundary extends Component<
  { readonly t: TranslateFn; readonly children?: ReactNode },
  { readonly failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError(): { readonly failed: boolean } {
    return { failed: true };
  }

  componentDidCatch(): void {
    
  }

  render(): ReactNode {
    if (this.state.failed) {
      return (
        <div className={`${SHELL_CLASS}__seat-failed`} role="status">
          {this.props.t("shell.seat.failed")}
        </div>
      );
    }
    return this.props.children;
  }
}






export function createDispatcherShell(
  t: TranslateFn,
  store: DispatcherShellStore,
  hosts: ShellHosts = {},
): () => JSX.Element {
  return () => {
    const box = useSyncExternalStore(store.subscribe, store.getBox);
    
    
    
    
    const [clock, setClock] = useState(() => Date.now());
    useEffect(() => {
      const handle = setInterval(
        () => setClock(Date.now()),
        ROSTER_STALE_RECHECK_MS,
      );
      return () => clearInterval(handle);
    }, []);
    const sidebar = describeShellSidebar(box.state, clock);
    const panes = describeShellPanes(box.state);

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
                    containCopy(() =>
                      (hosts.copyToClipboard ?? defaultCopyToClipboard)(
                        sessionId,
                      ),
                    );
                  }}
                />
              ))}
            </ul>
          )}
        </aside>
        <section className={`${SHELL_CLASS}__main`}>
          {panes.main.kind === "no-selection" ? (
            hosts.onboarding ? (
              
              
              
              
              
              <ShellSeatBoundary t={t} key="onboarding">
                <hosts.onboarding />
              </ShellSeatBoundary>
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
              <ShellSeatBoundary
                t={t}
                key={`conversation:${panes.main.sessionId}`}
              >
                {hosts.conversation ? (
                  <hosts.conversation sessionId={panes.main.sessionId} />
                ) : (
                  <div className={`${SHELL_CLASS}__conversation-pending`}>
                    {t("shell.conversation.pending")}
                  </div>
                )}
              </ShellSeatBoundary>
            </>
          )}
        </section>
        <aside className={`${SHELL_CLASS}__right`} data-pane="right">
          {panes.right.kind === "hosted-roster" && hosts.rosterPanel ? (
            <ShellSeatBoundary t={t} key={`roster:${panes.right.sessionId}`}>
              <hosts.rosterPanel sessionId={panes.right.sessionId} />
            </ShellSeatBoundary>
          ) : null}
        </aside>
      </div>
    );
  };
}
