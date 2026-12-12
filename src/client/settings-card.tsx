/**
 * The dispatcher's configuration page (ticket 47; 0.2.1 row slot).
 *
 * One plugin row's configuration in the Plugins page: the row keyed
 * `<package name>#<row id>` gains a configure control that opens this page,
 * and the page hands the entry the Host-owned snapshot and its atomic write
 * verb as owner props (`PluginConfigViewProps`, `slot-contract.d.ts:165-169`).
 *
 * Presentation + staging only: nothing here writes as a control settles. A
 * control reports what the user typed to the store; the card's Save is the one
 * point where a draft becomes a document mutation (the shipped form contract).
 * The component owns exactly one local state — whether the card is open —
 * because which card a user has open is a reading gesture.
 *
 * Availability is the store's verdict, not this component's: while no form is
 * handed in the card renders NOTHING, so a deployment that does not serve the
 * entry leaves no trace.
 *
 * Theming (ticket 49's contract): every colour is a host design token
 * (`--dsw-alias-*`, ordinary custom properties on `body`),
 * and the control vocabulary deliberately matches the shipped card CSS: the
 * card is `bg-layer-3` with a `border-l4` hairline, an open card drops to
 * `bg-layer-2`, text walks label-primary → secondary → tertiary, and the save
 * button is the inverted `label-primary` fill. The focus ring is
 * `state-business-primary` (the shipped tab's own choice), NOT `brand-primary`.
 *
 * One shipped trap deliberately NOT copied: that package's failure line paints
 * `var(--dsw-alias-label-error)`, a token **defined nowhere** in
 * `dsh-client-ui-theme` — the reference is dead and the text inherits. We use
 * the defined `--dsw-alias-state-error-primary`.
 *
 * Rendering is covered by build + typecheck only (S8: no DOM harness); the
 * registration, the form model, and this stylesheet's token contract are
 * asserted offline in `test/client-settings-card.test.ts` and
 * `test/client-theme-tokens.test.ts`.
 */
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { JSX } from "react";
import {
  SETTINGS_CARD_COLLAPSE_KEY,
  SETTINGS_CARD_DESCRIPTION_KEY,
  SETTINGS_CARD_DISCARD_KEY,
  SETTINGS_CARD_EXPAND_KEY,
  SETTINGS_CARD_FAILED_KEY,
  SETTINGS_CARD_INHERITED_KEY,
  SETTINGS_CARD_OVERRIDDEN_KEY,
  SETTINGS_CARD_ROUTES_EMPTY_KEY,
  SETTINGS_CARD_ROUTE_UNAVAILABLE_KEY,
  SETTINGS_CARD_READONLY_KEY,
  SETTINGS_CARD_RESET_KEY,
  SETTINGS_CARD_SAVE_KEY,
  SETTINGS_CARD_TITLE_KEY,
  SETTINGS_CARD_UNSAVED_KEY,
  routeOptionKey,
  setRouteReasoningDraft,
  toggleRouteDraft,
  type SettingsCardFieldBox,
  type SettingsCardStore,
} from "./settings-card-store.js";
import { fetchRouteCatalog } from "./model-route-catalog.js";
import type { PluginConfigViewPropsLike } from "./context.js";
import type { TranslateFn } from "./overlay.js";

/** Class prefix — ours, namespaced, no shipped kit classes. */
const CARD_CLASS = "multitask-dispatcher-settings-card";

const SETTINGS_REASONING_LEVEL_IDS = new Set([
  "off",
  "low",
  "medium",
  "high",
  "max",
  "xhigh",
]);

/** i18n for the known level ids; the model's own name/id otherwise. */
function settingsReasoningLabel(
  level: { id: string; name?: string },
  t: TranslateFn,
): string {
  return SETTINGS_REASONING_LEVEL_IDS.has(level.id)
    ? t("model.menu.reasoning." + level.id)
    : level.name ?? level.id;
}

