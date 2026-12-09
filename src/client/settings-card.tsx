



































import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { JSX } from "react";
import {
  SETTINGS_CARD_COLLAPSE_KEY,
  SETTINGS_CARD_DESCRIPTION_KEY,
  SETTINGS_CARD_DISCARD_KEY,
  SETTINGS_CARD_EXPAND_KEY,
  SETTINGS_CARD_FAILED_KEY,
  SETTINGS_CARD_INVALID_KEY,
  SETTINGS_CARD_OVERRIDDEN_KEY,
  SETTINGS_CARD_READONLY_KEY,
  SETTINGS_CARD_RESET_KEY,
  SETTINGS_CARD_ROUTE_ADD_KEY,
  SETTINGS_CARD_ROUTE_EMPTY_KEY,
  SETTINGS_CARD_ROUTE_MODEL_KEY,
  SETTINGS_CARD_ROUTE_NONE_KEY,
  SETTINGS_CARD_ROUTE_PROVIDER_KEY,
  SETTINGS_CARD_ROUTE_REMOVE_KEY,
  SETTINGS_CARD_SAVE_KEY,
  SETTINGS_CARD_TITLE_KEY,
  SETTINGS_CARD_UNSAVED_KEY,
  draftRouteValues,
  formatRouteDraftList,
  setRouteReasoningDraft,
  type SettingsCardFieldBox,
  type SettingsCardReasoningLevel,
  type SettingsCardStore,
} from "./settings-card-store.js";
import {
  MODEL_CATALOG_PENDING,
  type ModelCatalogFeed,
  type ModelCatalogSnapshot,
} from "./model-catalog-feed.js";
import type { PluginConfigViewPropsLike } from "./context.js";
import type { TranslateFn } from "./overlay.js";


const CARD_CLASS = "multitask-dispatcher-settings-card";







