













import type { JSX } from "react";
import type { TranslateFn } from "./overlay.js";
import {
  TOOLVIEW_DEGRADED_KEY,
  describeToolview,
} from "./toolviews.js";


const VIEW_CLASS = "multitask-dispatcher-toolview";





export function createToolviewComponent(
  toolName: string,
  t: TranslateFn,
): (props: unknown) => JSX.Element {
  return (props: unknown) => {
    const view = describeToolview(toolName, props);

    return (
      <div className={VIEW_CLASS} data-tool={toolName}>
        {view.kind === "degraded" ? (
          <span className={`${VIEW_CLASS}__degraded`}>
            {t(TOOLVIEW_DEGRADED_KEY)}
          </span>
        ) : (
          <>
            {view.fields.map((field) => (
              <span
                key={field.labelKey}
                className={`${VIEW_CLASS}__field`}
                data-field={field.labelKey}
              >
                <span className={`${VIEW_CLASS}__field-label`}>
                  {t(field.labelKey)}
                </span>
                <span className={`${VIEW_CLASS}__field-value`}>
                  {field.value}
                </span>
              </span>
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
                    <span className={`${VIEW_CLASS}__row-title`}>
                      {row.title}
                    </span>
                    {row.statusLabel !== null ? (
                      <span className={`${VIEW_CLASS}__row-status`}>
                        {row.statusLabel}
                      </span>
                    ) : null}
                    {row.activity !== null ? (
                      <span className={`${VIEW_CLASS}__row-activity`}>
                        {row.activity}
                      </span>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : null}
          </>
        )}
      </div>
    );
  };
}
