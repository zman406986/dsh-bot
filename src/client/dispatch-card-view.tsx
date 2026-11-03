


















import type { JSX } from "react";
import type { TranslateFn } from "./overlay.js";
import { APPROVAL_CARD_CLASS, APPROVAL_CARD_CSS } from "./approval-styles.js";
import type { WorkerDispatchCard } from "./dispatch-card.js";


export const DISPATCH_CARD_KEYS = {
  gating: "shell.dispatch.gating",
} as const;






export function DispatchCardView(props: {
  t: TranslateFn;
  card: WorkerDispatchCard;
}): JSX.Element {
  const { t, card } = props;
  const outcome =
    card.outcome.kind === "spawned"
      ? card.outcome.workerId
      : `refused: ${card.outcome.reason}`;
  return (
    <div
      className={`${APPROVAL_CARD_CLASS}__dispatch`}
      data-card-kind={card.cardKind}
      data-gating={card.gating}
      data-tool-call-id={card.toolCallId}
    >
      <style>{APPROVAL_CARD_CSS}</style>
      <span className={`${APPROVAL_CARD_CLASS}__dispatch-title`}>
        {card.title ?? card.toolCallId}
      </span>
      {card.streamKey !== null ? (
        <span className={`${APPROVAL_CARD_CLASS}__field`} data-field="stream">
          <span className={`${APPROVAL_CARD_CLASS}__field-label`}>
            {t("toolview.field.stream")}
          </span>
          <span className={`${APPROVAL_CARD_CLASS}__field-value`}>
            {card.streamKey}
          </span>
        </span>
      ) : null}
      <span className={`${APPROVAL_CARD_CLASS}__field`} data-field="outcome">
        <span className={`${APPROVAL_CARD_CLASS}__field-label`}>
          {t("toolview.field.outcome")}
        </span>
        <span className={`${APPROVAL_CARD_CLASS}__field-value`}>{outcome}</span>
      </span>
      <span className={`${APPROVAL_CARD_CLASS}__field`} data-field="gating">
        <span className={`${APPROVAL_CARD_CLASS}__field-label`}>
          {t(DISPATCH_CARD_KEYS.gating)}
        </span>
        <span className={`${APPROVAL_CARD_CLASS}__field-value`}>
          {card.gating}
        </span>
      </span>
    </div>
  );
}
