/**
 * Session-kind indicators (ticket 123; ADR-0024 rider + rider addendum).
 *
 * The owner ruling: small marks separating **dispatcher**, **worker**
 * (subagent), and **normal** sessions in stock dsh. Native posture stands —
 * additive glyphs only, nothing displaced, no floating surface.
 *
 * ## Where each kind can be marked (verified against dsh 0.2.1-rc.2)
 *
 * - **One seat is licensed and composed.** ADR-0024's 2026-10-18 rider permits
 *   "exactly one additional additive registration, and it is this one ... no
 *   other slot is licensed by this rider". The owner's 2026-11-06 ruling moved
 *   that one licence from the SIDEBAR cell `sidebar.session.row.leading` to
 *   `sidebar.session.row.trailing`: the leading cell is mutually exclusive with
 *   the row's own running status dot by product design (the host unmounts the
 *   occupant there while the row is not idle), while the trailing seat is not
 *   status-gated, so the mark and the dot are visible at the same time. The
 *   ticket-140 (2026-10-28) extension that had added a second seat, the child's
 *   own conversation header, was REMOVED under the owner's 2026-10-28 mitosis
 *   change: a summoned dispatcher is now a real top-level session with its own
 *   sidebar row, so that row's cell is the mark. The seat count stays at the
 *   rider's one — the seat moved, it was not duplicated.
 * - **Workers are not sidebar rows.** Subagent sessions carry the durable
 *   header flag `origin: 'subagent'` (`dsh-subagent/lib/index.js:354`) and
 *   the stock sidebar drops them (`dsh-client-ui-workspace/lib/client.js:965`).
 *   No row seat therefore ever mounts for a worker, so the worker half of the
 *   owner's three-way request has no licensed seat.
 * - **The worker marker is still NOT composed.** Ticket 123 recorded the
 *   worker half as declined (2026-10-22), and no seat composes it now. The
 *   generic glyph factory below still supports the `worker` kind so a later
 *   ruling lands as a composition edit, not a rewrite.
 * - **`conversation.session.header.lineage` remains an unsafe seat** if that
 *   ruling ever comes: it is a `single` slot
 *   (`dsh-client-ui-conversation/lib/types/client/contract/slots.d.ts:225`)
 *   and `dsh-client-ui-subagent` registers an unconditional entry into it at
 *   the default priority 0 (`dsh-client-ui-subagent/lib/client.js:978-982`).
 *   The shipped SlotCore throws on a same-priority second registration and
 *   renders the LOWEST priority first, so a second entry would either throw
 *   or displace the stock breadcrumb renderer.
 * - **`sidebar.session.row.trailing`** is a `list` slot, root scope, owner
 *   `{sessionId}`, rendered AFTER the row's time label and before its pin
 *   marker (`dsh-client-ui-workspace/lib/types/client/contract/slots.d.ts:148-161`,
 *   `dsh-client-ui-workspace/lib/client.js:2634`). It is drawn for `!row.blank`
 *   inside `span.rowResting` and is NOT replaced by any status dot, so it
 *   renders beside the leading status dot. Installed 0.2.2-rc.1 precedent:
 *   `dsh-experimental-client-ui-forge` registers `forge-panel.row` there at
 *   order 10 (`dsh-experimental-client-ui-forge/lib/client.js:11745-11751`), so
 *   this module's entry belongs at a HIGHER order and never shadows it.
 *
 * ## How each kind is identified
 *
 * - **Worker:** `origin === 'subagent'` — a durable session-header fact
 *   (`dsh-session/lib/types/types.d.ts:78-82`), surfaced to the client on the
 *   list row (`SessionSummary.origin`), and the signal ADR-0027 §Settled 5
 *   names as the only one after the worker preset row was removed.
 *   Resolution stays here so the declined header marker can be composed
 *   unchanged if a future ruling licenses it; nothing renders it today.
 * - **Dispatcher:** `projectionValues.sessionKind === 'dispatcher'` — a
 *   projection our own adapter registers (`src/adapter/session-kind-projection.ts`).
 *   It folds the `command/run` + `command/done` pair the host already writes
 *   when `/dsh-bot` succeeds, so the mark is durable from session start and
 *   needs no event of our own. The withdrawn `/dispatcher-stop` command's
 *   settlements (ADR-0030) clear the mark only when replaying legacy logs;
 *   today the mark clears implicitly via host disposal or plugin unload.
 *   (`projectionValues.agentPreset` was the earlier candidate; it is unusable
 *   here — every durable header on this install reads `"standard"` and no
 *   `multitask-dispatcher` preset row exists.)
 * - **Normal:** everything else, including an unknown or missing row — the
 *   resolver fails closed to `normal`, and `normal` renders nothing.
 *
 * Keys are read defensively: the slot payload is only `{sessionId}`, and a
 * snapshot that has not learned the session yet yields `normal`.
 *
 * ## The dispatcher mark is a small bot portrait (ticket 146)
 *
 * The owner's 2026-10-27 instruction fixed the mark's visual form (ADR-0024's
 * rider had left it TBD): the dispatcher cell renders a tiny **bot portrait**
 * as an inline SVG, not a text character. The drawing is authored here from
 * scratch — no asset file, no data URI, no copied path table — and painted
 * only with `currentColor` plus the host's `--dsw-alias-*` tokens, so it
 * follows the shell's light/dark setting.
 *
 * Motion is CSS `@keyframes` emitted by the component through a `<style>`
 * element (the roster panel's idiom, `panel.tsx:303`): a slow bob and a
 * quicker blink. Both are disabled under `prefers-reduced-motion: reduce`,
 * leaving the static portrait. The trailing seat is not status-gated (the host
 * renders it beside the row's own status dot), so no running state is chased
 * here; on hover-capable devices the host hides the whole resting group —
 * timestamp and this mark — while the row is hovered.
 *
 * ## Ancestry is counted by bars (2026-12 revision)
 *
 * The portrait classes no longer differ by antenna, banner or mouth: the same
 * bot head wears ONE vertical bar per ancestry layer above it — 1 bar for the
 * user-started dispatcher (the chief of staff), 2 for a team leader another
 * dispatcher summoned, 3 for a worker. Bar width, height and pitch are shared
 * and the face is eyes only, so the count is the one thing that changes; the
 * head gave up height to make the bars read on the 16 px cell and kept its old
 * bottom edge, so the row cell still fits. The worker portrait is exported as
 * {@link ThirdClassPortrait} but NOT composed — the declined worker seat still
 * draws {@link WORKER_GLYPH}, and no resolver, glyph factory or sidebar mapping
 * gained a worker branch. {@link DispatcherComposerIcon},
 * {@link TeamLeaderComposerIcon} and {@link WorkerComposerIcon} are the same
 * drawings as size-aware standalone icons that need no stylesheet, for
 * surfaces outside the sidebar. The menu-tier redraw (2026-12-01) narrowed
 * every head by one unit per side (rounded x=2.9 w=10.2, square x=2.6
 * w=10.8) and kept each rounded side ear anchored at its outer edge while
 * extending it inward (x=.8 w=2.1 and x=13.1 w=2.1), so the narrower head
 * still meets both ears.
 */

