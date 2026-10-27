















































































import type { JSX } from "react";
import { LOCALE_NAMESPACE, type TranslateFn } from "./overlay.js";





export const SIDEBAR_LEADING_SLOT = "sidebar.session.row.leading";








export const DISPATCHER_GLYPH_ORDER = 20;


export const DISPATCHER_GLYPH_ENTRY_ID = "multitask-dispatcher-kind";





export const WORKER_GLYPH = "↳";















export const SESSION_KIND_GLYPH_CSS = `
.multitask-dispatcher-kind-glyph{display:inline-flex;align-items:center;justify-content:center;width:16px;height:20px;line-height:0;overflow:hidden}
.multitask-dispatcher-kind-glyph__bot{display:block;transform-origin:center;animation:multitask-dispatcher-kind-glyph-bob 3.2s ease-in-out infinite}
.multitask-dispatcher-kind-glyph__eye{fill:var(--dsw-alias-label-primary);transform-box:fill-box;transform-origin:center;animation:multitask-dispatcher-kind-glyph-blink 4.8s ease-in-out infinite}
@keyframes multitask-dispatcher-kind-glyph-bob{0%,100%{transform:translateY(0)}50%{transform:translateY(-.75px)}}
@keyframes multitask-dispatcher-kind-glyph-blink{0%,90%,96%,100%{transform:scaleY(1)}93%{transform:scaleY(.15)}}
@media (prefers-reduced-motion: reduce){.multitask-dispatcher-kind-glyph__bot,.multitask-dispatcher-kind-glyph__eye{animation:none}}
`;












function DispatcherPortrait(): JSX.Element {
  return (
    <svg
      className="multitask-dispatcher-kind-glyph__bot"
      width="16"
      height="16"
      viewBox="0 0 16 16"
      aria-hidden="true"
      focusable="false"
    >
      {}
      <line
        x1="8"
        y1="1.4"
        x2="8"
        y2="3.6"
        stroke="currentColor"
        strokeWidth="1.1"
        strokeLinecap="round"
      />
      <circle cx="8" cy="1.3" r=".9" fill="currentColor" />
      {}
      <rect
        x="1.9"
        y="3.8"
        width="12.2"
        height="9.6"
        rx="3.2"
        fill="currentColor"
        fillOpacity=".1"
        stroke="currentColor"
        strokeWidth="1.2"
      />
      {}
      <rect
        x=".8"
        y="7.1"
        width="1.1"
        height="2.6"
        rx=".55"
        fill="currentColor"
      />
      <rect
        x="14.1"
        y="7.1"
        width="1.1"
        height="2.6"
        rx=".55"
        fill="currentColor"
      />
      {}
      <circle
        className="multitask-dispatcher-kind-glyph__eye"
        cx="5.8"
        cy="8.1"
        r="1.05"
      />
      <circle
        className="multitask-dispatcher-kind-glyph__eye"
        cx="10.2"
        cy="8.1"
        r="1.05"
      />
      {}
      <line
        x1="6.3"
        y1="11"
        x2="9.7"
        y2="11"
        stroke="currentColor"
        strokeWidth="1.1"
        strokeLinecap="round"
      />
    </svg>
  );
}






export const DISPATCHER_PROJECTION_KEY = "sessionKind";


export const DISPATCHER_PROJECTION_VALUE = "dispatcher";


export const SESSION_KIND_COPY_KEYS = {
  dispatcher: "indicator.dispatcher",
  worker: "indicator.worker",
} as const;
















export const SESSION_HEADER_ACTIONS_SLOT = "conversation.session.header.actions";




export const DISPATCHER_HEADER_GLYPH_ORDER = 30;


export const DISPATCHER_HEADER_GLYPH_ENTRY_ID = "multitask-dispatcher-header-kind";


export type SessionKind = "dispatcher" | "worker" | "normal";










export interface SessionKindFactsLike {
  readonly origin?: unknown;
  readonly projectionValues?: {
    readonly sessionKind?: unknown;
    readonly agentPreset?: unknown;
  } | null;
}


export interface SessionsSnapshotLike {
  readonly byId?: Readonly<Record<string, SessionKindFactsLike | undefined>>;
}











