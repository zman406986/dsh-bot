














import { useEffect, useSyncExternalStore } from "react";
import type { JSX } from "react";
import {
  ROSTER_STALE_RECHECK_MS,
  describeRosterPanel,
  type RosterStore,
} from "./roster-store.js";


export type { TranslateFn } from "./overlay.js";
import type { TranslateFn } from "./overlay.js";


const PANEL_CLASS = "multitask-dispatcher-roster-panel";


export function createRosterPanel(
  t: TranslateFn,
  store: RosterStore,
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
        <div className={`${PANEL_CLASS}__title`}>{t("roster.title")}</div>
        {view.kind === "unavailable" ? (
          <div className={`${PANEL_CLASS}__unavailable`}>
            {t("roster.unavailable")}
          </div>
        ) : view.kind === "empty" ? (
          <div className={`${PANEL_CLASS}__empty`}>{t("roster.empty")}</div>
        ) : (
          <ul className={`${PANEL_CLASS}__list`}>
            {view.rows.map((row) => (
              <li
                key={row.workerId}
                className={`${PANEL_CLASS}__row`}
                data-status={row.statusLabel}
              >
                <span className={`${PANEL_CLASS}__row-title`}>{row.title}</span>
                <span className={`${PANEL_CLASS}__row-status`}>
                  {row.statusLabel}
                </span>
                {row.todoId !== null ? (
                  <span className={`${PANEL_CLASS}__row-todo`}>
                    {row.todoId}
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </div>
    );
  };
}
