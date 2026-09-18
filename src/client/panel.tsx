




































import { useEffect, useState, useSyncExternalStore } from "react";
import type { JSX } from "react";
import {
  ROSTER_FINISHED_COUNT_KEY,
  ROSTER_STALE_RECHECK_MS,
  describeRosterPanel,
  formatTemplate,
  rosterBlockedKey,
  type RosterRowView,
  type RosterSectionView,
  type RosterStore,
} from "./roster-store.js";
import {
  ROSTER_STEER_BUTTON_KEY,
  ROSTER_STEER_COPY_FALLBACK_KEY,
  ROSTER_STEER_HINT_KEY,
  type SteerPrefillOutcome,
} from "./actions.js";


export type { TranslateFn } from "./overlay.js";
import type { TranslateFn } from "./overlay.js";


const PANEL_CLASS = "multitask-dispatcher-roster-panel";











export const ROSTER_PANEL_CSS = `
.multitask-dispatcher-roster-panel{font-size:12px;line-height:1.5;min-width:0}
.multitask-dispatcher-roster-panel__title{font-weight:600;margin-bottom:6px}
.multitask-dispatcher-roster-panel__unavailable,
.multitask-dispatcher-roster-panel__empty,
.multitask-dispatcher-roster-panel__loading{opacity:.7}
.multitask-dispatcher-roster-panel__sections{display:flex;flex-direction:column;gap:12px}
.multitask-dispatcher-roster-panel__section-title{font-weight:600;opacity:.75;margin-bottom:4px}
.multitask-dispatcher-roster-panel__list{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:10px}
.multitask-dispatcher-roster-panel__row{display:flex;align-items:flex-start;gap:8px;min-width:0}
.multitask-dispatcher-roster-panel__row[data-finished="true"] .multitask-dispatcher-roster-panel__row-title,
.multitask-dispatcher-roster-panel__row[data-finished="true"] .multitask-dispatcher-roster-panel__row-status{opacity:.6}
.multitask-dispatcher-roster-panel__dot{flex:none;position:relative;width:8px;height:8px;margin-top:4px;border-radius:50%;background:var(--dsw-alias-label-tertiary)}
.multitask-dispatcher-roster-panel__dot[data-visual="working"]{background:var(--dsw-alias-state-business-primary)}
.multitask-dispatcher-roster-panel__dot[data-visual="starting"]{background:var(--dsw-alias-state-warn-primary)}
.multitask-dispatcher-roster-panel__dot[data-visual="done"]{background:var(--dsw-alias-state-success-primary)}
.multitask-dispatcher-roster-panel__dot[data-visual="failed"]{background:var(--dsw-alias-state-error-primary)}
.multitask-dispatcher-roster-panel__dot[data-visual="stopped"]{background:var(--dsw-alias-label-tertiary)}
.multitask-dispatcher-roster-panel__dot[data-visual="working"]::after{content:"";position:absolute;inset:-3px;border-radius:50%;border:2px solid color-mix(in srgb,var(--dsw-alias-state-business-primary) 55%,transparent);animation:multitask-dispatcher-roster-ring 1.6s ease-out infinite}
@keyframes multitask-dispatcher-roster-ring{0%{transform:scale(.6);opacity:.9}100%{transform:scale(1.5);opacity:0}}
@media (prefers-reduced-motion: reduce){.multitask-dispatcher-roster-panel__dot[data-visual="working"]::after{animation:none;transform:none;opacity:.35}}
.multitask-dispatcher-roster-panel__row-body{display:flex;flex-direction:column;gap:2px;min-width:0;flex:1}
.multitask-dispatcher-roster-panel__row-title{font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.multitask-dispatcher-roster-panel__row-detail{opacity:.55}
.multitask-dispatcher-roster-panel__row-status{opacity:.75}
.multitask-dispatcher-roster-panel__row-activity{opacity:.55}
.multitask-dispatcher-roster-panel__row-todo{opacity:.45;font-size:11px;max-width:16ch;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.multitask-dispatcher-roster-panel__row-marker{align-self:flex-start;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding:0 6px;border-radius:8px;border:1px solid currentColor}
.multitask-dispatcher-roster-panel__row-marker--blocked{color:var(--dsw-alias-state-warn-primary)}
.multitask-dispatcher-roster-panel__row-marker--landed{color:var(--dsw-alias-state-success-primary)}
.multitask-dispatcher-roster-panel__row-steer{display:flex;align-items:center;gap:6px;margin-top:2px;flex-wrap:wrap}
.multitask-dispatcher-roster-panel__steer{align-self:flex-start;padding:1px 8px;border-radius:6px;border:1px solid var(--dsw-alias-border-l3);background:transparent;color:inherit;opacity:.75;cursor:pointer;font:inherit;font-size:11px}
.multitask-dispatcher-roster-panel__steer:hover{opacity:1;border-color:var(--dsw-alias-label-tertiary)}
.multitask-dispatcher-roster-panel__steer-hint{opacity:.6;font-size:11px;min-width:0}
.multitask-dispatcher-roster-panel__finished-count{opacity:.5;font-size:11px}
.multitask-dispatcher-roster-panel__finished-count > summary{opacity:1;cursor:default}
`;


function blockedPhrase(t: TranslateFn, row: RosterRowView): string {
  const blocked = row.blocked;
  if (blocked === null) return "";
  const template = t(rosterBlockedKey(blocked.class));
  
  const safe =
    template === rosterBlockedKey(blocked.class)
      ? t("roster.blocked.other")
      : template;
  return formatTemplate(safe, { target: blocked.target });
}


