














































































































import { useEffect, type JSX } from "react";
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
[class*="sessionRow"][aria-selected="true"]:has(.multitask-dispatcher-kind-glyph) [class*="rowResting"],[class*="sessionRow"]:has(.multitask-dispatcher-kind-glyph)[class*="menuOpen"] [class*="rowResting"]{display:inline-flex}
[class*="sessionRow"]:has(.multitask-dispatcher-kind-glyph)[class*="menuOpen"] [class*="rowResting"]>[class*="time"],[class*="sessionRow"]:has(.multitask-dispatcher-kind-glyph)[class*="menuOpen"] [class*="rowResting"]>[class*="pinIndicator"]{display:none}
`;






















const ANCESTRY_BAR_WIDTH = 1.2;
const ANCESTRY_BAR_HEIGHT = 3.6;
const ANCESTRY_BAR_TOP = 0.8;
const ANCESTRY_BAR_PITCH = 3;
const ANCESTRY_BAR_AXIS = 8;


const PORTRAIT_HEAD_TOP = 5.9;


const PORTRAIT_HEAD_HEIGHT = 7.7;


type PortraitShell = "rounded" | "square";






function AncestryBars(props: { readonly count: 1 | 2 | 3 }): JSX.Element {
  const centres = Array.from(
    { length: props.count },
    (_, index) =>
      ANCESTRY_BAR_AXIS + (index - (props.count - 1) / 2) * ANCESTRY_BAR_PITCH,
  );
  return (
    <>
      {centres.map((centre) => (
        <rect
          key={centre}
          x={centre - ANCESTRY_BAR_WIDTH / 2}
          y={ANCESTRY_BAR_TOP}
          width={ANCESTRY_BAR_WIDTH}
          height={ANCESTRY_BAR_HEIGHT}
          rx={ANCESTRY_BAR_WIDTH / 2}
          fill="currentColor"
        />
      ))}
    </>
  );
}















function PortraitShapes(props: {
  readonly bars: 1 | 2 | 3;
  readonly shell: PortraitShell;
  readonly animated: boolean;
}): JSX.Element {
  const rounded = props.shell === "rounded";
  const eyeClass = props.animated
    ? "multitask-dispatcher-kind-glyph__eye"
    : undefined;
  return (
    <>
      <AncestryBars count={props.bars} />
      {rounded ? (
        <>
          {}
          <rect
            x=".8"
            y="8.4"
            width="2.1"
            height="2.4"
            rx=".55"
            fill="currentColor"
          />
          <rect
            x="13.1"
            y="8.4"
            width="2.1"
            height="2.4"
            rx=".55"
            fill="currentColor"
          />
        </>
      ) : null}
      {}
      <rect
        x={rounded ? 2.9 : 2.6}
        y={PORTRAIT_HEAD_TOP}
        width={rounded ? 10.2 : 10.8}
        height={PORTRAIT_HEAD_HEIGHT}
        rx={rounded ? 2.6 : 1.5}
        fill="currentColor"
        fillOpacity=".1"
        stroke="currentColor"
        strokeWidth="1.2"
      />
      {rounded ? (
        <>
          {}
          <circle
            className={eyeClass}
            cx="5.8"
            cy="9.3"
            r="1.05"
            fill="currentColor"
          />
          <circle
            className={eyeClass}
            cx="10.2"
            cy="9.3"
            r="1.05"
            fill="currentColor"
          />
        </>
      ) : (
        <>
          {}
          <rect
            className={eyeClass}
            x="4.55"
            y="8.35"
            width="2.2"
            height="2.1"
            rx=".35"
            fill="currentColor"
          />
          <rect
            className={eyeClass}
            x="9.25"
            y="8.35"
            width="2.2"
            height="2.1"
            rx=".35"
            fill="currentColor"
          />
        </>
      )}
    </>
  );
}







function PortraitFrame(props: {
  readonly bars: 1 | 2 | 3;
  readonly shell: PortraitShell;
}): JSX.Element {
  return (
    <svg
      className="multitask-dispatcher-kind-glyph__bot"
      width="16"
      height="16"
      viewBox="0 0 16 16"
      aria-hidden="true"
      focusable="false"
    >
      <PortraitShapes bars={props.bars} shell={props.shell} animated />
    </svg>
  );
}













function DispatcherPortrait(): JSX.Element {
  return <PortraitFrame bars={1} shell="rounded" />;
}








function TeamLeaderPortrait(): JSX.Element {
  return <PortraitFrame bars={2} shell="square" />;
}













export function ThirdClassPortrait(): JSX.Element {
  return <PortraitFrame bars={3} shell="square" />;
}









function ComposerPortrait(props: {
  
  
  readonly size?: number | undefined;
  readonly bars: 1 | 2 | 3;
  readonly shell: PortraitShell;
}): JSX.Element {
  const size = props.size ?? 16;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      aria-hidden="true"
      focusable="false"
    >
      <PortraitShapes bars={props.bars} shell={props.shell} animated={false} />
    </svg>
  );
}


export function DispatcherComposerIcon(props: {
  readonly size?: number;
}): JSX.Element {
  return <ComposerPortrait size={props.size} bars={1} shell="rounded" />;
}


export function TeamLeaderComposerIcon(props: {
  readonly size?: number;
}): JSX.Element {
  return <ComposerPortrait size={props.size} bars={2} shell="square" />;
}


export function WorkerComposerIcon(props: {
  readonly size?: number;
}): JSX.Element {
  return <ComposerPortrait size={props.size} bars={3} shell="square" />;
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







export interface SessionKindGlyphFactoryOptions {
  readonly hydrateSessionKind?: (sessionId: string) => void;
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
  
  readonly hydrate?: ((sessionId: string) => void) | undefined;
}): JSX.Element | null {
  const resolved = props.useSessions((state) =>
    props.resolve(state?.byId?.[props.sessionId]),
  );
  
  
  
  
  
  
  useEffect(() => {
    props.hydrate?.(props.sessionId);
  }, [props.hydrate, props.sessionId]);
  if (!props.accepts(resolved)) return null;
  return <SessionKindMark kind={resolved as MarkedKind} t={props.t} />;
}
















export function createSessionKindGlyph(
  kind: MarkedKind,
  t: TranslateFn,
  options?: SessionKindGlyphFactoryOptions,
): (props: SessionKindGlyphProps) => JSX.Element | null {
  const accepts = (resolved: SessionKind): boolean => resolved === kind;
  return createKindGlyph(t, resolveSessionKind, accepts, options);
}











export function createDispatcherClassGlyph(
  t: TranslateFn,
  options?: SessionKindGlyphFactoryOptions,
): (props: SessionKindGlyphProps) => JSX.Element | null {
  return createKindGlyph(t, resolveSessionKind, isDispatcherKind, options);
}


function createKindGlyph(
  t: TranslateFn,
  resolve: (facts: SessionKindFactsLike | undefined) => SessionKind,
  accepts: (resolved: SessionKind) => boolean,
  options?: SessionKindGlyphFactoryOptions,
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
        hydrate={options?.hydrateSessionKind}
      />
    );
  };
}