export function resolveSessionKind(
  facts: SessionKindFactsLike | null | undefined,
): SessionKind {
  if (typeof facts !== "object" || facts === null) return "normal";
  if (facts.origin === "subagent") return "worker";
  const kind =
    typeof facts.projectionValues === "object" &&
    facts.projectionValues !== null
      ? facts.projectionValues.sessionKind
      : undefined;
  if (kind === DISPATCHER_PROJECTION_VALUE) return "dispatcher";
  return "normal";
}


















export function resolveHeaderDispatcherKind(
  facts: SessionKindFactsLike | null | undefined,
): SessionKind {
  if (typeof facts !== "object" || facts === null) return "normal";
  if (facts.origin !== "subagent") return "normal";
  const kind =
    typeof facts.projectionValues === "object" &&
    facts.projectionValues !== null
      ? facts.projectionValues.sessionKind
      : undefined;
  return kind === DISPATCHER_PROJECTION_VALUE ? "dispatcher" : "normal";
}







export interface SessionKindGlyphRegistrationOptions {
  readonly name: string;
  readonly id: string;
  readonly order: number;
  readonly locale: string;
}










export function dispatcherGlyphRegistration(): SessionKindGlyphRegistrationOptions {
  return {
    name: SIDEBAR_LEADING_SLOT,
    id: DISPATCHER_GLYPH_ENTRY_ID,
    order: DISPATCHER_GLYPH_ORDER,
    locale: LOCALE_NAMESPACE,
  };
}






export function dispatcherHeaderGlyphRegistration(): SessionKindGlyphRegistrationOptions {
  return {
    name: SESSION_HEADER_ACTIONS_SLOT,
    id: DISPATCHER_HEADER_GLYPH_ENTRY_ID,
    order: DISPATCHER_HEADER_GLYPH_ORDER,
    locale: LOCALE_NAMESPACE,
  };
}


export type UseSessionsLike = (
  selector: (state: SessionsSnapshotLike) => SessionKind,
) => SessionKind;


export interface SessionKindGlyphProps {
  
  readonly sessionId?: string;
  
  readonly useSessions?: UseSessionsLike;
}

type MarkedKind = Exclude<SessionKind, "normal">;







function SessionKindMark(props: {
  readonly kind: MarkedKind;
  readonly label: string;
}): JSX.Element {
  const mark = (
    <span
      className="multitask-dispatcher-kind-glyph"
      data-session-kind={props.kind}
      role="img"
      aria-label={props.label}
      title={props.label}
    >
      {props.kind === "dispatcher" ? <DispatcherPortrait /> : WORKER_GLYPH}
    </span>
  );
  
  
  
  if (props.kind !== "dispatcher") return mark;
  return (
    <>
      <style>{SESSION_KIND_GLYPH_CSS}</style>
      {mark}
    </>
  );
}







function KindGlyphBody(props: {
  readonly kind: MarkedKind;
  readonly label: string;
  readonly sessionId: string;
  readonly useSessions: UseSessionsLike;
  readonly resolve: (facts: SessionKindFactsLike | undefined) => SessionKind;
}): JSX.Element | null {
  const resolved = props.useSessions((state) =>
    props.resolve(state?.byId?.[props.sessionId]),
  );
  if (resolved !== props.kind) return null;
  return <SessionKindMark kind={props.kind} label={props.label} />;
}












export function createSessionKindGlyph(
  kind: MarkedKind,
  t: TranslateFn,
): (props: SessionKindGlyphProps) => JSX.Element | null {
  return createKindGlyph(kind, t, resolveSessionKind);
}




















export function createSessionHeaderKindGlyph(
  t: TranslateFn,
): (props: SessionKindGlyphProps) => JSX.Element | null {
  return createKindGlyph("dispatcher", t, resolveHeaderDispatcherKind);
}


function createKindGlyph(
  kind: MarkedKind,
  t: TranslateFn,
  resolve: (facts: SessionKindFactsLike | undefined) => SessionKind,
): (props: SessionKindGlyphProps) => JSX.Element | null {
  const label = t(SESSION_KIND_COPY_KEYS[kind]);
  return function SessionKindGlyph(
    props: SessionKindGlyphProps,
  ): JSX.Element | null {
    const { sessionId, useSessions } = props;
    if (
      useSessions === undefined ||
      typeof sessionId !== "string" ||
      sessionId.length === 0
    ) {
      return null;
    }
    return (
      <KindGlyphBody
        kind={kind}
        label={label}
        sessionId={sessionId}
        useSessions={useSessions}
        resolve={resolve}
      />
    );
  };
}
