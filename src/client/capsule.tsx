





























































import { useEffect, useSyncExternalStore } from "react";
import type { JSX } from "react";
import {
  CAPSULE_ACTIVATION_PITCH_KEY,
  CAPSULE_CHIP_OPEN_KEY,
  CAPSULE_CHIP_WAKE_KEY,
  CAPSULE_CHIP_WORKERS_KEY,
  CAPSULE_COLLAPSE_KEY,
  CAPSULE_DELIVERABLES_COLLAPSE_KEY,
  CAPSULE_DELIVERABLES_COUNT_KEY,
  CAPSULE_DELIVERABLES_EXPAND_KEY,
  CAPSULE_DELIVERABLES_LABEL_KEY,
  CAPSULE_DOT_KEYS,
  CAPSULE_FOOTER_FLAG_OFF_KEY,
  CAPSULE_FOOTER_FLAG_ON_KEY,
  CAPSULE_FOOTER_SETTINGS_HINT_KEY,
  describeCapsuleActivationRow,
  describeCapsuleChip,
  describeCapsuleDeliverables,
  dispatchActivationIntent,
  noopOnActivationIntent,
  type CapsuleFooterBox,
  type CapsuleFooterStore,
  type CapsuleStore,
  type OnActivationIntent,
} from "./capsule-store.js";
import {
  type CapsuleActionStatus,
  type CapsuleActionStatusBox,
  type SteerPrefillOutcome,
} from "./actions.js";
import { createRosterPanel } from "./panel.js";
import {
  ROSTER_STALE_RECHECK_MS,
  formatTemplate,
  type RosterStore,
} from "./roster-store.js";
import type { TranslateFn } from "./overlay.js";


const CAPSULE_CLASS = "multitask-dispatcher-capsule";


const noopSubscribe = () => () => {};
const IDLE_STATUS_BOX: CapsuleActionStatusBox = { copyKey: null, version: 0 };
const noopStatusBox = (): CapsuleActionStatusBox => IDLE_STATUS_BOX;
const IDLE_FOOTER_BOX: CapsuleFooterBox = { flagEnabled: null, version: 0 };
const noopFooterBox = (): CapsuleFooterBox => IDLE_FOOTER_BOX;





















export const CAPSULE_CSS = `
.${CAPSULE_CLASS}{position:absolute;top:8px;right:8px;font-size:12px;line-height:1.5}
.${CAPSULE_CLASS}__chip{display:inline-flex;align-items:center;gap:6px;padding:3px 10px;border-radius:12px;border:1px solid var(--dsw-alias-border-l3);background:var(--dsw-alias-bg-layer-3);color:var(--dsw-alias-label-primary);cursor:pointer;font:inherit}
.${CAPSULE_CLASS}__dot{flex:none;width:8px;height:8px;border-radius:50%;background:var(--dsw-alias-label-tertiary)}
.${CAPSULE_CLASS}__dot[data-dot="active"]{background:var(--dsw-alias-state-business-primary)}
.${CAPSULE_CLASS}__dot[data-dot="error"]{background:var(--dsw-alias-state-error-primary)}
.${CAPSULE_CLASS}__count{opacity:.75}
.${CAPSULE_CLASS}__wake{padding:0 6px;border-radius:8px;border:1px solid currentColor;color:var(--dsw-alias-state-success-primary)}
.${CAPSULE_CLASS}__card{width:320px;max-width:calc(100vw - 16px);max-height:60vh;overflow:auto;padding:10px;border:1px solid var(--dsw-alias-border-l3);border-radius:8px;background:var(--dsw-alias-bg-layer-3);color:var(--dsw-alias-label-primary);box-shadow:var(--dsw-elevation-panel)}
.${CAPSULE_CLASS}__card-bar{display:flex;justify-content:flex-end;margin-bottom:6px}
.${CAPSULE_CLASS}__collapse{border:none;background:transparent;color:inherit;opacity:.6;cursor:pointer;font:inherit;font-size:11px;padding:0}
.${CAPSULE_CLASS}__collapse:hover{opacity:1}
.${CAPSULE_CLASS}__activation{display:flex;flex-direction:column;gap:8px}
.${CAPSULE_CLASS}__activation[data-composition="activated"]{margin-bottom:10px;padding-bottom:10px;border-bottom:1px solid var(--dsw-alias-border-l2)}
.${CAPSULE_CLASS}__activation-state{font-weight:600}
.${CAPSULE_CLASS}__activation-pitch{opacity:.7}
.${CAPSULE_CLASS}__activation-button{align-self:flex-start;padding:3px 10px;border-radius:6px;border:1px solid var(--dsw-alias-border-l3);background:var(--dsw-alias-interactive-bg-hover);color:inherit;cursor:pointer;font:inherit}
.${CAPSULE_CLASS}__activation-button:hover{border-color:var(--dsw-alias-label-tertiary)}
.${CAPSULE_CLASS}__action-notice{opacity:.85;color:var(--dsw-alias-state-error-primary);font-size:11px}
.${CAPSULE_CLASS}__deliverables{display:flex;flex-wrap:wrap;align-items:baseline;gap:6px;margin-top:10px;padding-top:8px;border-top:1px solid var(--dsw-alias-border-l2)}
.${CAPSULE_CLASS}__deliverables-label{font-weight:600}
.${CAPSULE_CLASS}__deliverables-count{opacity:.75}
.${CAPSULE_CLASS}__deliverables-toggle{border:none;background:transparent;color:inherit;opacity:.6;cursor:pointer;font:inherit;font-size:11px;padding:0}
.${CAPSULE_CLASS}__deliverables-toggle:hover{opacity:1}
.${CAPSULE_CLASS}__deliverables-excerpt{flex-basis:100%;white-space:pre-wrap;word-break:break-word;opacity:.85;font-size:11px}
.${CAPSULE_CLASS}__footer{display:flex;flex-wrap:wrap;gap:2px 12px;margin-top:10px;padding-top:8px;border-top:1px solid var(--dsw-alias-border-l2);opacity:.7;font-size:11px}
`;

















