/**
 * The dispatcher portrait's host-side visibility contract, pinned.
 *
 * The trailing seat lives inside the stock row's `span.rowResting`, and the
 * shipped row stylesheet hides that whole cell on hover and while the row's
 * context menu is open (`dsh-client-ui-workspace/lib/client.js:1955`). Without
 * a counter-rule the portrait disappears exactly where a user points at it,
 * and a click lands on the row-actions trigger that replaced it — which opens
 * the Session menu and keeps `.menuOpen` on the row after the pointer leaves.
 *
 * These assertions pin the counter-rule's shape, not the browser result: the
 * stylesheet is a string, so the only regression a unit test can catch is a
 * silent deletion or rewrite of the selectors during a refactor.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { SESSION_KIND_GLYPH_CSS } from "../src/client/session-kind.js";

test("glyph stylesheet keeps the resting cell visible on hover and with the row menu open", () => {
	const css = SESSION_KIND_GLYPH_CSS;

	assert.ok(
		css.includes(
			'[class*="sessionRow"]:has(.multitask-dispatcher-kind-glyph):hover [class*="rowResting"]',
		),
		"the hover counter-rule for the portrait's resting cell is missing",
	);
	assert.ok(
		css.includes(
			'[class*="sessionRow"]:has(.multitask-dispatcher-kind-glyph)[class*="menuOpen"] [class*="rowResting"]',
		),
		"the menuOpen counter-rule for the portrait's resting cell is missing",
	);
	for (const selector of [
		'[class*="rowResting"]>[class*="time"]',
		'[class*="rowResting"]>[class*="pinIndicator"]',
	]) {
		assert.ok(
			css.includes(selector),
			`the sibling-hide selector ${selector} is missing — the resting cell would crowd the row actions`,
		);
	}
	assert.ok(
		css.includes("@media (hover:hover)"),
		"the counter-rule must stay inside the hover-capable media query",
	);
});