import { useEffect, type JSX } from "react";
import { LOCALE_NAMESPACE, type TranslateFn } from "./overlay.js";

/**
 * The trailing icon list of a stock sidebar session row (dsh-owned LIST slot).
 * The host draws it AFTER the row's time label, inside `span.rowResting`, for
 * every non-blank row — including a row that is running, pending, or archived —
 * so the mark is visible at the same time as the row's leading status dot.
 *
 * Owner payload `{sessionId}`; `useSessions` is a standard prop on this seat
 * exactly as it is on the leading one.
 */
export const SIDEBAR_TRAILING_SLOT = "sidebar.session.row.trailing";

/**
 * Dispatcher cell order: ABOVE the installed trailing occupant
 * (`experimental-client-ui-forge`'s `forge-panel.row` at 10,
 * `dsh-experimental-client-ui-forge/lib/client.js:11745-11751`) so the stock
 * occupant always renders first in the trailing cell.
 *
 * Composed by `apply` — the adapter's `sessionKind` projection gives the
 * glyph a durable dispatcher identity to key on.
 */
export const DISPATCHER_GLYPH_ORDER = 20;

/** Entry id the dispatcher cell entry carries. */
export const DISPATCHER_GLYPH_ENTRY_ID = "multitask-dispatcher-kind";