export const SETTINGS_CARD_CSS = `
.${CARD_CLASS}{border:.5px solid var(--dsw-alias-border-l4);background:var(--dsw-alias-bg-layer-3);border-radius:16px;list-style:none;color:var(--dsw-alias-label-primary);font-size:13px;transition:border-color .16s,background .16s}
.${CARD_CLASS}:hover{border-color:var(--dsw-alias-label-dimmed)}
.${CARD_CLASS}[data-open="true"]{background:var(--dsw-alias-bg-layer-2);border-color:var(--dsw-alias-label-dimmed)}
.${CARD_CLASS}__header{appearance:none;width:100%;font:inherit;color:inherit;text-align:left;cursor:pointer;background:none;border:0;border-radius:12px;display:flex;align-items:center;gap:12px;padding:14px 16px}
.${CARD_CLASS}__header:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:-2px}
.${CARD_CLASS}__head-text{flex:1;min-width:0;display:flex;flex-direction:column;gap:4px}
.${CARD_CLASS}__name{color:var(--dsw-alias-label-primary);font-size:15px;font-weight:600;line-height:1.4}
.${CARD_CLASS}__description{color:var(--dsw-alias-label-tertiary);font-size:13px;line-height:1.5}
.${CARD_CLASS}__unsaved{flex:none;font-size:11px;padding:1px 7px;border-radius:8px;border:1px solid var(--dsw-alias-border-l2);color:var(--dsw-alias-label-secondary)}
.${CARD_CLASS}__chevron{flex:none;color:var(--dsw-alias-label-tertiary);transition:transform .16s}
.${CARD_CLASS}[data-open="true"] .${CARD_CLASS}__chevron{transform:rotate(180deg)}
.${CARD_CLASS}__body{border-top:.5px solid var(--dsw-alias-border-l2);margin:0 16px;padding-bottom:8px}
.${CARD_CLASS}__read-only{color:var(--dsw-alias-label-tertiary);margin:12px 0 0;font-size:12px;line-height:1.5}
.${CARD_CLASS}__field{margin-top:14px}
.${CARD_CLASS}__field-head{display:flex;align-items:center;gap:8px}
.${CARD_CLASS}__label{color:var(--dsw-alias-label-primary);font-size:13px;font-weight:600}
.${CARD_CLASS}__overridden{font-size:11px;padding:1px 7px;border-radius:8px;background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-secondary)}
.${CARD_CLASS}__reset{margin-left:auto;appearance:none;border:1px solid transparent;background:none;color:var(--dsw-alias-label-tertiary);font:inherit;font-size:11px;padding:1px 6px;border-radius:6px;cursor:pointer}
.${CARD_CLASS}__reset:hover:not(:disabled){color:var(--dsw-alias-label-primary);border-color:var(--dsw-alias-border-l2)}
.${CARD_CLASS}__control{display:flex;align-items:center;gap:8px;margin-top:6px}
.${CARD_CLASS}__checkbox{flex:none;width:14px;height:14px;accent-color:var(--dsw-alias-state-business-primary)}
.${CARD_CLASS}__input{width:100%;box-sizing:border-box;font:inherit;font-size:13px;padding:5px 8px;border-radius:8px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-3);color:var(--dsw-alias-label-primary)}
.${CARD_CLASS}__input:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:1px}
.${CARD_CLASS}__hint{margin:5px 0 0;font-size:12px;line-height:1.5;color:var(--dsw-alias-label-tertiary)}
.${CARD_CLASS}__hint[data-invalid="true"]{color:var(--dsw-alias-state-error-primary)}
.${CARD_CLASS}__footer{border-top:.5px solid var(--dsw-alias-border-l2);display:flex;align-items:center;justify-content:flex-end;gap:8px;padding:12px 0 4px}
.${CARD_CLASS}__failed{flex:1;min-width:0;margin:0;font-size:12px;line-height:1.5;color:var(--dsw-alias-state-error-primary)}
.${CARD_CLASS}__discard,.${CARD_CLASS}__save{appearance:none;font:inherit;font-size:13px;line-height:1.5;padding:5px 14px;border-radius:8px;border:1px solid transparent;cursor:pointer}
.${CARD_CLASS}__discard{border-color:var(--dsw-alias-border-l2);background:none;color:var(--dsw-alias-label-secondary)}
.${CARD_CLASS}__discard:hover:not(:disabled){color:var(--dsw-alias-label-primary);border-color:var(--dsw-alias-label-dimmed)}
.${CARD_CLASS}__save{background:var(--dsw-alias-label-primary);color:var(--dsw-alias-bg-layer-3)}
.${CARD_CLASS}__discard:focus-visible,.${CARD_CLASS}__save:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:1px}
.${CARD_CLASS}__discard:disabled,.${CARD_CLASS}__save:disabled,.${CARD_CLASS}__reset:disabled,.${CARD_CLASS}__input:disabled,.${CARD_CLASS}__checkbox:disabled{opacity:.4;cursor:default}



select.${CARD_CLASS}__input{appearance:auto;min-width:0;flex:1}
.${CARD_CLASS}__route-rows{list-style:none;margin:6px 0 0;padding:0;display:flex;flex-direction:column;gap:4px}
.${CARD_CLASS}__route-row{display:flex;align-items:center;gap:8px;min-width:0}
.${CARD_CLASS}__route-token{flex:1;min-width:0;overflow-wrap:anywhere;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12px;color:var(--dsw-alias-label-primary)}
.${CARD_CLASS}__route-add{display:flex;align-items:center;gap:8px;margin-top:8px}
select.${CARD_CLASS}__route-level{flex:none;width:auto;min-width:78px;max-width:128px;padding:2px 4px;font-size:11px}
`;







