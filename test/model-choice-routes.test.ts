import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  formatRoute,
  formatRouteList,
  parseRouteList,
  parseRouteToken,
  type ModelChoiceRoute,
  type ModelChoiceRouteListResult,
} from "../src/core/model-choice-routes.js";

/**
 * Contract tests for the pure model-choice route parser.
 *
 * Fixtures are deliberately generic: the parser never consults a catalog or
 * a provider allowlist, so no test here uses a real provider id. Everything
 * is synchronous and offline.
 */

const TINY: ModelChoiceRoute = { provider: "acme-chat", model: "tiny-7" };
const MID: ModelChoiceRoute = { provider: "globex", model: "mid-2" };
const LARGE: ModelChoiceRoute = { provider: "initech", model: "large-9" };

function parsedToken(token: string): ModelChoiceRoute {
  const result = parseRouteToken(token);
  if (result instanceof Error) {
    assert.fail(`expected ${JSON.stringify(token)} to parse, got: ${result.message}`);
  }
  return result;
}

function tokenError(token: string): Error {
  const result = parseRouteToken(token);
  if (!(result instanceof Error)) {
    assert.fail(
      `expected ${JSON.stringify(token)} to be rejected, got ${formatRoute(result)}`,
    );
  }
  return result;
}

function parsedList(
  result: ModelChoiceRouteListResult,
  input: unknown,
): ModelChoiceRoute[] {
  if (result.kind !== "routes") {
    assert.fail(
      `expected ${JSON.stringify(input)} to parse, got ${JSON.stringify(result)}`,
    );
  }
  return result.routes;
}

function listError(
  result: ModelChoiceRouteListResult,
  input: unknown,
): string {
  if (result.kind !== "error") {
    assert.fail(
      `expected ${JSON.stringify(input)} to be rejected, got ${JSON.stringify(result)}`,
    );
  }
  return result.message;
}

describe("parseRouteToken", () => {
  it("trims edge whitespace and splits on the only slash", () => {
    assert.deepEqual(parsedToken("  acme-chat/tiny-7  "), TINY);
    assert.deepEqual(parsedToken(formatRoute(TINY)), TINY);
  });

  it("rejects a token with no slash", () => {
    const error = tokenError("acme-chat");
    assert.ok(error.message.includes('"acme-chat"'));
    assert.match(error.message, /provider\/model/);
    assert.match(error.message, /exactly one slash/);
  });

  it("rejects a token with more than one slash", () => {
    const error = tokenError("acme-chat/tiny/preview");
    assert.ok(error.message.includes('"acme-chat/tiny/preview"'));
    assert.match(error.message, /exactly one slash/);
  });

  it("rejects an empty provider", () => {
    const error = tokenError("/tiny-7");
    assert.ok(error.message.includes('"/tiny-7"'));
    assert.match(error.message, /provider\/model/);
  });

  it("rejects an empty model", () => {
    const error = tokenError("acme-chat/");
    assert.ok(error.message.includes('"acme-chat/"'));
    assert.match(error.message, /provider\/model/);
  });

  it("rejects an empty token", () => {
    const error = tokenError("");
    assert.ok(error.message.includes('""'));
    assert.match(error.message, /provider\/model/);
  });

  it("rejects whitespace inside either side or around the slash", () => {
    for (const token of [
      "acme chat/tiny-7",
      "acme-chat/tiny 7",
      "acme-chat / tiny-7",
    ]) {
      const error = tokenError(token);
      assert.ok(error.message.includes(JSON.stringify(token)));
      assert.match(error.message, /no whitespace/);
    }
  });
});

describe("parseRouteList — omitted (all mode)", () => {
  it("treats undefined as all mode", () => {
    assert.deepEqual(parseRouteList(undefined), { kind: "omitted" });
  });

  it("treats a bare empty string as all mode", () => {
    assert.deepEqual(parseRouteList(""), { kind: "omitted" });
  });

  it("treats a whitespace-only string as all mode", () => {
    assert.deepEqual(parseRouteList(" \t\n "), { kind: "omitted" });
  });
});

