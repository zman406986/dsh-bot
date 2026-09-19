






































import { useState } from "react";
import { useSyncExternalStore } from "react";
import type { JSX } from "react";
import type { TranslateFn } from "./overlay.js";
import { TOOLVIEW_DEGRADED_KEY, type ToolviewModel } from "./toolviews.js";
import {
  createApprovalCardsSection,
  DispatchCardView,
  type ApprovalCardsSeat,
} from "./approval-pane.js";
import type {
  ConversationItem,
  ConversationStore,
} from "./conversation-store.js";


export const CONVERSATION_CLASS = "multitask-dispatcher-conv";










export const CONVERSATION_CSS = `
.${CONVERSATION_CLASS}{display:flex;flex-direction:column;flex:1;min-height:0}
.${CONVERSATION_CLASS}__scroll{flex:1;min-height:0;overflow-y:auto;padding:10px 14px;display:flex;flex-direction:column;gap:12px}
.${CONVERSATION_CLASS}__notice{opacity:.6;padding:14px}
.${CONVERSATION_CLASS}__more{align-self:flex-start;padding:3px 10px;border-radius:8px;border:1px solid var(--dsw-alias-border-l3);background:var(--dsw-alias-interactive-bg-hover);color:inherit;font:inherit;font-size:12px;cursor:pointer}
.${CONVERSATION_CLASS}__item{display:flex;flex-direction:column;gap:2px;min-width:0}
.${CONVERSATION_CLASS}__role{font-size:11px;opacity:.75;color:var(--dsw-alias-label-tertiary)}
.${CONVERSATION_CLASS}__text{white-space:pre-wrap;overflow-wrap:anywhere}
.${CONVERSATION_CLASS}__marker{font-size:11px;color:var(--dsw-alias-state-warn-primary)}
.${CONVERSATION_CLASS}__marker[data-tone="error"]{color:var(--dsw-alias-state-error-primary)}
.${CONVERSATION_CLASS}__marker[data-tone="busy"]{color:var(--dsw-alias-state-business-primary)}
.${CONVERSATION_CLASS}__tool{font-size:12px;min-width:0}
.${CONVERSATION_CLASS}__tool-head{display:flex;gap:6px;align-items:baseline;min-width:0}
.${CONVERSATION_CLASS}__tool-name{font-weight:600;opacity:.85;overflow-wrap:anywhere}
.${CONVERSATION_CLASS}__tool-body{display:flex;flex-direction:column;gap:3px;padding:4px 0 2px 12px;opacity:.85}
.${CONVERSATION_CLASS}__field{display:flex;gap:6px;min-width:0}
.${CONVERSATION_CLASS}__field-label{flex:none;color:var(--dsw-alias-label-tertiary)}
.${CONVERSATION_CLASS}__field-value{overflow-wrap:anywhere}
.${CONVERSATION_CLASS}__rows{list-style:none;margin:2px 0 0;padding:0;display:flex;flex-direction:column;gap:3px}
.${CONVERSATION_CLASS}__row{display:flex;gap:6px;flex-wrap:wrap;min-width:0}
.${CONVERSATION_CLASS}__composer{display:flex;flex-direction:column;gap:6px;padding:10px 14px;border-top:1px solid var(--dsw-alias-border-l3)}
.${CONVERSATION_CLASS}__input{width:100%;box-sizing:border-box;min-height:60px;resize:vertical;padding:8px;border-radius:8px;border:1px solid var(--dsw-alias-border-l3);background:var(--dsw-alias-bg-layer-1);color:inherit;font:inherit}
.${CONVERSATION_CLASS}__bar{display:flex;gap:8px;align-items:center;min-height:26px}
.${CONVERSATION_CLASS}__send{margin-left:auto;padding:4px 14px;border-radius:8px;border:1px solid var(--dsw-alias-border-l3);background:var(--dsw-alias-interactive-bg-hover);color:inherit;font:inherit;cursor:pointer}
.${CONVERSATION_CLASS}__send:disabled{opacity:.5;cursor:default}
.${CONVERSATION_CLASS}__status{font-size:11px;color:var(--dsw-alias-state-error-primary)}
`;


export type ConversationSendOutcome =
  | { readonly kind: "sent" }
  | { readonly kind: "no-channel" }
  | { readonly kind: "failed" };







export interface ComposerInput {
  readonly text: string;
  readonly sending: boolean;
}

export interface ComposerView {
  readonly canSend: boolean;
  
  readonly labelKey: string;
}

