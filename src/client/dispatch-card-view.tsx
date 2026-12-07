




















import { Fragment, type JSX } from "react";
import type { TranslateFn } from "./overlay.js";
import { APPROVAL_CARD_CLASS, APPROVAL_CARD_CSS } from "./approval-styles.js";
import type { WorkerDispatchCard } from "./dispatch-card.js";
import { refusalCauseKey, TOOLVIEW_DETAIL_KEYS } from "./toolviews.js";
import { SPAWN_WORKER_TOOL } from "../core/policy/prompts.js";
import { formatTemplate, shortRef } from "./status-format.js";


export const DISPATCH_CARD_KEYS = {
  started: "shell.dispatch.started",
  startedGeneric: "shell.dispatch.started-generic",
  refused: "shell.dispatch.refused",
  refusedGeneric: "shell.dispatch.refused-generic",
  details: "toolview.details",
} as const;







function cardSubject(card: WorkerDispatchCard): string | null {
  if (card.title !== null && card.title.trim().length > 0) {
    return card.title.trim();
  }
  if (card.outcome.kind === "spawned") {
    if (card.outcome.name !== undefined) return card.outcome.name;
    if (card.outcome.workerId !== undefined) {
      return shortRef(card.outcome.workerId, "worker");
    }
  }
  return null;
}


export function DispatchCardView(props: {
  t: TranslateFn;
  card: WorkerDispatchCard;
}): JSX.Element {
  const { t, card } = props;
  const subject = cardSubject(card);
  const titled = subject !== null && subject === card.title?.trim();

  const primary =
    card.outcome.kind === "spawned"
      ? formatTemplate(
          t(
            titled
              ? DISPATCH_CARD_KEYS.started
              : DISPATCH_CARD_KEYS.startedGeneric,
          ),
          titled
            ? { title: subject ?? "" }
            : { subject: subject ?? t("toolview.subject.worker") },
        )
      : formatTemplate(
          t(
            titled
              ? DISPATCH_CARD_KEYS.refused
              : DISPATCH_CARD_KEYS.refusedGeneric,
          ),
          {
            ...(titled ? { title: subject ?? "" } : {}),
            cause: t(
              refusalCauseKey(SPAWN_WORKER_TOOL, card.outcome.reason) ??
                "toolview.cause.failed",
            ),
          },
        );

  const details: Array<readonly [string, string | null]> = [
    [
      TOOLVIEW_DETAIL_KEYS.worker,
      card.outcome.kind === "spawned"
        ? card.outcome.name ?? card.outcome.workerId ?? null
        : null,
    ],
    [TOOLVIEW_DETAIL_KEYS.stream, card.streamKey],
    [TOOLVIEW_DETAIL_KEYS.call, card.toolCallId],
  ];

  return (
    <div
      className={`${APPROVAL_CARD_CLASS}__dispatch`}
      data-card-kind={card.cardKind}
      data-gating={card.gating}
      data-tool-call-id={card.toolCallId}
    >
      <style>{APPROVAL_CARD_CSS}</style>
      <span className={`${APPROVAL_CARD_CLASS}__dispatch-primary`}>
        {primary}
      </span>
      <details className={`${APPROVAL_CARD_CLASS}__dispatch-details`}>
        <summary>{t(DISPATCH_CARD_KEYS.details)}</summary>
        <dl>
          {details.map(([labelKey, value], index) =>
            value === null ? null : (
              <Fragment key={`${labelKey}-${index}`}>
                <dt>{t(labelKey)}</dt>
                <dd>{value}</dd>
              </Fragment>
            ),
          )}
        </dl>
      </details>
    </div>
  );
}