function Chevron(): JSX.Element {
  return (
    <svg
      className={`${CARD_CLASS}__chevron`}
      width="12"
      height="12"
      viewBox="0,0,12,12"
      aria-hidden="true"
      focusable="false"
    >
      <path
        d="M2.5,4.5L6,8L9.5,4.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}


const KNOWN_REASONING_LEVELS = new Set([
  "off",
  "low",
  "medium",
  "high",
  "max",
  "xhigh",
]);

function reasoningLevelLabel(
  level: { id: string; name?: string },
  t: TranslateFn,
): string {
  return KNOWN_REASONING_LEVELS.has(level.id)
    ? t("model.menu.reasoning." + level.id)
    : (level.name ?? level.id);
}

function reasoningLevelsFor(
  catalog: ModelCatalogSnapshot,
  provider: string,
  model: string,
): readonly SettingsCardReasoningLevel[] {
  const group = catalog.groups.find((entry) => entry.id === provider);
  const entry = group?.models.find((candidate) => candidate.id === model);
  return entry?.reasoningEfforts ?? [];
}

function reasoningDefaultFor(
  catalog: ModelCatalogSnapshot,
  provider: string,
  model: string,
): string | undefined {
  const group = catalog.groups.find((entry) => entry.id === provider);
  return group?.models.find((candidate) => candidate.id === model)
    ?.defaultReasoningEffort;
}

function routeKeyOf(route: { provider: string; model: string }): string {
  return route.provider + "\u0000" + route.model;
}

function ReasoningSelect(props: {
  t: TranslateFn;
  id: string;
  value: string;
  disabled: boolean;
  hintId: string;
  invalid: boolean;
  levels: readonly SettingsCardReasoningLevel[];
  defaultLevel: string | undefined;
  ariaLabel?: string;
  onEdit: (text: string) => void;
}): JSX.Element {
  const { t, id, value, disabled, hintId, invalid, levels, defaultLevel, ariaLabel, onEdit } = props;
  const listed = levels.some((level) => level.id === value);
  const defaultEntry = levels.find((level) => level.id === defaultLevel);
  const defaultLabel =
    defaultEntry === undefined
      ? t("model.menu.reasoning.default")
      : t("model.menu.reasoning.defaultNamed").replace(
          "{level}",
          reasoningLevelLabel(defaultEntry, t),
        );
  return (
    <select
      id={id}
      className={`${CARD_CLASS}__input ${CARD_CLASS}__route-level`}
      value={value}
      disabled={disabled}
      aria-label={ariaLabel}
      aria-describedby={hintId}
      aria-invalid={invalid ? "true" : undefined}
      onChange={(event) => onEdit(event.target.value)}
    >
      <option value="">{defaultLabel}</option>
      {value !== "" && !listed ? <option value={value}>{value}</option> : null}
      {levels.map((level) => (
        <option key={level.id} value={level.id}>
          {reasoningLevelLabel(level, t)}
        </option>
      ))}
    </select>
  );
}







function RouteSelect(props: {
  t: TranslateFn;
  id: string;
  value: string;
  disabled: boolean;
  hintId: string;
  invalid: boolean;
  entries: readonly { readonly id: string; readonly name: string }[];
  onEdit: (text: string) => void;
}): JSX.Element {
  const { t, id, value, disabled, hintId, invalid, entries, onEdit } = props;
  const listed = entries.some((entry) => entry.id === value);
  return (
    <select
      id={id}
      className={`${CARD_CLASS}__input`}
      value={value}
      disabled={disabled}
      aria-describedby={hintId}
      aria-invalid={invalid ? "true" : undefined}
      onChange={(event) => onEdit(event.target.value)}
    >
      <option value="">{t(SETTINGS_CARD_ROUTE_NONE_KEY)}</option>
      {value !== "" && !listed ? <option value={value}>{value}</option> : null}
      {entries.map((entry) => (
        <option key={entry.id} value={entry.id}>
          {entry.name}
        </option>
      ))}
    </select>
  );
}







function RouteListControl(props: {
  t: TranslateFn;
  id: string;
  box: SettingsCardFieldBox;
  disabled: boolean;
  hintId: string;
  catalog: ModelCatalogSnapshot;
  onEdit: (text: string) => void;
}): JSX.Element {
  const { t, id, box, disabled, hintId, catalog, onEdit } = props;
  const routes = draftRouteValues(box.text);
  const [pickProvider, setPickProvider] = useState("");
  const [pickModel, setPickModel] = useState("");
  const models = catalog.groups.find((group) => group.id === pickProvider)?.models ?? [];
  const canAdd = pickProvider !== "" && pickModel !== "";
  const add = (): void => {
    if (!canAdd) return;
    onEdit(formatRouteDraftList([...routes, { provider: pickProvider, model: pickModel }]));
    setPickModel("");
  };
  const remove = (key: string): void => {
    onEdit(formatRouteDraftList(routes.filter((route) => routeKeyOf(route) !== key)));
  };
  return (
    <div id={id} className={`${CARD_CLASS}__route-list`} aria-describedby={hintId}>
      {routes.length === 0 ? (
        <p className={`${CARD_CLASS}__hint`}>{t(SETTINGS_CARD_ROUTE_EMPTY_KEY)}</p>
      ) : (
        <ul className={`${CARD_CLASS}__route-rows`}>
          {routes.map((route, index) => {
            const key = routeKeyOf(route);
            const label = `${route.provider}/${route.model}`;
            return (
              <li key={key} className={`${CARD_CLASS}__route-row`}>
                <code className={`${CARD_CLASS}__route-token`}>{label}</code>
                <ReasoningSelect
                  t={t}
                  id={`${id}-level-${index}`}
                  value={route.reasoningEffort ?? ""}
                  disabled={disabled}
                  hintId={hintId}
                  invalid={false}
                  levels={reasoningLevelsFor(
                    catalog,
                    route.provider,
                    route.model,
                  )}
                  defaultLevel={reasoningDefaultFor(
                    catalog,
                    route.provider,
                    route.model,
                  )}
                  ariaLabel={t("model.menu.reasoning.ariaLabel").replace(
                    "{model}",
                    label,
                  )}
                  onEdit={(level) =>
                    onEdit(setRouteReasoningDraft(box.text, key, level))
                  }
                />
                <button
                  type="button"
                  className={`${CARD_CLASS}__reset`}
                  aria-label={`${t(SETTINGS_CARD_ROUTE_REMOVE_KEY)} ${label}`}
                  disabled={disabled}
                  onClick={() => remove(key)}
                >
                  {t(SETTINGS_CARD_ROUTE_REMOVE_KEY)}
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <div className={`${CARD_CLASS}__route-add`}>
        <select
          className={`${CARD_CLASS}__input`}
          aria-label={t(SETTINGS_CARD_ROUTE_PROVIDER_KEY)}
          value={pickProvider}
          disabled={disabled}
          onChange={(event) => {
            setPickProvider(event.target.value);
            setPickModel("");
          }}
        >
          <option value="">{t(SETTINGS_CARD_ROUTE_PROVIDER_KEY)}</option>
          {catalog.groups.map((group) => (
            <option key={group.id} value={group.id}>
              {group.name}
            </option>
          ))}
        </select>
        <select
          className={`${CARD_CLASS}__input`}
          aria-label={t(SETTINGS_CARD_ROUTE_MODEL_KEY)}
          value={pickModel}
          disabled={disabled || pickProvider === ""}
          onChange={(event) => setPickModel(event.target.value)}
        >
          <option value="">{t(SETTINGS_CARD_ROUTE_MODEL_KEY)}</option>
          {models.map((model) => (
            <option key={model.id} value={model.id}>
              {model.name}
            </option>
          ))}
        </select>
        <button
          type="button"
          className={`${CARD_CLASS}__discard`}
          disabled={disabled || !canAdd}
          onClick={add}
        >
          {t(SETTINGS_CARD_ROUTE_ADD_KEY)}
        </button>
      </div>
    </div>
  );
}














function FieldControl(props: {
  t: TranslateFn;
  box: SettingsCardFieldBox;
  disabled: boolean;
  catalog: ModelCatalogSnapshot;
  
  providerDraft: string;
  routeProviderDraft: string;
  routeModelDraft: string;
  onEdit: (text: string) => void;
  onReset: () => void;
}): JSX.Element {
  const {
    t,
    box,
    disabled,
    catalog,
    providerDraft,
    routeProviderDraft,
    routeModelDraft,
    onEdit,
    onReset,
  } = props;
  const id = `${CARD_CLASS}-field-${box.field}`;
  






  const hintId = `${id}-hint`;
  const inputRef = useRef<HTMLInputElement>(null);

  
  
  useEffect(() => {
    if (inputRef.current !== null) {
      inputRef.current.indeterminate = box.checked === null;
    }
  }, [box.checked]);

  return (
    <div className={`${CARD_CLASS}__field`}>
      <div className={`${CARD_CLASS}__field-head`}>
        <label className={`${CARD_CLASS}__label`} htmlFor={id}>
          {t(box.labelKey)}
        </label>
        {box.overridden ? (
          <span className={`${CARD_CLASS}__overridden`}>
            {t(SETTINGS_CARD_OVERRIDDEN_KEY)}
          </span>
        ) : null}
        {box.overridden ? (
          <button
            type="button"
            className={`${CARD_CLASS}__reset`}
            disabled={disabled}
            onClick={onReset}
          >
            {t(SETTINGS_CARD_RESET_KEY)}
          </button>
        ) : null}
      </div>
      <div className={`${CARD_CLASS}__control`}>
        {box.kind === "boolean" ? (
          <input
            id={id}
            ref={inputRef}
            type="checkbox"
            className={`${CARD_CLASS}__checkbox`}
            checked={box.checked === true}
            disabled={disabled}
            aria-describedby={hintId}
            aria-invalid={box.invalid ? "true" : undefined}
            onChange={(event) => onEdit(event.target.checked ? "true" : "false")}
          />
        ) : box.kind === "string" ? (
          <input
            id={id}
            type="text"
            className={`${CARD_CLASS}__input`}
            value={box.text}
            disabled={disabled}
            aria-describedby={hintId}
            aria-invalid={box.invalid ? "true" : undefined}
            onChange={(event) => onEdit(event.target.value)}
          />
        ) : box.kind === "route-provider" && catalog.status === "ready" ? (
          <RouteSelect
            t={t}
            id={id}
            value={box.text}
            disabled={disabled}
            hintId={hintId}
            invalid={box.invalid}
            entries={catalog.groups}
            onEdit={onEdit}
          />
        ) : box.kind === "route-model" && catalog.status === "ready" ? (
          <RouteSelect
            t={t}
            id={id}
            value={box.text}
            disabled={disabled}
            hintId={hintId}
            invalid={box.invalid}
            entries={catalog.groups.find((group) => group.id === providerDraft)?.models ?? []}
            onEdit={onEdit}
          />
        ) : box.kind === "routes-level" && catalog.status === "ready" ? (
          <ReasoningSelect
            t={t}
            id={id}
            value={box.text}
            disabled={disabled}
            hintId={hintId}
            invalid={box.invalid}
            levels={reasoningLevelsFor(catalog, routeProviderDraft, routeModelDraft)}
            defaultLevel={reasoningDefaultFor(
              catalog,
              routeProviderDraft,
              routeModelDraft,
            )}
            onEdit={onEdit}
          />
        ) : box.kind === "route-list" && catalog.status === "ready" ? (
          <RouteListControl
            t={t}
            id={id}
            box={box}
            disabled={disabled}
            hintId={hintId}
            catalog={catalog}
            onEdit={onEdit}
          />
        ) : box.kind === "route-list" ? (
          <input
            id={id}
            type="text"
            className={`${CARD_CLASS}__input`}
            value={box.text}
            disabled={disabled}
            aria-describedby={hintId}
            aria-invalid={box.invalid ? "true" : undefined}
            onChange={(event) => onEdit(event.target.value)}
            placeholder="provider/model, provider/model@high"
          />
        ) : box.kind === "route-provider" ||
          box.kind === "route-model" ||
          box.kind === "routes-level" ? (
          <input
            id={id}
            type="text"
            className={`${CARD_CLASS}__input`}
            value={box.text}
            disabled={disabled}
            aria-describedby={hintId}
            aria-invalid={box.invalid ? "true" : undefined}
            onChange={(event) => onEdit(event.target.value)}
          />
        ) : (
          <input
            id={id}
            type="number"
            inputMode="numeric"
            className={`${CARD_CLASS}__input`}
            value={box.text}
            disabled={disabled}
            aria-describedby={hintId}
            aria-invalid={box.invalid ? "true" : undefined}
            onChange={(event) => onEdit(event.target.value)}
          />
        )}
      </div>
      {


}
      <p
        id={hintId}
        className={`${CARD_CLASS}__hint`}
        data-invalid={box.invalid ? "true" : "false"}
      >
        {box.invalid ? t(SETTINGS_CARD_INVALID_KEY) : t(box.hintKey)}
      </p>
    </div>
  );
}





















const neverSubscribe = (): (() => void) => () => undefined;
const pendingCatalog = (): ModelCatalogSnapshot => MODEL_CATALOG_PENDING;

export function createPluginSettingsCard(
  t: TranslateFn,
  store: SettingsCardStore,
  catalog?: ModelCatalogFeed,
): (props: PluginConfigViewPropsLike) => JSX.Element | null {
  const subscribeCatalog = catalog?.subscribe ?? neverSubscribe;
  const readCatalog = catalog?.getSnapshot ?? pendingCatalog;
  return (props) => {
    const box = useSyncExternalStore(store.subscribe, store.getBox);
    const catalogSnapshot = useSyncExternalStore(subscribeCatalog, readCatalog);
    const [open, setOpen] = useState(false);
    const { view } = box;
    const form = props.form;
    const isPage = props.view === "page";

    
    
    useEffect(() => {
      if (!isPage) return;
      store.attach(form);
    }, [store, isPage, form?.state]);

    
    
    
    useEffect(() => {
      if (!isPage) return;
      return () => store.detach();
    }, [store, isPage]);

    if (props.view === "summary") {
      return <>{t(SETTINGS_CARD_DESCRIPTION_KEY)}</>;
    }
    if (!view.available) return null;

    const disabled = !view.writable || box.saving;
    return (
      <section className={CARD_CLASS} data-open={open ? "true" : "false"}>
        <style>{SETTINGS_CARD_CSS}</style>
        <button
          type="button"
          className={`${CARD_CLASS}__header`}
          aria-expanded={open}
          aria-label={`${t(open ? SETTINGS_CARD_COLLAPSE_KEY : SETTINGS_CARD_EXPAND_KEY)}: ${t(SETTINGS_CARD_TITLE_KEY)}${box.dirty ? ` — ${t(SETTINGS_CARD_UNSAVED_KEY)}` : ""}`}
          onClick={() => setOpen(!open)}
        >
          <span className={`${CARD_CLASS}__head-text`}>
            <span className={`${CARD_CLASS}__name`}>
              {t(SETTINGS_CARD_TITLE_KEY)}
            </span>
            <span className={`${CARD_CLASS}__description`}>
              {t(SETTINGS_CARD_DESCRIPTION_KEY)}
            </span>
          </span>
          {box.dirty ? (
            <span className={`${CARD_CLASS}__unsaved`}>
              {t(SETTINGS_CARD_UNSAVED_KEY)}
            </span>
          ) : null}
          <Chevron />
        </button>
        {open ? (
          <div className={`${CARD_CLASS}__body`}>
            {!view.writable ? (
              <p className={`${CARD_CLASS}__read-only`} role="status">
                {t(SETTINGS_CARD_READONLY_KEY)}
              </p>
            ) : null}
            {view.fields.map((field) => (
              <FieldControl
                key={field.field}
                t={t}
                box={field}
                disabled={disabled}
                catalog={catalogSnapshot}
                providerDraft={
                  field.pairField === undefined
                    ? ""
                    : (view.fields.find((sibling) => sibling.field === field.pairField)?.text ?? "")
                }
                routeProviderDraft={
                  field.providerField === undefined
                    ? ""
                    : (view.fields.find((sibling) => sibling.field === field.providerField)?.text ?? "")
                }
                routeModelDraft={
                  field.kind === "routes-level" && field.pairField !== undefined
                    ? (view.fields.find((sibling) => sibling.field === field.pairField)?.text ?? "")
                    : ""
                }
                onEdit={(text) => store.edit(field.field, text)}
                onReset={() => store.reset(field.field)}
              />
            ))}
            <div className={`${CARD_CLASS}__footer`}>
              {box.failed ? (
                <p className={`${CARD_CLASS}__failed`} role="status">
                  {t(SETTINGS_CARD_FAILED_KEY)}
                </p>
              ) : null}
              <button
                type="button"
                className={`${CARD_CLASS}__discard`}
                disabled={!box.dirty || box.saving}
                onClick={store.discard}
              >
                {t(SETTINGS_CARD_DISCARD_KEY)}
              </button>
              <button
                type="button"
                className={`${CARD_CLASS}__save`}
                disabled={!box.dirty || !view.valid || disabled}
                onClick={() => void store.save()}
              >
                {t(SETTINGS_CARD_SAVE_KEY)}
              </button>
            </div>
          </div>
        ) : null}
      </section>
    );
  };
}