/**
 * Worker marker glyph, retained but NOT composed: the header seat it belongs to
 * is not licensed by ADR-0024's rider (ticket 123 records it as declined, and
 * the ticket-140 header chip that briefly occupied it was removed 2026-10-28).
 */
export const WORKER_GLYPH = "↳";

/**
 * Stylesheet for the dispatcher bot portrait (ticket 146). Emitted by the
 * component itself through a `<style>` element — exactly the roster panel's
 * idiom (`panel.tsx:303`) — so the mark needs no build-toolchain change and
 * unmounts with the row. Every class and keyframe name is
 * `multitask-dispatcher-` prefixed; the only colours are `currentColor` and
 * the host's `--dsw-alias-*` token layer; both animations turn off under
 * `prefers-reduced-motion: reduce`, leaving the static portrait.
 *
 * Motion is a slow vertical bob of the whole portrait plus a rarer blink of
 * the two eyes. Nothing is state-driven: the trailing seat renders whether the
 * row is idle or working, and motion is not a status signal.
 *
 * ## The host hides the whole resting group on hover or with the row menu open
 *
 * The trailing seat sits inside the row's `span.rowResting`, and the stock row
 * stylesheet swaps that group for the row actions on hover, on keyboard focus,
 * and while the row's context menu is open
 * (`dsh-client-ui-workspace/lib/client.js:1955`: `.sessionRow:hover .rowResting,
 * .sessionRow.menuOpen .rowResting, html[data-input-modality=keyboard]
 * .sessionRow:focus-within .rowResting{display:none}`). A click aimed at the
 * portrait would otherwise land on the row-actions trigger that replaced it —
 * which opens the Session menu and so keeps `.menuOpen` on the row after the
 * pointer leaves.
 *
 * The stock row marks the clicked/current session semantically with
 * `aria-selected="true"` (alongside its hashed `selected` class). The rule
 * below re-shows `rowResting` only for that selected row and while the row's
 * context menu is open; an ordinary row keeps the stock hover-hide, so the
 * portrait never appears merely because the pointer crosses the list. With the
 * menu open the cell's own stock siblings (time label, pin marker) stay hidden
 * so only the portrait joins the actions. The product class names carry a build
 * hash prefix (`YDXeBa_`), so the selectors match the stable suffixes;
 * `:has()` is already used by the shipped row stylesheet.
 */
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

/**
 * The ancestry scale: one portrait per class, and the class is counted by the
 * vertical bars above the head.
 *
 * - **1 bar** — the user-started dispatcher (the chief of staff);
 * - **2 bars** — a team leader that another dispatcher summoned;
 * - **3 bars** — a worker, the deepest layer.
 *
 * Everything else is shared, so the count is the one thing that has to be read:
 * the bars are 1.2 units wide (1.2 px on the 16 px cell), 3.6 tall, with
 * rounded caps (rx is half the width) and a 3-unit centre-to-centre pitch that
 * leaves 1.8 units of air between neighbours. One bar sits on the cell axis,
 * two straddle it, three spread a full pitch either side, so the group is
 * centred and evenly spaced in every class.
 *
 * The head paid for the bars with height: its top edge moved from ~3.9 to 5.9,
 * leaving 0.9 of clear air under the bar bottoms (4.4). Its bottom edge stays
 * at 13.6 against the old 13.4–13.5, so the 16×20 sidebar cell still fits. The
 * face is eyes only — the antenna tip dot, the banner, the posts and both
 * mouths are gone, because anything but the bar count is noise at this size.
 */