describe("parseRouteList — lists", () => {
  it("parses a space-separated list", () => {
    const input = "acme-chat/tiny-7 globex/mid-2 initech/large-9";
    assert.deepEqual(parsedList(parseRouteList(input), input), [
      TINY,
      MID,
      LARGE,
    ]);
  });

  it("parses a comma-separated list", () => {
    const input = "acme-chat/tiny-7,globex/mid-2,initech/large-9";
    assert.deepEqual(parsedList(parseRouteList(input), input), [
      TINY,
      MID,
      LARGE,
    ]);
  });

  it("parses a mixed comma-and-whitespace list", () => {
    const input = "acme-chat/tiny-7, globex/mid-2  initech/large-9";
    assert.deepEqual(parsedList(parseRouteList(input), input), [
      TINY,
      MID,
      LARGE,
    ]);
  });

  it("parses and trims an array of entries", () => {
    const input = [" acme-chat/tiny-7 ", "globex/mid-2"] as const;
    assert.deepEqual(parsedList(parseRouteList(input), input), [TINY, MID]);
  });

  it("flattens separators inside array entries", () => {
    const input = ["acme-chat/tiny-7, globex/mid-2", "initech/large-9"];
    assert.deepEqual(parsedList(parseRouteList(input), input), [
      TINY,
      MID,
      LARGE,
    ]);
  });

  it("collapses duplicates by provider+model", () => {
    const input = "acme-chat/tiny-7 globex/mid-2,acme-chat/tiny-7";
    assert.deepEqual(parsedList(parseRouteList(input), input), [TINY, MID]);
  });

  it("keeps first-seen order rather than sorting", () => {
    const input = "initech/large-9 acme-chat/tiny-7 globex/mid-2";
    assert.deepEqual(parsedList(parseRouteList(input), input), [
      LARGE,
      TINY,
      MID,
    ]);
  });
});

describe("parseRouteList — explicit empty selections are errors", () => {
  it("rejects an empty array", () => {
    const input: readonly string[] = [];
    const message = listError(parseRouteList(input), input);
    assert.match(message, /empty/i);
    assert.match(message, /provider\/model/);
  });

  it("rejects an array holding only separators", () => {
    const input = ["", " , "];
    const message = listError(parseRouteList(input), input);
    assert.match(message, /provider\/model/);
  });

  it("rejects a non-empty separators-only string", () => {
    for (const input of [",", " , , ", ",,,", " ,\t, "]) {
      const message = listError(parseRouteList(input), input);
      assert.match(message, /only separators/);
      assert.match(message, /provider\/model/);
    }
  });

  it("rejects an invalid token in the middle of a list and names it", () => {
    const input = "acme-chat/tiny-7 nope globex/mid-2";
    const message = listError(parseRouteList(input), input);
    assert.ok(message.includes('"nope"'));
    assert.match(message, /provider\/model/);
    assert.match(message, /exactly one slash/);
  });

  it("rejects a multiple-slash token inside a list", () => {
    const input = "acme-chat/tiny-7 acme-chat/tiny/preview";
    const message = listError(parseRouteList(input), input);
    assert.ok(message.includes('"acme-chat/tiny/preview"'));
    assert.match(message, /exactly one slash/);
  });

  it("rejects an empty provider or model inside a list", () => {
    for (const input of ["/tiny-7", "acme-chat/"]) {
      const message = listError(parseRouteList(input), input);
      assert.ok(message.includes(`"${input}"`));
      assert.match(message, /provider\/model/);
    }
  });
});

describe("formatRoute / formatRouteList", () => {
  it("formats one route as provider/model", () => {
    assert.equal(formatRoute(TINY), "acme-chat/tiny-7");
  });

  it("formats a list as comma-space separated routes", () => {
    assert.equal(
      formatRouteList([TINY, MID, LARGE]),
      "acme-chat/tiny-7, globex/mid-2, initech/large-9",
    );
  });

  it("round-trips a list through formatRouteList and parseRouteList", () => {
    const routes = [LARGE, TINY, MID];
    const formatted = formatRouteList(routes);
    assert.deepEqual(parsedList(parseRouteList(formatted), formatted), routes);
  });

  it("formats an empty list as the empty string, which parses as omitted", () => {
    assert.equal(formatRouteList([]), "");
    assert.deepEqual(parseRouteList(formatRouteList([])), { kind: "omitted" });
  });
});
