/**
 * The dispatcher portrait's host-side visibility contract, pinned.
 *
 * The trailing seat lives inside the stock row's `span.rowResting`, and the
 * shipped row stylesheet hides that whole cell on hover and while the row's
 * context menu is open (`dsh-client-ui-workspace/lib/client.js:1955`). The
 * clicked/current row carries the stock `aria-selected="true"` attribute, so
 * that is the row the portrait may stay on; an ordinary row keeps the stock
 * hover-hide. These assertions pin the counter-rule's shape, not the browser
 * result: the stylesheet is a string, so the only regression a unit test can
 * catch is a silent deletion or rewrite of the selectors during a refactor.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { SESSION_KIND_GLYPH_CSS } from "../src/client/session-kind.js";

test("glyph stylesheet keeps the resting cell on the selected row and the row menu, never on plain hover", () => {
	const css = SESSION_KIND_GLYPH_CSS;

	assert.ok(
		css.includes(
			'[class*="sessionRow"][aria-selected="true"]:has(.multitask-dispatcher-kind-glyph) [class*="rowResting"]',
		),
		"the selected-row counter-rule for the portrait's resting cell is missing",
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
			`the menuOpen sibling-hide selector ${selector} is missing — the resting cell would crowd the row actions`,
		);
	}
	assert.ok(
		!/:hover[^{}]*\[class\*="rowResting"\]/.test(css),
		"a broad :hover rule re-shows the portrait's resting cell on every row",
	);
	assert.ok(
		!css.includes("@media (hover:hover)"),
		"the hover-only re-show media query is gone",
	);
});