/**
 * Card styles. Roles are the shipped card's, expressed in the shared token
 * layer: `bg-layer-3` for the resting card, `bg-layer-2` once open, a
 * `border-l4` hairline that lifts to `label-dimmed` on hover, dividers on
 * `border-l2`, and the save button as the inverted `label-primary` fill.
 */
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
.${CARD_CLASS}__routes{border:1px solid var(--dsw-alias-border-l2);border-radius:8px;padding:8px 10px;background:var(--dsw-alias-bg-layer-3);max-height:180px;overflow:auto}
.${CARD_CLASS}__routes-inherited{margin:0 0 6px;font-size:12px;font-weight:600;line-height:1.5;color:var(--dsw-alias-label-secondary)}
.${CARD_CLASS}__routes-inherited[data-inherited="true"]{color:var(--dsw-alias-label-tertiary);font-weight:400}
.${CARD_CLASS}__routes-empty{margin:0;font-size:12px;line-height:1.5;color:var(--dsw-alias-label-tertiary)}
.${CARD_CLASS}__routes-list{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:4px}
.${CARD_CLASS}__routes-item{display:flex;align-items:center;gap:8px;min-width:0}
.${CARD_CLASS}__routes-label{display:flex;align-items:center;gap:8px;flex:1 1 auto;min-width:0;cursor:pointer;font-size:12px;line-height:1.5;color:var(--dsw-alias-label-primary)}
.${CARD_CLASS}__routes-name{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.${CARD_CLASS}__routes-name[data-offered="false"]{color:var(--dsw-alias-label-tertiary)}
.${CARD_CLASS}__routes-level{flex:none;min-width:76px;max-width:120px;padding:1px 3px;border:1px solid var(--dsw-alias-border-l2);border-radius:6px;background:var(--dsw-alias-bg-layer-3);color:var(--dsw-alias-label-primary);font:inherit;font-size:11px;cursor:pointer}
.${CARD_CLASS}__routes-level:hover:enabled{border-color:var(--dsw-alias-state-business-primary)}
.${CARD_CLASS}__routes-level:disabled{cursor:default;opacity:.55}
.${CARD_CLASS}__routes-level:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:1px}
.${CARD_CLASS}__routes-unavailable{margin-left:6px;color:var(--dsw-alias-state-error-primary)}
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
`;

/**
 * One disclosure chevron. Inline SVG rather than a shipped icon: the icon
 * primitives are not a cordis service and not a dependency we declare, and a
 * glyph is the smaller, cleaner step. `currentColor` keeps it on the label
 * token through the CSS above.
 */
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

/**
 * One field control. A `boolean` field is a checkbox (its staged drafts are
 * only ever "true"/"false"; a clear is staged by the reset control, and an
 * unreadable value renders indeterminate rather than asserting `false`). A
 * `number` field is a numeric input with the draft as its value. A `string`
 * field (ticket 113 `inboxDir`) is a plain text input — the draft is the
 * value, and only emptiness (a staged clear) is special. All are disabled
 * while the document is read-only or a save is in flight.
 */
function FieldControl(props: {
  t: TranslateFn;
  box: SettingsCardFieldBox;
  disabled: boolean;
  onEdit: (text: string) => void;
  onReset: () => void;
}): JSX.Element {
  const { t, box, disabled, onEdit, onReset } = props;
  const id = `${CARD_CLASS}-field-${box.field}`;
  /**
   * The one explanation line under the control. The invalid copy REPLACES the
   * hint rather than sitting beside it (one line explains the control, and a
   * rejected draft is the more urgent thing to say about it), so the control
   * points at this id either way: a screen reader hears the current reason,
   * never an unassociated paragraph.
   */
  const hintId = `${id}-hint`;
  const inputRef = useRef<HTMLInputElement>(null);

  // `checked` null means nothing readable backs the box: an indeterminate
  // checkbox states exactly that, where `false` would be a fabricated value.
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
        ) : box.kind === "routes" ? (
          <div
            className={`${CARD_CLASS}__routes`}
            role="group"
            aria-label={t(box.labelKey)}
            aria-describedby={hintId}
          >
            {box.selectedKeys.length === 0 ? (
              <p
                id={id}
                className={`${CARD_CLASS}__routes-inherited`}
                data-inherited="true"
              >
                {t(SETTINGS_CARD_INHERITED_KEY)}
              </p>
            ) : (
              <span id={id} className={`${CARD_CLASS}__routes-inherited`} />
            )}
            {box.routeOptions.length === 0 ? (
              <p className={`${CARD_CLASS}__routes-empty`}>
                {t(SETTINGS_CARD_ROUTES_EMPTY_KEY)}
              </p>
            ) : (
              <ul className={`${CARD_CLASS}__routes-list`}>
                {box.routeOptions.map((option) => {
                  const key = routeOptionKey(option);
                  const checked = box.selectedKeys.includes(key);
                  const label =
                    option.label ?? `${option.provider}/${option.model}`;
                  const stored = box.selectedRoutes.find(
                    (route) => routeOptionKey(route) === key,
                  );
                  const storedLevel = stored?.reasoningEffort;
                  const levelValue =
                    storedLevel !== undefined &&
                    option.reasoningEfforts?.some(
                      (level) => level.id === storedLevel,
                    )
                      ? storedLevel
                      : "";
                  const defaultLevel =
                    option.defaultReasoningEffort === undefined
                      ? undefined
                      : option.reasoningEfforts?.find(
                          (level) => level.id === option.defaultReasoningEffort,
                        );
                  const defaultLabel =
                    defaultLevel === undefined
                      ? t("model.menu.reasoning.default")
                      : t("model.menu.reasoning.defaultNamed", {
                          level: settingsReasoningLabel(defaultLevel, t),
                        });
                  return (
                    <li key={key} className={`${CARD_CLASS}__routes-item`}>
                      <label className={`${CARD_CLASS}__routes-label`}>
                        <input
                          type="checkbox"
                          className={`${CARD_CLASS}__checkbox`}
                          checked={checked}
                          disabled={disabled}
                          onChange={() =>
                            onEdit(toggleRouteDraft(box.text, key, !checked))
                          }
                        />
                        <span
                          className={`${CARD_CLASS}__routes-name`}
                          data-offered={option.offered ? "true" : "false"}
                        >
                          {label}
                          {option.offered ? null : (
                            <span className={`${CARD_CLASS}__routes-unavailable`}>
                              {t(SETTINGS_CARD_ROUTE_UNAVAILABLE_KEY)}
                            </span>
                          )}
                        </span>
                      </label>
                      {option.reasoningEfforts === undefined ||
                      option.reasoningEfforts.length === 0 ? null : (
                        <select
                          className={`${CARD_CLASS}__routes-level`}
                          value={levelValue}
                          disabled={disabled}
                          aria-label={t("model.menu.reasoning.ariaLabel", {
                            model: label,
                          })}
                          title={t("model.menu.reasoning.label")}
                          onChange={(event) =>
                            onEdit(
                              setRouteReasoningDraft(
                                box.text,
                                key,
                                event.currentTarget.value,
                              ),
                            )
                          }
                        >
                          <option value="">{defaultLabel}</option>
                          {option.reasoningEfforts.map((level) => (
                            <option key={level.id} value={level.id}>
                              {settingsReasoningLabel(level, t)}
                            </option>
                          ))}
                        </select>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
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
      {/* The invalid copy REPLACES the hint rather than sitting beside it: one
          line explains the control, and a rejected draft is the more urgent
          thing to say about it. `id` is what the control's aria-describedby
          names. */}
      <p
        id={hintId}
        className={`${CARD_CLASS}__hint`}
        data-invalid={box.invalid ? "true" : "false"}
      >
        {box.invalid ? t(box.invalidKey, box.invalidValues) : t(box.hintKey)}
      </p>
    </div>
  );
}

/**
 * Create the settings page bound to a translate seat and the card store
 * (factory injection, the same pattern as the toolviews). The slot owner
 * hands in `view` and, on a served row, `form`; the card attaches that form
 * and renders nothing while none is handed in.
 *
 * The store is SHARED by both seats of the row (`view: "summary"` and
 * `view: "page"` render as separate slot cells), so only the page binds it:
 * a summary attach carries no form and would blank the page card. The attach
 * effect keys on the snapshot reference: the page derives `state` from
 * `ConfigForm.getSnapshot()`, which is stable until the mirror changes, so
 * the effect runs once per real refresh and cannot feed its own publish.
 * Unmounting the page detaches the shared store; a re-render with a new
 * snapshot re-attaches without clearing staged drafts.
 */
export function createPluginSettingsCard(
  t: TranslateFn,
  store: SettingsCardStore,
): (props: PluginConfigViewPropsLike) => JSX.Element | null {
  return (props) => {
    const box = useSyncExternalStore(store.subscribe, store.getBox);
    const [open, setOpen] = useState(false);
    const { view } = box;
    const form = props.form;
    const isPage = props.view === "page";

    // Bind only from the page seat. A summary render must not attach
    // `undefined` over the page's form (the remount-order blanking defect).
    useEffect(() => {
      if (!isPage) return;
      store.attach(form);
    }, [store, isPage, form?.state]);

    // Detach with the page's fiber. Kept apart from the attach effect so a
    // refresh (a new `form.state`) re-attaches WITHOUT detaching first —
    // `detach()` drops the staged drafts, which a refresh must preserve.
    useEffect(() => {
      if (!isPage) return;
      return () => store.detach();
    }, [store, isPage]);

    // Step 4: the two route multi-selects list the live catalog. Load it once
    // when the page card is first opened; a failure is a silent empty list
    // (configured routes still render), never a blocked save.
    const catalogRequested = useRef(false);
    useEffect(() => {
      if (!isPage || !open || catalogRequested.current) return;
      catalogRequested.current = true;
      let cancelled = false;
      void fetchRouteCatalog().then((routes) => {
        if (!cancelled) store.setRouteOptions(routes);
      });
      return () => {
        cancelled = true;
      };
    }, [store, isPage, open]);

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
