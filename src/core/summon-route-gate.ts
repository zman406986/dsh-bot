/**
 * The allowed-set gate for an EXPLICIT spawn route (ADR-0038 multi-select).
 *
 * Two callers must agree on this refusal: the stock `subagent` shadow (which
 * refuses an explicit worker route outside the human's set) and the
 * dispatcher summon path (which must stop silently substituting a route the
 * human forbade). The class lives in core so the adapter can throw it and the
 * tool handler can catch it by type, format the detail in the chat's copy
 * language and return `route-not-allowed` instead of a generic host refusal.
 *
 * Membership itself stays in the adapter: the set is a host concern. This
 * module owns only the identity of the refusal and its wording.
 */

import type { ModelRoute } from "./types.js";
import type { PolicyLanguage } from "./policy/prompts.js";

/** Which `spawn_dispatcher` argument named the refused route. */
export type SummonRouteOption = "model" | "worker_model";

/** `provider/model`, the form both the menu and the tool arguments show. */
export function summonRouteLabel(route: ModelRoute): string {
  return `${route.provider}/${route.model}`;
}

/**
 * The membership test the adapter's `allowInSet` uses. An EMPTY set is
 * "inherited only" and admits everything, including an explicit route.
 */
export function routeInAllowedSet(
  route: ModelRoute,
  allowed: readonly ModelRoute[],
): boolean {
  if (allowed.length === 0) return true;
  return allowed.some(
    (candidate) =>
      candidate.provider === route.provider && candidate.model === route.model,
  );
}

/**
 * The refusal sentence, in the chat's copy language. EN keeps the stock
 * shadow's shape ("this chat's model menu allows only these … routes: …") and
 * adds the refused route so the caller knows exactly which value to drop.
 */
export function summonRouteNotAllowedMessage(
  option: SummonRouteOption,
  requested: ModelRoute,
  allowed: readonly ModelRoute[],
  language: PolicyLanguage = "en",
): string {
  const requestedLabel = summonRouteLabel(requested);
  const list = allowed.map(summonRouteLabel).join(", ");
  const classLabel = option === "model" ? "dispatcher" : "worker";
  if (language === "zh") {
    return option === "model"
      ? `路由 ${requestedLabel} 不允许用于被召唤的负责人：本对话的模型菜单只允许这些调度器路由：${list}。请把其中之一作为 model 传入，或省略 model，让负责人使用本对话已选择的路由。`
      : `路由 ${requestedLabel} 不允许用于被召唤负责人的工作者：本对话的模型菜单只允许这些工作者路由：${list}。请把其中之一作为 worker_model 传入，或省略 worker_model，让负责人的工作者使用本对话已选择的路由。`;
  }
  return option === "model"
    ? `the route ${requestedLabel} is not allowed for a summoned team leader: this chat's model menu allows only these ${classLabel} routes: ${list}. Pass one of them as model, or omit model so the leader uses the route this chat has chosen.`
    : `the route ${requestedLabel} is not allowed for a summoned team leader's workers: this chat's model menu allows only these ${classLabel} routes: ${list}. Pass one of them as worker_model, or omit worker_model so the leader's workers use the route this chat has chosen.`;
}

/**
 * Typed host refusal: the caller named a route outside its class set, and the
 * host refused BEFORE creating a child. Carries the structured halves so the
 * tool handler can re-render the sentence in the chat's language.
 */
export class SummonRouteNotAllowedError extends Error {
  readonly option: SummonRouteOption;
  readonly requested: ModelRoute;
  readonly allowed: readonly ModelRoute[];

  constructor(
    option: SummonRouteOption,
    requested: ModelRoute,
    allowed: readonly ModelRoute[],
  ) {
    super(summonRouteNotAllowedMessage(option, requested, allowed, "en"));
    this.name = "SummonRouteNotAllowedError";
    this.option = option;
    this.requested = { provider: requested.provider, model: requested.model };
    this.allowed = allowed.map((route) => ({
      provider: route.provider,
      model: route.model,
    }));
  }
}

/** The one `instanceof` check the tool handler uses. */
export function isSummonRouteNotAllowedError(
  error: unknown,
): error is SummonRouteNotAllowedError {
  return error instanceof SummonRouteNotAllowedError;
}

