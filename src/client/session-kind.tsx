


























































































import type { JSX } from "react";
import { LOCALE_NAMESPACE, type TranslateFn } from "./overlay.js";










export const SIDEBAR_TRAILING_SLOT = "sidebar.session.row.trailing";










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
@media (hover:hover){[class*="sessionRow"]:has(.multitask-dispatcher-kind-glyph):hover [class*="rowResting"],[class*="sessionRow"]:has(.multitask-dispatcher-kind-glyph)[class*="menuOpen"] [class*="rowResting"]{display:inline-flex}[class*="sessionRow"]:has(.multitask-dispatcher-kind-glyph):hover [class*="rowResting"]>[class*="time"],[class*="sessionRow"]:has(.multitask-dispatcher-kind-glyph):hover [class*="rowResting"]>[class*="pinIndicator"],[class*="sessionRow"]:has(.multitask-dispatcher-kind-glyph)[class*="menuOpen"] [class*="rowResting"]>[class*="time"],[class*="sessionRow"]:has(.multitask-dispatcher-kind-glyph)[class*="menuOpen"] [class*="rowResting"]>[class*="pinIndicator"]{display:none}}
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

















function TeamLeaderPortrait(): JSX.Element {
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
      <rect
        x="3.4"
        y=".8"
        width="9.2"
        height="1.7"
        rx=".85"
        fill="currentColor"
      />
      <rect x="4.9" y="2.4" width="1.2" height="1.7" fill="currentColor" />
      <rect x="9.9" y="2.4" width="1.2" height="1.7" fill="currentColor" />
      {}
      <rect
        x="1.6"
        y="4"
        width="12.8"
        height="9.5"
        rx="1.5"
        fill="currentColor"
        fillOpacity=".1"
        stroke="currentColor"
        strokeWidth="1.2"
      />
      {}
      <rect
        className="multitask-dispatcher-kind-glyph__eye"
        x="4.55"
        y="7"
        width="2.2"
        height="2.2"
        rx=".35"
      />
      <rect
        className="multitask-dispatcher-kind-glyph__eye"
        x="9.25"
        y="7"
        width="2.2"
        height="2.2"
        rx=".35"
      />
      {}
      <line
        x1="5.9"
        y1="11.3"
        x2="7.2"
        y2="11.3"
        stroke="currentColor"
        strokeWidth="1.1"
        strokeLinecap="round"
      />
      <line
        x1="8.7"
        y1="11.3"
        x2="10"
        y2="11.3"
        stroke="currentColor"
        strokeWidth="1.1"
        strokeLinecap="round"
      />
    </svg>
  );
}






export const DISPATCHER_PROJECTION_KEY = "sessionKind";


export const DISPATCHER_PROJECTION_VALUE = "dispatcher";








export const TEAM_LEADER_PROJECTION_VALUE = "dispatcher-team-leader";


export const SESSION_KIND_COPY_KEYS = {
  dispatcher: "indicator.dispatcher",
  "team-leader": "indicator.team-leader",
  worker: "indicator.worker",
} as const;






export type SessionKind = "dispatcher" | "team-leader" | "worker" | "normal";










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
  if (kind === TEAM_LEADER_PROJECTION_VALUE) return "team-leader";
  if (kind === DISPATCHER_PROJECTION_VALUE) return "dispatcher";
  return "normal";
}







export interface SessionKindGlyphRegistrationOptions {
  readonly name: string;
  readonly id: string;
  readonly order: number;
  readonly locale: string;
}











export function dispatcherGlyphRegistration(): SessionKindGlyphRegistrationOptions {
  return {
    name: SIDEBAR_TRAILING_SLOT,
    id: DISPATCHER_GLYPH_ENTRY_ID,
    order: DISPATCHER_GLYPH_ORDER,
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






export const DISPATCHER_KINDS = ["dispatcher", "team-leader"] as const;


export function isDispatcherKind(kind: SessionKind): boolean {
  return kind === "dispatcher" || kind === "team-leader";
}










function SessionKindMark(props: {
  readonly kind: MarkedKind;
  readonly t: TranslateFn;
}): JSX.Element {
  const label = props.t(SESSION_KIND_COPY_KEYS[props.kind]);
  const drawn =
    props.kind === "dispatcher" ? (
      <DispatcherPortrait />
    ) : props.kind === "team-leader" ? (
      <TeamLeaderPortrait />
    ) : (
      WORKER_GLYPH
    );
  const mark = (
    <span
      className="multitask-dispatcher-kind-glyph"
      data-session-kind={props.kind}
      role="img"
      aria-label={label}
    >
      {drawn}
    </span>
  );
  
  
  
  
  if (!isDispatcherKind(props.kind)) return mark;
  return (
    <>
      <style>{SESSION_KIND_GLYPH_CSS}</style>
      {mark}
    </>
  );
}







function KindGlyphBody(props: {
  readonly t: TranslateFn;
  readonly sessionId: string;
  readonly useSessions: UseSessionsLike;
  readonly resolve: (facts: SessionKindFactsLike | undefined) => SessionKind;
  readonly accepts: (resolved: SessionKind) => boolean;
}): JSX.Element | null {
  const resolved = props.useSessions((state) =>
    props.resolve(state?.byId?.[props.sessionId]),
  );
  if (!props.accepts(resolved)) return null;
  return <SessionKindMark kind={resolved as MarkedKind} t={props.t} />;
}
















export function createSessionKindGlyph(
  kind: MarkedKind,
  t: TranslateFn,
): (props: SessionKindGlyphProps) => JSX.Element | null {
  const accepts = (resolved: SessionKind): boolean => resolved === kind;
  return createKindGlyph(t, resolveSessionKind, accepts);
}











export function createDispatcherClassGlyph(
  t: TranslateFn,
): (props: SessionKindGlyphProps) => JSX.Element | null {
  return createKindGlyph(t, resolveSessionKind, isDispatcherKind);
}


function createKindGlyph(
  t: TranslateFn,
  resolve: (facts: SessionKindFactsLike | undefined) => SessionKind,
  accepts: (resolved: SessionKind) => boolean,
): (props: SessionKindGlyphProps) => JSX.Element | null {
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
        t={t}
        sessionId={sessionId}
        useSessions={useSessions}
        resolve={resolve}
        accepts={accepts}
      />
    );
  };
}