export function describeComposer(input: ComposerInput): ComposerView {
  const canSend = input.text.trim().length > 0 && !input.sending;
  return {
    canSend,
    labelKey:
      input.sending === true
        ? CONVERSATION_KEYS.sending
        : CONVERSATION_KEYS.send,
  };
}








export function sendOutcomeCopyKey(
  outcome: ConversationSendOutcome,
): string | null {
  switch (outcome.kind) {
    case "sent":
      return null;
    case "no-channel":
      return CONVERSATION_KEYS.noChannel;
    case "failed":
      return CONVERSATION_KEYS.sendFailed;
  }
}


export interface ConversationActions {
  
  readonly onSend: (
    sessionId: string,
    text: string,
  ) => Promise<ConversationSendOutcome>;
  
  readonly onLoadOlder: (sessionId: string) => void;
}


export const CONVERSATION_KEYS = {
  waiting: "shell.conv.waiting",
  unavailable: "shell.conv.unavailable",
  empty: "shell.conv.empty",
  more: "shell.conv.more",
  roleUser: "shell.conv.role-user",
  roleAssistant: "shell.conv.role-assistant",
  working: "shell.conv.working",
  interrupted: "shell.conv.interrupted",
  attachmentOnly: "shell.conv.attachment-only",
  toolRunning: "shell.conv.tool-running",
  toolFailed: "shell.conv.tool-failed",
  send: "shell.conv.send",
  sending: "shell.conv.sending",
  noChannel: "shell.conv.no-channel",
  sendFailed: "shell.conv.send-failed",
} as const;


function Composer(props: {
  t: TranslateFn;
  sessionId: string;
  onSend: ConversationActions["onSend"];
}): JSX.Element {
  const { t, sessionId, onSend } = props;
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const view = describeComposer({ text, sending });

  const submit = (): void => {
    if (!view.canSend) return;
    setSending(true);
    setErrorKey(null);
    void onSend(sessionId, text).then((outcome) => {
      setSending(false);
      setErrorKey(sendOutcomeCopyKey(outcome));
      if (outcome.kind === "sent") setText("");
    });
  };

  return (
    <div className={`${CONVERSATION_CLASS}__composer`}>
      <textarea
        className={`${CONVERSATION_CLASS}__input`}
        aria-label={t(CONVERSATION_KEYS.send)}
        value={text}
        disabled={sending}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== "Enter") return;
          
          
          
          
          
          
          
          if (event.shiftKey || event.nativeEvent.isComposing) return;
          event.preventDefault();
          submit();
        }}
      />
      <div className={`${CONVERSATION_CLASS}__bar`}>
        {errorKey !== null ? (
          <span className={`${CONVERSATION_CLASS}__status`}>{t(errorKey)}</span>
        ) : null}
        <button
          type="button"
          className={`${CONVERSATION_CLASS}__send`}
          disabled={!view.canSend}
          onClick={submit}
        >
          {t(view.labelKey)}
        </button>
      </div>
    </div>
  );
}