const ANCESTRY_BAR_WIDTH = 1.2;
const ANCESTRY_BAR_HEIGHT = 3.6;
const ANCESTRY_BAR_TOP = 0.8;
const ANCESTRY_BAR_PITCH = 3;
const ANCESTRY_BAR_AXIS = 8;

/** Head rect top; the 1.2 stroke reaches 0.6 above it. */
const PORTRAIT_HEAD_TOP = 5.9;

/** Head rect height, so the bottom lands at 13.6 — where the old heads ended. */
const PORTRAIT_HEAD_HEIGHT = 7.7;

/** The two silhouettes of the family: the rounded shell, or the square box. */
type PortraitShell = "rounded" | "square";

/**
 * The bars above the head — the ancestry count. Offsets are symmetric around
 * the axis, so a one-bar chief is centred on it and a three-bar worker is
 * spread a full pitch either side, at the same width, height and caps.
 */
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

/**
 * The shared portrait geometry: bars, ears (rounded shell only), head, eyes.
 *
 * Every shape that needs paint carries an explicit `fill="currentColor"`. The
 * eyes also carry the stylesheet class, whose fill rule (the host token
 * `--dsw-alias-label-primary`, `SESSION_KIND_GLYPH_CSS`) wins over a
 * presentation attribute — so a sidebar portrait follows the theme, while the
 * same geometry drawn where the stylesheet never loads still paints in
 * `currentColor` instead of the SVG default of black.
 *
 * `animated` is what the sidebar portraits set and the composer icons do not:
 * the eye class also names the blink keyframe, and a menu entry should sit
 * still.
 */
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
          {/* Side ears: only the shell of the chief of staff wears them. */}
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
      {/* Head: a rounded shell or a square box, with a whisper of fill. */}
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
          {/* Eyes: round, and the only animated parts (the blink). */}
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
          {/* Eyes: square, same blink class on the sidebar portrait. */}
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

/**
 * The 16×16 frame the sidebar cell draws: the shared geometry inside the
 * portrait motion class (the bob) and `aria-hidden` — the wrapping span carries
 * `role="img"` and the localized label, so the drawing adds no second
 * announcement.
 */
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

/**
 * The CHIEF OF STAFF portrait (ticket 177): the dispatcher the human started,
 * so it wears ONE bar. It keeps the rounded shell, the small side ears and the
 * round eyes from ticket 146, and loses the antenna it used to raise — the bar
 * replaces the stem and its tip dot, and the mouth is gone with it. Authored
 * here from scratch as always: no asset file, no data URI, no copied path
 * table, `currentColor` plus the one host token the stylesheet names, never a
 * raw literal.
 *
 * The summoned class draws {@link TeamLeaderPortrait} instead; the worker layer
 * draws {@link ThirdClassPortrait}.
 */
function DispatcherPortrait(): JSX.Element {
  return <PortraitFrame bars={1} shell="rounded" />;
}

/**
 * The TEAM LEADER portrait (ticket 177): a dispatcher that another dispatcher
 * summoned, so it wears TWO bars. Square-cornered head, no side ears, square
 * eyes — the box silhouette against the rounded shell of the chief of staff.
 * The banner on two posts and the two-tick mouth of ticket 146 are gone: the
 * two bars carry the inherited rank, and they are full height now, not stubs.
 */
function TeamLeaderPortrait(): JSX.Element {
  return <PortraitFrame bars={2} shell="square" />;
}

