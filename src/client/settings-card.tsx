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
  type SettingsCardFieldBox,
  type SettingsCardStore,
} from "./settings-card-store.js";
import {
  MODEL_CATALOG_PENDING,
  type ModelCatalogFeed,
  type ModelCatalogSnapshot,
} from "./model-catalog-feed.js";
import type { PluginConfigViewPropsLike } from "./context.js";
import type { TranslateFn } from "./overlay.js";

/** Class prefix — ours, namespaced, no shipped kit classes. */
const CARD_CLASS = "multitask-dispatcher-settings-card";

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
/* ADR-0039: route pickers. A dropdown is the ordinary input with a chevron; the
   allowed-routes list is a stack of rows, each one token plus a remove control,
   with the add row (provider, model, add) underneath. */
select.${CARD_CLASS}__input{appearance:auto;min-width:0;flex:1}
.${CARD_CLASS}__route-rows{list-style:none;margin:6px 0 0;padding:0;display:flex;flex-direction:column;gap:4px}
.${CARD_CLASS}__route-row{display:flex;align-items:center;gap:8px;min-width:0}
.${CARD_CLASS}__route-token{flex:1;min-width:0;overflow-wrap:anywhere;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12px;color:var(--dsw-alias-label-primary)}
.${CARD_CLASS}__route-add{display:flex;align-items:center;gap:8px;margin-top:8px}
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

/** The draft tokens of an allowed-routes list: non-empty, comma-split, trimmed. */
function routeTokens(text: string): string[] {
  return text
    .split(",")
    .map((piece) => piece.trim())
    .filter((piece) => piece !== "");
}

/**
 * ADR-0039: one catalog-backed dropdown for a route half. The empty option is
 * the field's own "(none — inherit)"; then the catalog's entries; and — last,
 * so it can never be lost — the current draft when the catalog does not list
 * it (a provider that went away, a model id spelled by hand).
 */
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

/**
 * ADR-0039: the allowed-routes list editor. The draft is the comma-separated
 * token list the store stages; a row's remove rewrites it without that token,
 * the add row appends one picked from the catalog. The picks are the
 * component's only local state — they are a gesture in progress, not a draft.
 */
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
  const tokens = routeTokens(box.text);
  const [pickProvider, setPickProvider] = useState("");
  const [pickModel, setPickModel] = useState("");
  const models = catalog.groups.find((group) => group.id === pickProvider)?.models ?? [];
  const canAdd = pickProvider !== "" && pickModel !== "";
  const add = (): void => {
    if (!canAdd) return;
    onEdit([...tokens, `${pickProvider}/${pickModel}`].join(", "));
    setPickModel("");
  };
  const remove = (token: string): void => {
    onEdit(tokens.filter((piece) => piece !== token).join(", "));
  };
  return (
    <div id={id} className={`${CARD_CLASS}__route-list`} aria-describedby={hintId}>
      {tokens.length === 0 ? (
        <p className={`${CARD_CLASS}__hint`}>{t(SETTINGS_CARD_ROUTE_EMPTY_KEY)}</p>
      ) : (
        <ul className={`${CARD_CLASS}__route-rows`}>
          {tokens.map((token) => (
            <li key={token} className={`${CARD_CLASS}__route-row`}>
              <code className={`${CARD_CLASS}__route-token`}>{token}</code>
              <button
                type="button"
                className={`${CARD_CLASS}__reset`}
                aria-label={`${t(SETTINGS_CARD_ROUTE_REMOVE_KEY)} ${token}`}
                disabled={disabled}
                onClick={() => remove(token)}
              >
                {t(SETTINGS_CARD_ROUTE_REMOVE_KEY)}
              </button>
            </li>
          ))}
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

/**
 * One field control. A `boolean` field is a checkbox (its staged drafts are
 * only ever "true"/"false"; a clear is staged by the reset control, and an
 * unreadable value renders indeterminate rather than asserting `false`). A
 * `number` field is a numeric input with the draft as its value. A `string`
 * field (ticket 113 `inboxDir`) is a plain text input — the draft is the
 * value, and only emptiness (a staged clear) is special. ADR-0039 adds the
 * route kinds: while the catalog is reachable a route half is a dropdown (a
 * model half lists only its pair provider's models) and the allowed-routes
 * list is the list editor; otherwise each degrades to the plain text input,
 * so the card never depends on the catalog being served. All are disabled
 * while the document is read-only or a save is in flight.
 */
function FieldControl(props: {
  t: TranslateFn;
  box: SettingsCardFieldBox;
  disabled: boolean;
  catalog: ModelCatalogSnapshot;
  /** For a route-model box: its pair provider field's current draft. */
  providerDraft: string;
  onEdit: (text: string) => void;
  onReset: () => void;
}): JSX.Element {
  const { t, box, disabled, catalog, providerDraft, onEdit, onReset } = props;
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
            placeholder="provider/model, provider/model"
          />
        ) : box.kind === "route-provider" || box.kind === "route-model" ? (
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
        {box.invalid ? t(SETTINGS_CARD_INVALID_KEY) : t(box.hintKey)}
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
 *
 * ADR-0039: the optional catalog feed turns the route fields into dropdowns
 * and the allowed list into the list editor; without it (or while it reads,
 * or after it failed) they render their free-text inputs, so the card itself
 * never waits on the catalog.
 */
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
