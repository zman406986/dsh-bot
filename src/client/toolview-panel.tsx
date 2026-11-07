























import { Fragment, type JSX } from "react";
import type { TranslateFn } from "./overlay.js";
import {
  TOOLVIEW_DEGRADED_KEY,
  TOOLVIEW_DETAILS_KEY,
  describeToolview,
  type ToolviewDetail,
  type ToolviewFact,
  type ToolviewStatusRow,
} from "./toolviews.js";
import {
  FACT_SEPARATOR,
  formatCount,
  formatTemplate,
} from "./status-format.js";
import { TOOLVIEW_CLASS as VIEW_CLASS, TOOLVIEW_CSS } from "./toolview-styles.js";


function factText(t: TranslateFn, fact: ToolviewFact): string {
  switch (fact.kind) {
    case "text":
      return fact.text;
    case "copy":
      return formatTemplate(t(fact.key), fact.values);
    case "count":
      return formatCount(t, fact.keyBase, fact.count);
  }
}






function primaryText(
  t: TranslateFn,
  view: Extract<ReturnType<typeof describeToolview>, { kind: "detail" }>,
): string {
  const values: Record<string, string> = { ...view.primaryValues };
  if (view.causeKey !== null) values["cause"] = t(view.causeKey);
  if (view.subject === null && view.subjectKey !== null) {
    values["subject"] = t(view.subjectKey);
  }
  return formatTemplate(t(view.primaryKey), values);
}


function Details(props: {
  t: TranslateFn;
  details: readonly ToolviewDetail[];
}): JSX.Element | null {
  const { t, details } = props;
  if (details.length === 0) return null;
  return (
    <details className={`${VIEW_CLASS}__details`}>
      <summary>{t(TOOLVIEW_DETAILS_KEY)}</summary>
      <dl>
        {details.map((detail, index) => (
          <Fragment key={`${detail.labelKey}-${index}`}>
            <dt>{t(detail.labelKey)}</dt>
            <dd>{detail.value}</dd>
          </Fragment>
        ))}
      </dl>
    </details>
  );
}


function StatusRow(props: {
  t: TranslateFn;
  row: ToolviewStatusRow;
  index: number;
}): JSX.Element {
  const { t, row, index } = props;
  const facts = row.facts.map((fact) => factText(t, fact)).join(FACT_SEPARATOR);
  return (
    <li
      key={`${row.workerId}-${index}`}
      className={`${VIEW_CLASS}__row`}
      data-status={row.statusLabel ?? undefined}
      data-worker-id={row.workerId}
    >
      <span className={`${VIEW_CLASS}__row-title`}>{row.title}</span>
      {row.statusWordKey !== null ? (
        <span className={`${VIEW_CLASS}__row-status`}>
          {t(row.statusWordKey)}
        </span>
      ) : null}
      {facts.length > 0 ? (
        <span className={`${VIEW_CLASS}__row-facts`}>{facts}</span>
      ) : null}
      {row.activity !== null ? (
        <span className={`${VIEW_CLASS}__row-activity`}>{row.activity}</span>
      ) : null}
      {row.title === row.shortRef ? null : (
        <span className={`${VIEW_CLASS}__row-ref`}>{row.shortRef}</span>
      )}
    </li>
  );
}





export function ToolviewBody(props: {
  t: TranslateFn;
  view: ReturnType<typeof describeToolview>;
}): JSX.Element {
  const { t, view } = props;
  if (view.kind === "degraded") {
    return (
      <>
        <style>{TOOLVIEW_CSS}</style>
        <span className={`${VIEW_CLASS}__degraded`}>
          {t(TOOLVIEW_DEGRADED_KEY)}
        </span>
      </>
    );
  }

  const facts = view.facts.map((fact) => factText(t, fact)).join(FACT_SEPARATOR);
  return (
    <div className={`${VIEW_CLASS}__body`} data-status={view.state}>
      <style>{TOOLVIEW_CSS}</style>
      <div className={`${VIEW_CLASS}__primary`}>
        {primaryText(t, view)}
      </div>
      {facts.length > 0 ? (
        <div className={`${VIEW_CLASS}__facts`}>{facts}</div>
      ) : null}
      {view.statusRows.length > 0 ? (
        <ul className={`${VIEW_CLASS}__rows`}>
          {view.statusRows.map((row, index) => (
            <StatusRow key={`${row.workerId}-${index}`} t={t} row={row} index={index} />
          ))}
        </ul>
      ) : null}
      <Details t={t} details={view.details} />
    </div>
  );
}





export function createToolviewComponent(
  toolName: string,
  t: TranslateFn,
): (props: unknown) => JSX.Element {
  return (props: unknown) => {
    const view = describeToolview(toolName, props);
    return (
      <div className={VIEW_CLASS} data-tool={toolName}>
        <ToolviewBody t={t} view={view} />
      </div>
    );
  };
}