function activityLine(t: TranslateFn, row: RosterRowView): string {
  const toolCalls = formatTemplate(t("roster.activity.toolcalls"), {
    count: String(row.toolCallCount),
  });
  return `${row.statusLabel} · ${row.elapsedText} · ${toolCalls}`;
}





function detailLine(row: RosterRowView): string {
  return `${row.startText} · ${row.kindLabel}`;
}















function RosterRow(props: {
  t: TranslateFn;
  row: RosterRowView;
  onSteer?: ((workerId: string) => SteerPrefillOutcome) | undefined;
}): JSX.Element {
  const { t, row, onSteer } = props;
  const [steerCopyKey, setSteerCopyKey] = useState<string | null>(null);
  return (
    <li
      className={`${PANEL_CLASS}__row`}
      data-status={row.statusLabel}
      data-visual={row.visual}
      data-marker={row.marker?.kind ?? ""}
      data-section={row.section}
      data-finished={row.finished ? "true" : "false"}
    >
      {
}
      <span
        className={`${PANEL_CLASS}__dot`}
        data-status={row.statusLabel}
        data-visual={row.visual}
        aria-hidden="true"
      />
      <span className={`${PANEL_CLASS}__row-body`}>
        <span className={`${PANEL_CLASS}__row-title`}>{row.title}</span>
        {row.marker?.kind === "blocked" ? (
          <span
            className={`${PANEL_CLASS}__row-marker ${PANEL_CLASS}__row-marker--blocked`}
          >
            {blockedPhrase(t, row)}
          </span>
        ) : row.marker?.kind === "landed" ? (
          <span
            className={`${PANEL_CLASS}__row-marker ${PANEL_CLASS}__row-marker--landed`}
          >
            {t("roster.landed")}
          </span>
        ) : null}
        <span className={`${PANEL_CLASS}__row-status`}>
          {row.statusLabel}
        </span>
        <span className={`${PANEL_CLASS}__row-detail`}>{detailLine(row)}</span>
        <span className={`${PANEL_CLASS}__row-activity`}>
          {activityLine(t, row)}
        </span>
        {row.todoId !== null ? (
          <span className={`${PANEL_CLASS}__row-todo`}>{row.todoId}</span>
        ) : null}
        {onSteer !== undefined && row.finished === false ? (
          <span className={`${PANEL_CLASS}__row-steer`}>
            <button
              type="button"
              className={`${PANEL_CLASS}__steer`}
              data-worker={row.workerId}
              onClick={() => {
                const outcome = onSteer(row.workerId);
                setSteerCopyKey(
                  outcome.kind === "prefilled"
                    ? ROSTER_STEER_HINT_KEY
                    : ROSTER_STEER_COPY_FALLBACK_KEY,
                );
              }}
            >
              {t(ROSTER_STEER_BUTTON_KEY)}
            </button>
            {steerCopyKey !== null ? (
              <span className={`${PANEL_CLASS}__steer-hint`}>
                {formatTemplate(t(steerCopyKey), { workerId: row.workerId })}
              </span>
            ) : null}
          </span>
        ) : null}
      </span>
    </li>
  );
}






function rosterSection(
  t: TranslateFn,
  section: RosterSectionView,
  onSteer?: (workerId: string) => SteerPrefillOutcome,
): JSX.Element | null {
  const visible = section.rows.filter((row) => !row.collapsed);
  const collapsed = section.rows.filter((row) => row.collapsed);
  if (visible.length === 0 && collapsed.length === 0) return null;
  const list = (rows: readonly RosterRowView[]) =>
    rows.length === 0 ? null : (
      <ul className={`${PANEL_CLASS}__list`}>
        {rows.map((row) => (
          <RosterRow key={row.workerId} t={t} row={row} onSteer={onSteer} />
        ))}
      </ul>
    );
  return (
    <div
      key={section.id}
      className={`${PANEL_CLASS}__section`}
      data-section={section.id}
    >
      <div className={`${PANEL_CLASS}__section-title`}>
        {t(section.titleKey)}
      </div>
      {list(visible)}
      {collapsed.length > 0 ? (
        <details className={`${PANEL_CLASS}__finished-count`}>
          <summary>
            {formatTemplate(t(ROSTER_FINISHED_COUNT_KEY), {
              count: String(collapsed.length),
            })}
          </summary>
          {list(collapsed)}
        </details>
      ) : null}
    </div>
  );
}








export function createRosterPanel(
  t: TranslateFn,
  store: RosterStore,
  onSteer?: (workerId: string) => SteerPrefillOutcome,
): () => JSX.Element {
  return () => {
    const box = useSyncExternalStore(store.subscribe, store.getBox);
    const view = describeRosterPanel(box.state, Date.now());

    
    
    
    useEffect(() => {
      const handle = setInterval(store.refresh, ROSTER_STALE_RECHECK_MS);
      return () => clearInterval(handle);
    }, [store]);

    return (
      <div className={PANEL_CLASS}>
        <style>{ROSTER_PANEL_CSS}</style>
        <div className={`${PANEL_CLASS}__title`}>{t("roster.title")}</div>
        {view.kind === "unavailable" ? (
          <div className={`${PANEL_CLASS}__unavailable`}>
            {t("roster.unavailable")}
          </div>
        ) : view.kind === "loading" ? (
          <div className={`${PANEL_CLASS}__loading`}>{t("roster.loading")}</div>
        ) : view.kind === "empty" ? (
          <div className={`${PANEL_CLASS}__empty`}>{t("roster.empty")}</div>
        ) : (
          <div className={`${PANEL_CLASS}__sections`}>
            {view.sections.map((section) => rosterSection(t, section, onSteer))}
          </div>
        )}
      </div>
    );
  };
}