/**
 * The WORKER-class portrait: the same head as the team leader (square shell,
 * square eyes) under THREE bars — the deepest ancestry layer, a summon two
 * steps below the human who started the run. Same 16×16 grid, same motion
 * classes and the same `currentColor` policy as its two relatives.
 *
 * Exported as an asset only. No seat composes it: the worker marker is still
 * declined (module header, ticket 123), `resolveSessionKind` still resolves a
 * worker from its origin, `createDispatcherClassGlyph` still draws only the two
 * dispatcher classes, and the sidebar cell still prints {@link WORKER_GLYPH}
 * for a worker. Wiring this in is a licence decision, not a redraw.
 */
export function ThirdClassPortrait(): JSX.Element {
  return <PortraitFrame bars={3} shell="square" />;
}

/**
 * The size-aware frame for surfaces that do not load the sidebar stylesheet —
 * a composer menu, say. Same geometry, no motion classes (so it looks the same
 * wherever it is drawn), and every shape carries its own fill, so it paints in
 * the surrounding `currentColor` with no stylesheet at all.
 *
 * `size` is both width and height; the 16×16 viewBox scales with it.
 */
function ComposerPortrait(props: {
  // `| undefined` is explicit for `exactOptionalPropertyTypes`: the exported
  // icons forward their own optional `size` straight through.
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

/** The 1-bar chief-of-staff portrait as a standalone, size-aware icon. */
export function DispatcherComposerIcon(props: {
  readonly size?: number;
}): JSX.Element {
  return <ComposerPortrait size={props.size} bars={1} shell="rounded" />;
}

/** The 2-bar team-leader portrait as a standalone, size-aware icon. */
export function TeamLeaderComposerIcon(props: {
  readonly size?: number;
}): JSX.Element {
  return <ComposerPortrait size={props.size} bars={2} shell="square" />;
}

/** The 3-bar worker-class portrait as a standalone, size-aware icon. */
export function WorkerComposerIcon(props: {
  readonly size?: number;
}): JSX.Element {
  return <ComposerPortrait size={props.size} bars={3} shell="square" />;
}

/**
 * The projection key our adapter registers for dispatcher identity
 * (`src/adapter/session-kind-projection.ts`). Read-only: this module never
 * writes a session marker.
 */
export const DISPATCHER_PROJECTION_KEY = "sessionKind";

/** The wire value the projection publishes for a user-started dispatcher. */
export const DISPATCHER_PROJECTION_VALUE = "dispatcher";

/**
 * Ticket 177: the wire value for a dispatcher another dispatcher summoned.
 * Mirrors `TEAM_LEADER_SESSION_KIND` in
 * `src/adapter/session-kind-projection.ts` — the client bundle is built
 * separately, so the literal is repeated here rather than imported from the
 * host tree.
 */
export const TEAM_LEADER_PROJECTION_VALUE = "dispatcher-team-leader";

/** Locale keys for the glyph labels (accessible name + tooltip). */
export const SESSION_KIND_COPY_KEYS = {
  dispatcher: "indicator.dispatcher",
  "team-leader": "indicator.team-leader",
  worker: "indicator.worker",
} as const;

/**
 * The kinds this module can mark. Ticket 177 splits the owner's original
 * `dispatcher` kind in two, because the two dispatcher classes are different
 * roles (ticket 173) and now draw different portraits.
 */
export type SessionKind = "dispatcher" | "team-leader" | "worker" | "normal";

/**
 * The subset of a client session-list row this module reads
 * (`SessionSummary` in `dsh-api-session-controller/lib/types/client/sessions/service.d.ts:17-44`).
 * `origin` is a header fact surfaced at the top level; `agentPreset` is a
 * host-computed projection value carried under `projectionValues` (the same
 * read stock performs at `dsh-client-ui-workspace/lib/client.js:1453`).
 * Loosely typed on purpose: the slot hands us renderer-owned props and a
 * malformed/missing row must degrade to `normal`, never throw.
 */
export interface SessionKindFactsLike {
  readonly origin?: unknown;
  readonly projectionValues?: {
    readonly sessionKind?: unknown;
    readonly agentPreset?: unknown;
  } | null;
}

/** The subset of `SessionListState` the selector reads. */
export interface SessionsSnapshotLike {
  readonly byId?: Readonly<Record<string, SessionKindFactsLike | undefined>>;
}

/**
 * Pure kind resolution over one session's client-visible facts.
 *
 * Order matters: `origin` wins over the projection, because workers inherit
 * the dispatcher's context (ADR-0027 §Settled 5) — checking the projection
 * first would label a worker as a dispatcher.
 *
 * Never throws: a missing row, a non-object, or wrong-typed fields resolve to
 * `normal`, which renders nothing (fail closed, never mislabel).
 */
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

/**
 * One list-slot entry's registration options (the shape the stock schedule
 * and subagent packages use: `name` + unique `id` + `order` + `locale`).
 * `priority` is deliberately omitted: list entries are keyed by `id`, and the
 * default `(priority ?? 0)` is additive beside the stock entries.
 */
export interface SessionKindGlyphRegistrationOptions {
  readonly name: string;
  readonly id: string;
  readonly order: number;
  readonly locale: string;
}

/**
 * The dispatcher cell's sidebar registration — the ONE additive registration
 * ADR-0024's rider licenses, and again the only seat composed since the
 * ticket-140 header chip was removed (2026-10-28). The seat is the row's
 * trailing icon list: the 2026-11-06 human ruling moved the rider's single
 * licence there from the leading cell, which the host blanks out with its own
 * status dot whenever the row is not idle. Composed by `apply`: the
 * `sessionKind` projection marks an activated dispatcher session durably, so
 * the glyph has a real identity to key on.
 */
export function dispatcherGlyphRegistration(): SessionKindGlyphRegistrationOptions {
  return {
    name: SIDEBAR_TRAILING_SLOT,
    id: DISPATCHER_GLYPH_ENTRY_ID,
    order: DISPATCHER_GLYPH_ORDER,
    locale: LOCALE_NAMESPACE,
  };
}

/** The standard selector-hook seat (`useSessions`) as this module uses it. */
export type UseSessionsLike = (
  selector: (state: SessionsSnapshotLike) => SessionKind,
) => SessionKind;

/** Props a rendered glyph receives: the slot owner payload + standard hooks. */
export interface SessionKindGlyphProps {
  /** The row/session this cell belongs to (`sidebar.session.row.trailing` owner). */
  readonly sessionId?: string;
  /** Root standard hook over the session list (`dsh-client-ui-session`). */
  readonly useSessions?: UseSessionsLike;
}

/**
 * Factory-level wiring for a glyph seat (not renderer props). The composed
 * sidebar cell supplies `hydrateSessionKind` so a restored row whose list
 * summary lacks the `sessionKind` projection asks for the durable read on its
 * first mount instead of waiting for a click to open the session.
 */
export interface SessionKindGlyphFactoryOptions {
  readonly hydrateSessionKind?: (sessionId: string) => void;
}

type MarkedKind = Exclude<SessionKind, "normal">;

/**
 * Ticket 177: the two dispatcher classes. Both draw a portrait and both are
 * marked by the ONE composed sidebar entry, so the composed cell accepts
 * either — that is what keeps ADR-0024's rider at one registration.
 */
export const DISPATCHER_KINDS = ["dispatcher", "team-leader"] as const;

/** Whether a resolved kind is one of the two dispatcher classes. */
export function isDispatcherKind(kind: SessionKind): boolean {
  return kind === "dispatcher" || kind === "team-leader";
}

/**
 * One rendered mark: the wrapper span (accessible name, `role="img"`, the
 * `data-session-kind` test/styling hook) plus — for either dispatcher class —
 * its portrait and the shared stylesheet.
 *
 * The label follows the RESOLVED class, not the factory: one composed entry
 * serves both dispatcher classes, so the accessible name has to name the
 * class the row actually is.
 */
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
  // The worker mark stays a bare text node; only the portraits bring the
  // stylesheet, as a sibling of the mark so the mark's own text content stays
  // empty (the cell is glyph-only). Both classes share it, so the CSS, its
  // keyframes and its reduced-motion override are unchanged by the split.
  if (!isDispatcherKind(props.kind)) return mark;
  return (
    <>
      <style>{SESSION_KIND_GLYPH_CSS}</style>
      {mark}
    </>
  );
}

/**
 * The resolved glyph body. A separate component on purpose: it always calls
 * `useSessions`, so the outer factory never has a conditional hook.
 *
 * `normal` — and any session the snapshot cannot resolve — renders `null`.
 */
function KindGlyphBody(props: {
  readonly t: TranslateFn;
  readonly sessionId: string;
  readonly useSessions: UseSessionsLike;
  readonly resolve: (facts: SessionKindFactsLike | undefined) => SessionKind;
  readonly accepts: (resolved: SessionKind) => boolean;
  /** Startup backfill for a restored row's missing projection (optional). */
  readonly hydrate?: ((sessionId: string) => void) | undefined;
}): JSX.Element | null {
  const resolved = props.useSessions((state) =>
    props.resolve(state?.byId?.[props.sessionId]),
  );
  // The seat mounts for every listed row, including restored rows whose list
  // summary has no `sessionKind` hint yet. Ask the hydrator once per row; it
  // reads the durable projection without opening the session. A resolved read
  // updates the client projection store, and the selector above re-renders.
  // `normal` rows stay null here and in every render — the glyph is never
  // synthesized from an absent/malformed projection.
  useEffect(() => {
    props.hydrate?.(props.sessionId);
  }, [props.hydrate, props.sessionId]);
  if (!props.accepts(resolved)) return null;
  return <SessionKindMark kind={resolved as MarkedKind} t={props.t} />;
}

/**
 * Build the glyph component for one kind. The factory binds the translate
 * seat and the mark at registration time, so the renderer-controlled props
 * face stays fully defensive:
 *
 * - missing `sessionId` or `useSessions` → `null` (no hook called);
 * - a session of another kind → `null`;
 * - the matching kind → one `<span role="img">` carrying the mark (the
 *   dispatcher bot portrait, or the worker character), its accessible label,
 *   and a `data-session-kind` hook for styling/tests.
 *
 * Ticket 177: `"dispatcher"` means the chief-of-staff class specifically. Use
 * {@link createDispatcherClassGlyph} for the composed sidebar cell, which must
 * mark BOTH dispatcher classes without a second registration.
 */
export function createSessionKindGlyph(
  kind: MarkedKind,
  t: TranslateFn,
  options?: SessionKindGlyphFactoryOptions,
): (props: SessionKindGlyphProps) => JSX.Element | null {
  const accepts = (resolved: SessionKind): boolean => resolved === kind;
  return createKindGlyph(t, resolveSessionKind, accepts, options);
}

/**
 * Ticket 177: the ONE composed dispatcher cell. It marks a session when the
 * projection says it is a dispatcher of EITHER class, then draws the portrait
 * for the class the row actually is.
 *
 * Why one component instead of two registrations: ADR-0024's rider licenses
 * exactly one additive entry, and the 2026-11-06 ruling places it in
 * `sidebar.session.row.trailing`. A second entry would spend that rider on an
 * icon.
 */
export function createDispatcherClassGlyph(
  t: TranslateFn,
  options?: SessionKindGlyphFactoryOptions,
): (props: SessionKindGlyphProps) => JSX.Element | null {
  return createKindGlyph(t, resolveSessionKind, isDispatcherKind, options);
}

/** The shared factory body (composed by the sidebar cell only). */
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
