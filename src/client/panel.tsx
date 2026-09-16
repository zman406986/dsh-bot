











import type { JSX } from "react";


export type TranslateFn = (key: string) => string;


const PANEL_CLASS = "multitask-dispatcher-hello-panel";


export function createHelloPanel(t: TranslateFn): () => JSX.Element {
  return () => (
    <div className={PANEL_CLASS}>
      <div className={`${PANEL_CLASS}__title`}>{t("panel.title")}</div>
      <div className={`${PANEL_CLASS}__placeholder`}>
        {t("panel.placeholder")}
      </div>
    </div>
  );
}
