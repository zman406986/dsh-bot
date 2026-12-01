/**
 * Composer menu surface — focused port coverage for the 2026-12-01 menu-tier
 * cleanup: the narrowed shared portrait geometry on all 1/2/3-bar composer
 * icons, the role-scoped menu labels, and the absence of the human steer
 * command / roster prefill. The behavioural menu decisions live in
 * test/model-menu.test.ts; this file pins the visible assets and the removal.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { createElement } from "react";
import type { JSX } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import {
  DispatcherComposerIcon,
  TeamLeaderComposerIcon,
  WorkerComposerIcon,
} from "../src/client/session-kind.js";

function markup(icon: (props: { size?: number }) => JSX.Element): string {
  return renderToStaticMarkup(createElement(icon, {}));
}

function barCount(svg: string): number {
  return (svg.match(/<rect x="[^"]+" y="0.8" width="1.2" height="3.6"/g) ?? []).length;
}

describe("composer portrait geometry (shared PortraitShapes)", () => {
  it("narrows the rounded chief's head and keeps the ear outer edges", () => {
    const svg = markup(DispatcherComposerIcon);
    assert.match(svg, /<rect x="2.9" y="5.9" width="10.2" height="7.7"/);
    assert.match(svg, /<rect x=".8" y="8.4" width="2.1" height="2.4"/);
    assert.match(svg, /<rect x="13.1" y="8.4" width="2.1" height="2.4"/);
    assert.equal(barCount(svg), 1);
  });

  it("narrows the square 2-bar team-leader icon", () => {
    const svg = markup(TeamLeaderComposerIcon);
    assert.match(svg, /<rect x="2.6" y="5.9" width="10.8" height="7.7"/);
    assert.equal(barCount(svg), 2);
  });

  it("narrows the square 3-bar subagent icon", () => {
    const svg = markup(WorkerComposerIcon);
    assert.match(svg, /<rect x="2.6" y="5.9" width="10.8" height="7.7"/);
    assert.equal(barCount(svg), 3);
  });
});

describe("role-scoped menu labels", () => {
  const overlay = readFileSync("src/client/overlay.ts", "utf8");
  it("offers Team leaders and Subagents, not the old Dispatchers label", () => {
    assert.ok(overlay.includes('"model.menu.teamLeaders": "Team leaders"'));
    assert.ok(overlay.includes('"model.menu.subagents": "Subagents"'));
    assert.equal(overlay.includes('"model.menu.dispatchers"'), false);
  });
});

describe("human steer surface removed", () => {
  it("has no dispatcher-steer adapter, export, or registration", () => {
    assert.equal(existsSync("src/adapter/steer-command.ts"), false);
    const adapter = readFileSync("src/adapter/index.ts", "utf8");
    assert.equal(adapter.includes("steer-command"), false);
    const plugin = readFileSync("src/plugin.ts", "utf8");
    assert.equal(plugin.includes("registerDispatcherSteerCommand"), false);
    assert.equal(plugin.includes("dispatcher-steer"), false);
  });

  it("keeps no roster steer copy or /dispatcher-steer locale fallback", () => {
    const overlay = readFileSync("src/client/overlay.ts", "utf8");
    assert.equal(overlay.includes("roster.steer."), false);
    assert.equal(overlay.includes("/dispatcher-steer"), false);
    assert.equal(overlay.includes("tryPrefillSteer"), false);
  });
});
