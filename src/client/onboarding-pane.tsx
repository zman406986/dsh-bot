


































import { useSyncExternalStore } from "react";
import type { JSX } from "react";
import type { TranslateFn } from "./overlay.js";
import { formatTemplate } from "./roster-store.js";
import {
  ONBOARDING_BEATS,
  describeOnboardingPane,
  type OnboardingStore,
} from "./onboarding.js";
import type { DispatcherShellStore } from "./shell-store.js";


export const ONBOARDING_CLASS = "multitask-dispatcher-onboarding";









export const ONBOARDING_CSS = `
.multitask-dispatcher-onboarding{display:flex;flex-direction:column;gap:10px;margin:auto;max-width:460px;padding:16px;border-radius:10px;border:1px solid var(--dsw-alias-border-l3);background:var(--dsw-alias-bg-layer-3);font-size:13px;line-height:1.5}
.multitask-dispatcher-onboarding__title{margin:0;font-weight:600}
.multitask-dispatcher-onboarding__body{margin:0;opacity:.75}
.multitask-dispatcher-onboarding__meta{display:flex;align-items:center;gap:8px;opacity:.6;font-size:11px}
.multitask-dispatcher-onboarding__dots{display:flex;gap:4px}
.multitask-dispatcher-onboarding__dot{width:6px;height:6px;border-radius:50%;background:var(--dsw-alias-label-tertiary)}
.multitask-dispatcher-onboarding__dot[data-active="true"]{background:var(--dsw-alias-state-business-primary)}
.multitask-dispatcher-onboarding__actions{display:flex;justify-content:space-between;align-items:center;gap:8px;margin-top:2px}
.multitask-dispatcher-onboarding__button{padding:4px 12px;border-radius:8px;border:1px solid var(--dsw-alias-border-l3);background:transparent;color:inherit;font:inherit;cursor:pointer}
.multitask-dispatcher-onboarding__button:hover{border-color:var(--dsw-alias-label-tertiary)}
.multitask-dispatcher-onboarding__button[data-primary="true"]{border-color:var(--dsw-alias-state-business-primary);background:var(--dsw-alias-bg-layer-1)}
.multitask-dispatcher-onboarding__settled{margin:auto;max-width:460px;padding:16px;opacity:.6;text-align:center}
.multitask-dispatcher-onboarding__save-failed{margin:0 0 8px;padding:8px 10px;border-radius:8px;border:1px solid var(--dsw-alias-state-warn-primary);opacity:.8}
`;








export function createOnboardingPane(
  t: TranslateFn,
  store: OnboardingStore,
  shell: DispatcherShellStore,
  actions: { readonly onSeen: () => void },
): () => JSX.Element {
  return () => {
    const box = useSyncExternalStore(store.subscribe, store.getBox);
    
    
    const shellBox = useSyncExternalStore(shell.subscribe, shell.getBox);

    const view = describeOnboardingPane(box, shellBox.state.mirrors);
    const complete = (): void => {
      store.complete();
      actions.onSeen();
    };

    return (
      <div
        className={ONBOARDING_CLASS}
        data-onboarding={view.kind}
        data-beat={view.kind === "beats" ? view.beatId : undefined}
      >
        <style>{ONBOARDING_CSS}</style>
        {view.kind === "beats" ? (
          <>
            <h2 className={`${ONBOARDING_CLASS}__title`}>{t(view.titleKey)}</h2>
            <p className={`${ONBOARDING_CLASS}__body`}>{t(view.bodyKey)}</p>
            <div className={`${ONBOARDING_CLASS}__meta`}>
              <span className={`${ONBOARDING_CLASS}__dots`} aria-hidden="true">
                {ONBOARDING_BEATS.map((entry, index) => (
                  <span
                    key={entry.id}
                    className={`${ONBOARDING_CLASS}__dot`}
                    data-active={
                      index === view.activeDot ? "true" : "false"
                    }
                  />
                ))}
              </span>
              <span>
                {formatTemplate(t("shell.onboard.step"), {
                  current: String(view.stepCurrent),
                  total: String(view.stepTotal),
                })}
              </span>
            </div>
            <div className={`${ONBOARDING_CLASS}__actions`}>
              <button
                type="button"
                className={`${ONBOARDING_CLASS}__button`}
                onClick={complete}
              >
                {t("shell.onboard.skip")}
              </button>
              <button
                type="button"
                className={`${ONBOARDING_CLASS}__button`}
                data-primary="true"
                onClick={view.isLast ? complete : () => store.advance()}
              >
                {t(view.isLast ? "shell.onboard.done" : "shell.onboard.next")}
              </button>
            </div>
          </>
        ) : (
          
          
          
          <div className={`${ONBOARDING_CLASS}__settled-wrap`}>
            {view.kind === "settled" && view.saveFailed ? (
              <p className={`${ONBOARDING_CLASS}__save-failed`}>
                {t("shell.onboard.save-failed")}
              </p>
            ) : null}
            <div className={`${ONBOARDING_CLASS}__settled`}>
              {t("shell.noselection")}
            </div>
          </div>
        )}
      </div>
    );
  };
}