export function createDispatcherCapsule(
  t: TranslateFn,
  store: RosterStore,
  capsule: CapsuleStore,
  onActivationIntent: OnActivationIntent = noopOnActivationIntent,
  actionStatus?: CapsuleActionStatus,
  onRowSteer?: (workerId: string) => SteerPrefillOutcome,
  footer?: CapsuleFooterStore,
): () => JSX.Element {
  const Panel = createRosterPanel(t, store, onRowSteer);
  return () => {
    const box = useSyncExternalStore(store.subscribe, store.getBox);
    const expansion = useSyncExternalStore(capsule.subscribe, capsule.getBox);
    const actionBox = useSyncExternalStore(
      actionStatus?.subscribe ?? noopSubscribe,
      actionStatus?.getBox ?? noopStatusBox,
    );
    const footerBox = useSyncExternalStore(
      footer?.subscribe ?? noopSubscribe,
      footer?.getBox ?? noopFooterBox,
    );
    const now = Date.now();
    const chip = describeCapsuleChip(box.state, now);
    const activation = describeCapsuleActivationRow(box.state, now);
    const deliverables = describeCapsuleDeliverables(box.state, now);
    const affordance = activation.affordance;

    
    
    
    
    useEffect(() => {
      const handle = setInterval(store.refresh, ROSTER_STALE_RECHECK_MS);
      return () => clearInterval(handle);
    }, [store]);

    if (expansion.expanded) {
      return (
        <div className={CAPSULE_CLASS} data-expanded="true">
          <style>{CAPSULE_CSS}</style>
          <div className={`${CAPSULE_CLASS}__card`}>
            <div className={`${CAPSULE_CLASS}__card-bar`}>
              <button
                type="button"
                className={`${CAPSULE_CLASS}__collapse`}
                onClick={capsule.collapse}
              >
                {t(CAPSULE_COLLAPSE_KEY)}
              </button>
            </div>
            {


}
            <div
              className={`${CAPSULE_CLASS}__activation`}
              data-composition={activation.composition}
            >
              <div className={`${CAPSULE_CLASS}__activation-state`}>
                {t(activation.stateKey)}
              </div>
              {activation.composition === "dormant" ? (
                <div className={`${CAPSULE_CLASS}__activation-pitch`}>
                  {t(CAPSULE_ACTIVATION_PITCH_KEY)}
                </div>
              ) : null}
              {affordance !== null ? (
                <button
                  type="button"
                  className={`${CAPSULE_CLASS}__activation-button`}
                  data-intent={affordance.intent}
                  onClick={() =>
                    dispatchActivationIntent(affordance, onActivationIntent)
                  }
                >
                  {t(affordance.labelKey)}
                </button>
              ) : null}
              {



}
              {actionBox.copyKey !== null ? (
                <div className={`${CAPSULE_CLASS}__action-notice`}>
                  {t(actionBox.copyKey)}
                </div>
              ) : null}
            </div>
            {


}
            {activation.composition === "activated" ? <Panel /> : null}
            {



}
            {activation.composition === "activated" && deliverables.visible ? (
              <div
                className={`${CAPSULE_CLASS}__deliverables`}
                data-count={deliverables.count}
              >
                <span className={`${CAPSULE_CLASS}__deliverables-label`}>
                  {t(CAPSULE_DELIVERABLES_LABEL_KEY)}
                </span>
                <span className={`${CAPSULE_CLASS}__deliverables-count`}>
                  {formatTemplate(t(CAPSULE_DELIVERABLES_COUNT_KEY), {
                    count: String(deliverables.count ?? 0),
                  })}
                </span>
                {deliverables.excerpt !== null ? (
                  <button
                    type="button"
                    className={`${CAPSULE_CLASS}__deliverables-toggle`}
                    data-open={expansion.deliverablesOpen}
                    aria-expanded={expansion.deliverablesOpen}
                    onClick={capsule.toggleDeliverables}
                  >
                    {t(
                      expansion.deliverablesOpen
                        ? CAPSULE_DELIVERABLES_COLLAPSE_KEY
                        : CAPSULE_DELIVERABLES_EXPAND_KEY,
                    )}
                  </button>
                ) : null}
                {deliverables.excerpt !== null && expansion.deliverablesOpen ? (
                  <div className={`${CAPSULE_CLASS}__deliverables-excerpt`}>
                    {deliverables.excerpt.title.length > 0
                      ? `${deliverables.excerpt.title}: `
                      : ""}
                    {deliverables.excerpt.text}
                  </div>
                ) : null}
              </div>
            ) : null}
            {








}
            <div
              className={`${CAPSULE_CLASS}__footer`}
              data-flag={
                footerBox.flagEnabled === null
                  ? "unknown"
                  : footerBox.flagEnabled
                    ? "on"
                    : "off"
              }
            >
              {footerBox.flagEnabled !== null ? (
                <span className={`${CAPSULE_CLASS}__footer-flag`}>
                  {t(
                    footerBox.flagEnabled
                      ? CAPSULE_FOOTER_FLAG_ON_KEY
                      : CAPSULE_FOOTER_FLAG_OFF_KEY,
                  )}
                </span>
              ) : null}
              <span className={`${CAPSULE_CLASS}__footer-hint`}>
                {t(CAPSULE_FOOTER_SETTINGS_HINT_KEY)}
              </span>
            </div>
          </div>
        </div>
      );
    }

    return (
      <div className={CAPSULE_CLASS} data-expanded="false">
        <style>{CAPSULE_CSS}</style>
        <button
          type="button"
          className={`${CAPSULE_CLASS}__chip`}
          data-dot={chip.dot}
          aria-label={t(CAPSULE_CHIP_OPEN_KEY)}
          onClick={capsule.expand}
        >
          {
}
          <span
            className={`${CAPSULE_CLASS}__dot`}
            data-dot={chip.dot}
            role="img"
            aria-label={t(CAPSULE_DOT_KEYS[chip.dot])}
          />
          {chip.workerCount !== null ? (
            <span className={`${CAPSULE_CLASS}__count`}>
              {formatTemplate(t(CAPSULE_CHIP_WORKERS_KEY), {
                count: String(chip.workerCount),
              })}
            </span>
          ) : null}
          {chip.wakeCount !== null && chip.wakeCount > 0 ? (
            <span className={`${CAPSULE_CLASS}__wake`}>
              {formatTemplate(t(CAPSULE_CHIP_WAKE_KEY), {
                count: String(chip.wakeCount),
              })}
            </span>
          ) : null}
        </button>
      </div>
    );
  };
}
