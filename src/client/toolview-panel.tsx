


























import { Fragment, type JSX } from "react";
import type { TranslateFn } from "./overlay.js";
import {
  TOOLVIEW_DEGRADED_KEY,
  describeToolview,
} from "./toolviews.js";
import { TOOLVIEW_CLASS as VIEW_CLASS, TOOLVIEW_CSS } from "./toolview-styles.js";














const FIELD_SPACE = "\u0020";





export function createToolviewComponent(
  toolName: string,
  t: TranslateFn,
): (props: unknown) => JSX.Element {
  return (props: unknown) => {
    const view = describeToolview(toolName, props);

    if (view.kind === "degraded") {
      return (
        <div className={VIEW_CLASS} data-tool={toolName}>
          <style>{TOOLVIEW_CSS}</style>
          <span className={`${VIEW_CLASS}__degraded`}>
            {t(TOOLVIEW_DEGRADED_KEY)}
          </span>
        </div>
      );
    }

    return (
      <div className={VIEW_CLASS} data-tool={toolName}>
        <style>{TOOLVIEW_CSS}</style>
        {view.fields.map((field, index) => (
          <Fragment key={field.labelKey}>
            {index > 0 ? (
              <>
                {



}
                {FIELD_SPACE}
                <span
                  className={`${VIEW_CLASS}__sep`}
                  aria-hidden="true"
                  data-separator=""
                />
                {FIELD_SPACE}
              </>
            ) : null}
            <span
              className={`${VIEW_CLASS}__field`}
              data-field={field.labelKey}
            >
              <span
                className={`${VIEW_CLASS}__field-label`}
                data-field-label={field.labelKey}
              >
                {t(field.labelKey)}
              </span>
              {FIELD_SPACE}
              <span
                className={`${VIEW_CLASS}__field-value`}
                data-field-value={field.labelKey}
              >
                {field.value}
              </span>
            </span>
          </Fragment>
        ))}
        {view.statusRows.length > 0 ? (
          <ul className={`${VIEW_CLASS}__rows`}>
            {view.statusRows.map((row, index) => (
              <li
                key={`${row.workerId}-${index}`}
                className={`${VIEW_CLASS}__row`}
                data-status={row.statusLabel ?? undefined}
              >
                <span className={`${VIEW_CLASS}__row-id`}>
                  {row.workerId}
                </span>
                {FIELD_SPACE}
                <span className={`${VIEW_CLASS}__row-title`}>
                  {row.title}
                </span>
                {row.statusLabel !== null ? (
                  <>
                    {FIELD_SPACE}
                    <span className={`${VIEW_CLASS}__row-status`}>
                      {row.statusLabel}
                    </span>
                  </>
                ) : null}
                {row.activity !== null ? (
                  <>
                    {FIELD_SPACE}
                    <span className={`${VIEW_CLASS}__row-activity`}>
                      {row.activity}
                    </span>
                  </>
                ) : null}
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    );
  };
}