function ToolBody(props: {
  t: TranslateFn;
  view: ToolviewModel;
}): JSX.Element {
  const { t, view } = props;
  if (view.kind === "degraded") {
    return <span>{t(TOOLVIEW_DEGRADED_KEY)}</span>;
  }
  return (
    <>
      {view.fields.map((field) => (
        <span
          key={field.labelKey}
          className={`${CONVERSATION_CLASS}__field`}
          data-field={field.labelKey}
        >
          <span className={`${CONVERSATION_CLASS}__field-label`}>
            {t(field.labelKey)}
          </span>
          <span className={`${CONVERSATION_CLASS}__field-value`}>
            {field.value}
          </span>
        </span>
      ))}
      {view.statusRows.length > 0 ? (
        <ul className={`${CONVERSATION_CLASS}__rows`}>
          {view.statusRows.map((row, index) => (
            <li
              key={`${row.workerId}-${index}`}
              className={`${CONVERSATION_CLASS}__row`}
              data-status={row.statusLabel ?? undefined}
            >
              <span className={`${CONVERSATION_CLASS}__field-value`}>
                {row.workerId}
              </span>
              <span className={`${CONVERSATION_CLASS}__field-value`}>
                {row.title}
              </span>
              {row.statusLabel !== null ? (
                <span className={`${CONVERSATION_CLASS}__field-value`}>
                  {row.statusLabel}
                </span>
              ) : null}
              {row.activity !== null ? (
                <span className={`${CONVERSATION_CLASS}__field-value`}>
                  {row.activity}
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </>
  );
}

function Item(props: { t: TranslateFn; item: ConversationItem }): JSX.Element {
  const { t, item } = props;
  if (item.kind === "tool") {
    return (
      <>
        {


}
        {item.dispatch !== null ? (
          <DispatchCardView t={t} card={item.dispatch} />
        ) : null}
        <details
          className={`${CONVERSATION_CLASS}__item ${CONVERSATION_CLASS}__tool`}
          data-tool={item.toolName}
          data-settled={item.settled ? "true" : "false"}
          data-failed={item.failed ? "true" : "false"}
        >
        <summary className={`${CONVERSATION_CLASS}__tool-head`}>
          <span className={`${CONVERSATION_CLASS}__tool-name`}>
            {item.toolName}
          </span>
          {!item.settled ? (
            <span
              className={`${CONVERSATION_CLASS}__marker`}
              data-tone="busy"
            >
              {t(CONVERSATION_KEYS.toolRunning)}
            </span>
          ) : null}
          {item.failed ? (
            <span
              className={`${CONVERSATION_CLASS}__marker`}
              data-tone="error"
            >
              {t(CONVERSATION_KEYS.toolFailed)}
            </span>
          ) : null}
        </summary>
        <div className={`${CONVERSATION_CLASS}__tool-body`}>
          <ToolBody t={t} view={item.view} />
        </div>
        </details>
      </>
    );
  }
  const roleKey =
    item.kind === "user"
      ? CONVERSATION_KEYS.roleUser
      : CONVERSATION_KEYS.roleAssistant;
  const text = item.text;
  return (
    <div
      className={`${CONVERSATION_CLASS}__item`}
      data-role={item.kind === "user" ? "user" : "assistant"}
    >
      <span className={`${CONVERSATION_CLASS}__role`}>{t(roleKey)}</span>
      {text.length > 0 ? (
        <span className={`${CONVERSATION_CLASS}__text`}>{text}</span>
      ) : item.kind === "user" ? (
        <span className={`${CONVERSATION_CLASS}__marker`}>
          {t(CONVERSATION_KEYS.attachmentOnly)}
        </span>
      ) : null}
      {item.kind === "assistant" && item.interrupted ? (
        <span className={`${CONVERSATION_CLASS}__marker`}>
          {t(CONVERSATION_KEYS.interrupted)}
        </span>
      ) : null}
      {item.kind === "assistant-streaming" ? (
        <span className={`${CONVERSATION_CLASS}__marker`} data-tone="busy">
          {t(CONVERSATION_KEYS.working)}
        </span>
      ) : null}
    </div>
  );
}












export function createConversationPane(
  t: TranslateFn,
  store: ConversationStore,
  actions: ConversationActions,
  approvals?: ApprovalCardsSeat,
): (props: { sessionId: string }) => JSX.Element {
  const ApprovalCards = approvals
    ? createApprovalCardsSection(t, approvals)
    : null;
  return (props) => {
    const sessionId = props.sessionId;
    useSyncExternalStore(store.subscribe, store.getBox);
    const state = store.stateFor(sessionId);

    return (
      <div className={CONVERSATION_CLASS} data-pane="conversation">
        <style>{CONVERSATION_CSS}</style>
        {ApprovalCards !== null ? <ApprovalCards /> : null}
        {state.kind !== "ready" ? (
          <div className={`${CONVERSATION_CLASS}__notice`} data-state={state.kind}>
            {t(
              state.kind === "waiting"
                ? CONVERSATION_KEYS.waiting
                : CONVERSATION_KEYS.unavailable,
            )}
          </div>
        ) : state.transcript.items.length === 0 ? (
          <div
            className={`${CONVERSATION_CLASS}__notice`}
            data-state="empty"
          >
            {t(CONVERSATION_KEYS.empty)}
          </div>
        ) : (
          <div className={`${CONVERSATION_CLASS}__scroll`}>
            {state.transcript.hasMore ? (
              <button
                type="button"
                className={`${CONVERSATION_CLASS}__more`}
                onClick={() => actions.onLoadOlder(sessionId)}
              >
                {t(CONVERSATION_KEYS.more)}
              </button>
            ) : null}
            {state.transcript.items.map((item) => (
              <Item
                key={`${item.kind}:${item.seq}:${
                  item.kind === "tool"
                    ? item.callId
                    : item.kind === "assistant-streaming"
                      ? item.attemptId
                      : ""
                }`}
                t={t}
                item={item}
              />
            ))}
          </div>
        )}
        <Composer
          key={sessionId}
          t={t}
          sessionId={sessionId}
          onSend={actions.onSend}
        />
      </div>
    );
  };
}
