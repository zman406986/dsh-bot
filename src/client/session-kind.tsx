

























































import type { JSX } from "react";
import { LOCALE_NAMESPACE, type TranslateFn } from "./overlay.js";





export const HEADER_ACTIONS_SLOT = "conversation.session.header.actions";





export const SIDEBAR_LEADING_SLOT = "sidebar.session.row.leading";


export const WORKER_GLYPH_ENTRY_ID = "multitask-dispatcher-worker-kind";





export const WORKER_GLYPH_ORDER = 5;










export const DISPATCHER_GLYPH_ORDER = 20;


export const DISPATCHER_GLYPH_ENTRY_ID = "multitask-dispatcher-kind";


export const DISPATCHER_GLYPH = "◆";

export const WORKER_GLYPH = "↳";






export const DISPATCHER_PROJECTION_KEY = "sessionKind";


export const DISPATCHER_PROJECTION_VALUE = "dispatcher";


export const SESSION_KIND_COPY_KEYS = {
  dispatcher: "indicator.dispatcher",
  worker: "indicator.worker",
} as const;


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







export interface SessionKindGlyphRegistrationOptions {
  readonly name: string;
  readonly id: string;
  readonly order: number;
  readonly locale: string;
}


export function workerGlyphRegistration(): SessionKindGlyphRegistrationOptions {
  return {
    name: HEADER_ACTIONS_SLOT,
    id: WORKER_GLYPH_ENTRY_ID,
    order: WORKER_GLYPH_ORDER,
    locale: LOCALE_NAMESPACE,
  };
}






export function dispatcherGlyphRegistration(): SessionKindGlyphRegistrationOptions {
  return {
    name: SIDEBAR_LEADING_SLOT,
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







function KindGlyphBody(props: {
  readonly kind: MarkedKind;
  readonly glyph: string;
  readonly label: string;
  readonly sessionId: string;
  readonly useSessions: UseSessionsLike;
}): JSX.Element | null {
  const resolved = props.useSessions((state) =>
    resolveSessionKind(state?.byId?.[props.sessionId]),
  );
  if (resolved !== props.kind) return null;
  return (
    <span
      className="multitask-dispatcher-kind-glyph"
      data-session-kind={props.kind}
      role="img"
      aria-label={props.label}
      title={props.label}
    >
      {props.glyph}
    </span>
  );
}











export function createSessionKindGlyph(
  kind: MarkedKind,
  t: TranslateFn,
): (props: SessionKindGlyphProps) => JSX.Element | null {
  const glyph = kind === "dispatcher" ? DISPATCHER_GLYPH : WORKER_GLYPH;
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
        glyph={glyph}
        label={label}
        sessionId={sessionId}
        useSessions={useSessions}
      />
    );
  };
}
