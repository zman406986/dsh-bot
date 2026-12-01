























import { readFileSync } from "node:fs";

import { normalizeModelChoiceRoutes } from "../core/model-choice-action.js";
import type { ModelRoute } from "../core/types.js";
import type { AdapterContext } from "./cordis-dsh-host.js";


export const SUBAGENT_MODEL_SELECTION_SETTINGS_NAMESPACE =
  "subagent-model-selection-settings";


export interface SettingsUpdateServiceLike {
  update(
    namespace: string,
    patch: object,
    expectedRevision?: number,
  ): Promise<void>;
}







export class ModelChoiceSettingsUnavailableError extends Error {
  
  readonly code = "settings-unavailable";

  constructor(message: string) {
    super(message);
    this.name = "ModelChoiceSettingsUnavailableError";
  }
}


export function isModelChoiceSettingsUnavailable(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    (error as { readonly code?: unknown }).code === "settings-unavailable"
  );
}






export function readSettingsUpdateService(
  ctx: AdapterContext,
): SettingsUpdateServiceLike | undefined {
  if (typeof ctx.get !== "function") return undefined;
  try {
    const service = ctx.get("settings");
    if (typeof service !== "object" || service === null) return undefined;
    const candidate = service as Partial<SettingsUpdateServiceLike>;
    if (typeof candidate.update !== "function") return undefined;
    return service as SettingsUpdateServiceLike;
  } catch {
    return undefined;
  }
}








export async function writeSubagentModelSelectionSettings(
  ctx: AdapterContext,
  routes: readonly ModelRoute[],
): Promise<void> {
  const settings = readSettingsUpdateService(ctx);
  if (settings === undefined) {
    throw new ModelChoiceSettingsUnavailableError(
      'the DSH settings service is not mounted (ctx.get("settings") has no update method)',
    );
  }
  
  
  
  const checked = normalizeModelChoiceRoutes(routes);
  if (!checked.ok) {
    throw new Error(`the model route list is unusable: ${checked.detail}`);
  }
  if (checked.routes.length === 0) {
    throw new Error(
      "the model route list is empty; DSH refuses an enabled allowlist with no routes",
    );
  }
  const patch = {
    enabled: true,
    allowedModels: checked.routes.map((route) => ({
      provider: route.provider,
      model: route.model,
    })),
  };
  
  
  
  
  
  
  
  const attempt = async (): Promise<void> => {
    await settings.update(
      SUBAGENT_MODEL_SELECTION_SETTINGS_NAMESPACE,
      patch,
      readSettingsRevision(ctx),
    );
  };
  try {
    await attempt();
  } catch (error) {
    if (!isSettingsConflictError(error)) throw error;
    try {
      await attempt();
    } catch (retryError) {
      if (!isSettingsConflictError(retryError)) throw retryError;
      const revision = readSettingsRevision(ctx);
      throw new Error(
        `the model-selection settings row kept changing while the model choice was being written (current revision ${
          revision === undefined ? "unknown" : String(revision)
        }); nothing was written and the stored model-choice mode was left unchanged — re-read the settings and retry`,
      );
    }
  }
}








export interface SubagentModelSelectionRow {
  readonly enabled?: boolean;
  readonly allowedModels?: readonly ModelRoute[];
}


export interface SettingsDescribeServiceLike {
  describe(options?: unknown): readonly SettingsDescriptorLike[];
}


export interface SettingsDescriptorLike {
  readonly ns?: string;
  readonly value?: unknown;
  




  readonly revision?: number;
}







export function readSettingsDescribeService(
  ctx: AdapterContext,
): SettingsDescribeServiceLike | undefined {
  if (typeof ctx.get !== "function") return undefined;
  try {
    const service = ctx.get("settings");
    if (typeof service !== "object" || service === null) return undefined;
    const candidate = service as Partial<SettingsDescribeServiceLike>;
    if (typeof candidate.describe !== "function") return undefined;
    return service as SettingsDescribeServiceLike;
  } catch {
    return undefined;
  }
}






function readSubagentModelSelectionDescriptor(
  ctx: AdapterContext,
): SettingsDescriptorLike | undefined {
  const settings = readSettingsDescribeService(ctx);
  if (settings === undefined) return undefined;
  try {
    const rows = settings.describe();
    if (!Array.isArray(rows)) return undefined;
    return rows.find(
      (row) => row?.ns === SUBAGENT_MODEL_SELECTION_SETTINGS_NAMESPACE,
    );
  } catch {
    return undefined;
  }
}


function readSettingsRevision(ctx: AdapterContext): number | undefined {
  const revision = readSubagentModelSelectionDescriptor(ctx)?.revision;
  return typeof revision === "number" &&
    Number.isSafeInteger(revision) &&
    revision >= 0
    ? revision
    : undefined;
}





function isSettingsConflictError(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const candidate = error as { readonly name?: unknown; readonly code?: unknown };
  return (
    candidate.name === "SettingsConflictError" ||
    candidate.code === "SETTINGS_CONFLICT"
  );
}








export async function readSettings(
  ctx: AdapterContext,
): Promise<{ readonly routes: readonly ModelRoute[] } | undefined> {
  const row = readSubagentModelSelectionDescriptor(ctx);
  if (row === undefined) return undefined;
  const value = row.value;
  if (typeof value !== "object" || value === null) return undefined;
  const routes = (value as SubagentModelSelectionRow).allowedModels;
  if (!Array.isArray(routes) || routes.length === 0) return undefined;
  return { routes };
}








export function readSettingsPolicy(ctx: AdapterContext): {
  readonly present: boolean;
  readonly enabled: boolean;
  readonly allowedModels: readonly ModelRoute[];
} {
  const row = readSubagentModelSelectionDescriptor(ctx);
  if (row === undefined) {
    return { present: false, enabled: false, allowedModels: [] };
  }
  const value = row.value;
  if (typeof value !== "object" || value === null) {
    return { present: false, enabled: false, allowedModels: [] };
  }
  const record = value as SubagentModelSelectionRow;
  const checked = checkNativeAllowedModels(record.allowedModels ?? []);
  return {
    present: true,
    enabled: record.enabled === true,
    allowedModels: checked.ok ? checked.routes : [],
  };
}











export function subagentRuntimeReadsPolicyLive(ctx: AdapterContext): boolean {
  if (typeof ctx.get !== "function") return false;
  try {
    const service = ctx.get("subagentModelSelection");
    if (typeof service !== "object" || service === null) return false;
    return (
      typeof (service as { allowedRoutes?: unknown }).allowedRoutes === "function"
    );
  } catch {
    return false;
  }
}






export interface SubagentModelSelectionPayload {
  readonly enabled: boolean;
  readonly allowedModels: readonly ModelRoute[];
}


export const NEUTRAL_SUBAGENT_MODEL_SELECTION_SETTINGS: SubagentModelSelectionPayload =
  { enabled: false, allowedModels: [] };







function checkNativeAllowedModels(
  routes: readonly unknown[],
):
  | { readonly ok: true; readonly routes: readonly ModelRoute[] }
  | { readonly ok: false; readonly detail: string } {
  if (!Array.isArray(routes)) {
    return { ok: false, detail: "the route list is not an array" };
  }
  const seen = new Set<string>();
  const checked: ModelRoute[] = [];
  for (let index = 0; index < routes.length; index += 1) {
    const raw = routes[index];
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
      return { ok: false, detail: "route at index " + String(index) + " is not an object" };
    }
    const record = raw as Record<string, unknown>;
    const provider = typeof record.provider === "string" ? record.provider : "";
    const model = typeof record.model === "string" ? record.model : "";
    if (provider.length === 0 || model.length === 0) {
      return {
        ok: false,
        detail:
          "route at index " + String(index) +
          " is malformed (provider and model must be non-empty strings)",
      };
    }
    const key = provider + "\u0000" + model;
    if (seen.has(key)) {
      return {
        ok: false,
        detail: "route at index " + String(index) + " repeats " + provider + "/" + model,
      };
    }
    seen.add(key);
    checked.push({ provider, model });
  }
  return { ok: true, routes: checked };
}

function settingsErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}






async function writePayloadThroughService(
  settings: SettingsUpdateServiceLike,
  payload: SubagentModelSelectionPayload,
  revisionOf: () => number | undefined,
): Promise<number | undefined> {
  if (typeof payload.enabled !== "boolean") {
    throw new Error("the model-selection settings payload has no boolean enabled");
  }
  const checked = checkNativeAllowedModels(payload.allowedModels);
  if (!checked.ok) {
    throw new Error("the model route list is unusable: " + checked.detail);
  }
  if (payload.enabled && checked.routes.length === 0) {
    throw new Error(
      "the model route list is empty; DSH refuses an enabled allowlist with no routes",
    );
  }
  const patch = {
    enabled: payload.enabled,
    allowedModels: checked.routes.map((route) => ({
      provider: route.provider,
      model: route.model,
    })),
  };
  const attempt = async (): Promise<void> => {
    await settings.update(
      SUBAGENT_MODEL_SELECTION_SETTINGS_NAMESPACE,
      patch,
      revisionOf(),
    );
  };
  try {
    await attempt();
  } catch (error) {
    if (!isSettingsConflictError(error)) throw error;
    try {
      await attempt();
    } catch (retryError) {
      if (!isSettingsConflictError(retryError)) throw retryError;
      const revision = revisionOf();
      throw new Error(
        "the model-selection settings row kept changing while the model choice was being written (current revision " +
          (revision === undefined ? "unknown" : String(revision)) +
          "); nothing was written and the stored model-choice mode was left unchanged — re-read the settings and retry",
      );
    }
  }
  return revisionOf();
}






export type SubagentModelSelectionSnapshot =
  | { readonly status: "absent" }
  | {
      readonly status: "valid";
      readonly payload: SubagentModelSelectionPayload;
      readonly revision?: number;
    }
  | {
      readonly status: "invalid";
      readonly detail: string;
      readonly revision?: number;
    }
  | { readonly status: "unreadable"; readonly detail: string };

function usableRevision(revision: unknown): number | undefined {
  return typeof revision === "number" &&
    Number.isSafeInteger(revision) &&
    revision >= 0
    ? revision
    : undefined;
}


function revisionField(
  revision: number | undefined,
): { readonly revision?: number } {
  return revision === undefined ? {} : { revision };
}

function snapshotOfRow(
  row: SettingsDescriptorLike | undefined,
): SubagentModelSelectionSnapshot {
  if (row === undefined) return { status: "absent" };
  const revision = usableRevision(row.revision);
  const value = row.value;
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return {
      status: "invalid",
      detail: "the row value is not an object",
      ...revisionField(revision),
    };
  }
  const record = value as Record<string, unknown>;
  const enabledRaw = record.enabled;
  if (enabledRaw !== undefined && typeof enabledRaw !== "boolean") {
    return {
      status: "invalid",
      detail: "enabled is not a boolean",
      ...revisionField(revision),
    };
  }
  const routesRaw = record.allowedModels;
  if (routesRaw !== undefined && !Array.isArray(routesRaw)) {
    return {
      status: "invalid",
      detail: "allowedModels is not an array",
      ...revisionField(revision),
    };
  }
  const checked = checkNativeAllowedModels(routesRaw ?? []);
  if (!checked.ok) {
    return {
      status: "invalid",
      detail: checked.detail,
      ...revisionField(revision),
    };
  }
  const enabled = enabledRaw === true;
  if (enabled && checked.routes.length === 0) {
    return {
      status: "invalid",
      detail: "enabled with an empty allowlist",
      ...revisionField(revision),
    };
  }
  return {
    status: "valid",
    payload: { enabled, allowedModels: checked.routes },
    ...revisionField(revision),
  };
}

function snapshotOfService(
  service: SettingsDescribeServiceLike | undefined,
): SubagentModelSelectionSnapshot {
  if (service === undefined) {
    return {
      status: "unreadable",
      detail:
        'the DSH settings service is not mounted (ctx.get("settings") has no describe method)',
    };
  }
  try {
    const rows = service.describe();
    if (!Array.isArray(rows)) {
      return {
        status: "unreadable",
        detail: "the settings describe() view is not a row array",
      };
    }
    return snapshotOfRow(
      rows.find(
        (row) => row?.ns === SUBAGENT_MODEL_SELECTION_SETTINGS_NAMESPACE,
      ),
    );
  } catch (error) {
    return {
      status: "unreadable",
      detail: "the settings describe() probe threw: " + settingsErrorMessage(error),
    };
  }
}


















export function readSubagentModelSelectionPatchRow(
  text: string,
): SubagentModelSelectionSnapshot {
  const documents: PatchItem[] = [];
  let current: { readonly header: string; readonly body: string[] } | undefined;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = stripYamlComment(rawLine);
    if (line.trim().length === 0) continue;
    const lead = patchLine(line);
    if (lead.indent === 0 && (lead.text === "---" || lead.text === "...")) {
      return unreadablePatchRow("the patch file holds more than one YAML document");
    }
    if (lead.indent === 0 && lead.text.startsWith("-") &&
        (lead.text.length === 1 || lead.text[1] === " ")) {
      if (current !== undefined) documents.push(current);
      current = { header: lead.text, body: [] };
      continue;
    }
    if (current === undefined) {
      
      if (documents.length === 0 && lead.indent === 0 && lead.text === "[]") {
        return { status: "absent" };
      }
      return unreadablePatchRow(
        "the patch file is not a top-level row sequence (found " + JSON.stringify(lead.text) + ")",
      );
    }
    current.body.push(line);
  }
  if (current !== undefined) documents.push(current);

  const matches: PatchItem[] = [];
  for (const item of documents) {
    const id = patchItemId(item);
    if (id === undefined) continue;
    if (id.kind === "unreadable") return { status: "unreadable", detail: id.detail };
    if (id.value === SUBAGENT_MODEL_SELECTION_SETTINGS_NAMESPACE) matches.push(item);
  }
  if (matches.length === 0) {
    
    
    
    
    if (text.includes(SUBAGENT_MODEL_SELECTION_SETTINGS_NAMESPACE)) {
      return unreadablePatchRow(
        "the namespace appears in the patch file but not as one readable top-level row",
      );
    }
    return { status: "absent" };
  }
  if (matches.length > 1) {
    return unreadablePatchRow(
      "the patch file holds more than one row with id " +
        SUBAGENT_MODEL_SELECTION_SETTINGS_NAMESPACE,
    );
  }
  const item = matches[0];
  if (item === undefined) return { status: "absent" };
  return patchItemRow(item);
}

type ParsedScalar =
  | { readonly ok: true; readonly value: string }
  | { readonly ok: false; readonly detail: string };

interface PatchItem {
  readonly header: string;
  readonly body: readonly string[];
}

interface PatchLine {
  readonly indent: number;
  readonly text: string;
}

interface PatchField {
  readonly inline: string;
  
  readonly block: readonly PatchLine[];
}

function unreadablePatchRow(detail: string): SubagentModelSelectionSnapshot {
  return { status: "unreadable", detail: "the profile patch row is unreadable: " + detail };
}

function patchLine(raw: string): PatchLine {
  const trimmed = raw.trimStart();
  return { indent: raw.length - trimmed.length, text: trimmed };
}


function stripYamlComment(raw: string): string {
  let quote: "'" | '"' | undefined;
  for (let index = 0; index < raw.length; index += 1) {
    const char = raw[index];
    if (quote !== undefined) {
      if (quote === '"' && char === "\\") {
        index += 1;
      } else if (char === quote) {
        quote = undefined;
      }
      continue;
    }
    if (char === "'" || char === '"') {
      quote = char;
      continue;
    }
    if (char === "#" && (index === 0 || raw[index - 1] === " " || raw[index - 1] === "\t")) {
      return raw.slice(0, index);
    }
  }
  return raw;
}


function parsedScalar(raw: string): ParsedScalar {
  const value = raw.trim();
  if (value.length === 0) return { ok: false, detail: "the value is empty" };
  if (value.startsWith('"')) {
    if (value.length < 2 || !value.endsWith('"')) {
      return { ok: false, detail: "the double-quoted value is not terminated" };
    }
    try {
      const decoded: unknown = JSON.parse(value);
      if (typeof decoded !== "string") {
        return { ok: false, detail: "the double-quoted value is not a string" };
      }
      return { ok: true, value: decoded };
    } catch {
      return { ok: false, detail: "the double-quoted value is not valid JSON escaping" };
    }
  }
  if (value.startsWith("'")) {
    if (value.length < 2 || !value.endsWith("'")) {
      return { ok: false, detail: "the single-quoted value is not terminated" };
    }
    return { ok: true, value: value.slice(1, -1).replace(/''/g, "'") };
  }
  if (/^[\[\]{}&*!|>%@`]/.test(value)) {
    return { ok: false, detail: "flow collections, anchors and block scalars are not read" };
  }
  return { ok: true, value };
}


function patchItemLines(item: PatchItem): PatchLine[] {
  const lines: PatchLine[] = [];
  const header = item.header.slice(1).trim();
  if (header.length > 0) {
    lines.push({ indent: 2, text: header });
  }
  for (const raw of item.body) {
    lines.push(patchLine(raw));
  }
  return lines;
}

function fieldIndices(lines: readonly PatchLine[], indent: number, key: string): number[] {
  const indices: number[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (line === undefined || line.indent !== indent) continue;
    if (line.text === key + ":" || line.text.startsWith(key + ": ")) {
      indices.push(index);
    }
  }
  return indices;
}

function fieldValue(lines: readonly PatchLine[], index: number, key: string): PatchField {
  const line = lines[index];
  const inline = line === undefined ? "" : line.text.slice(key.length + 1).trim();
  const block: PatchLine[] = [];
  for (let next = index + 1; next < lines.length; next += 1) {
    const candidate = lines[next];
    if (candidate === undefined || candidate.indent <= (line?.indent ?? 0)) break;
    block.push(candidate);
  }
  return { inline, block };
}

function patchItemId(
  item: PatchItem,
): { readonly kind: "value"; readonly value: string } | { readonly kind: "unreadable"; readonly detail: string } | undefined {
  const lines = patchItemLines(item);
  const indices = fieldIndices(lines, 2, "id");
  if (indices.length === 0) return undefined;
  if (indices.length > 1) {
    return { kind: "unreadable", detail: "the patch row repeats its id field" };
  }
  const index = indices[0];
  if (index === undefined) return undefined;
  const field = fieldValue(lines, index, "id");
  if (field.inline.length === 0) {
    return { kind: "unreadable", detail: "the patch row has an empty id" };
  }
  const parsed = parsedScalar(field.inline);
  return parsed.ok
    ? { kind: "value", value: parsed.value }
    : { kind: "unreadable", detail: "the patch row id is not a plain scalar (" + parsed.detail + ")" };
}

function patchItemRow(item: PatchItem): SubagentModelSelectionSnapshot {
  const lines = patchItemLines(item);
  const configIndices = fieldIndices(lines, 2, "config");
  if (configIndices.length === 0) {
    return unreadablePatchRow("the row has no config mapping");
  }
  if (configIndices.length > 1) {
    return unreadablePatchRow("the row repeats its config field");
  }
  const configIndex = configIndices[0];
  if (configIndex === undefined) return unreadablePatchRow("the row has no config mapping");
  const configField = fieldValue(lines, configIndex, "config");
  if (configField.inline.length > 0) {
    return unreadablePatchRow("the row's config is not a block mapping");
  }

  const config = configField.block;
  const enabledIndices = fieldIndices(config, 4, "enabled");
  const routesIndices = fieldIndices(config, 4, "allowedModels");
  if (enabledIndices.length > 1) return unreadablePatchRow("the row repeats enabled");
  if (routesIndices.length > 1) return unreadablePatchRow("the row repeats allowedModels");

  const value: Record<string, unknown> = {};
  const enabledIndex = enabledIndices[0];
  if (enabledIndex !== undefined) {
    const field = fieldValue(config, enabledIndex, "enabled");
    if (field.inline === "true") {
      value.enabled = true;
    } else if (field.inline === "false") {
      value.enabled = false;
    } else if (field.inline.length === 0) {
      value.enabled = null;
    } else {
      const parsed = parsedScalar(field.inline);
      value.enabled = parsed.ok ? parsed.value : null;
    }
  }

  const routesIndex = routesIndices[0];
  if (routesIndex !== undefined) {
    const field = fieldValue(config, routesIndex, "allowedModels");
    if (field.inline === "[]") {
      value.allowedModels = [];
    } else if (field.inline.length > 0) {
      return unreadablePatchRow("the row's allowedModels is not a block sequence or []");
    } else {
      const routes: Record<string, unknown>[] = [];
      let route: Record<string, unknown> | undefined;
      for (const line of field.block) {
        if (line.indent === 6 && line.text.startsWith("-") &&
            (line.text.length === 1 || line.text[1] === " ")) {
          route = {};
          routes.push(route);
          const rest = line.text.slice(1).trim();
          if (rest.length > 0) {
            const separator = rest.indexOf(":");
            if (separator <= 0) return unreadablePatchRow("an allowedModels item is not a mapping");
            const parsed = parsedScalar(rest.slice(separator + 1));
            if (!parsed.ok) return unreadablePatchRow("an allowedModels item is not a plain scalar");
            route[rest.slice(0, separator).trim()] = parsed.value;
          }
          continue;
        }
        if (line.indent < 8) return unreadablePatchRow("an allowedModels item has an unexpected shape");
        if (route === undefined) return unreadablePatchRow("an allowedModels item does not start with '-'");
        const separator = line.text.indexOf(":");
        if (separator <= 0) return unreadablePatchRow("an allowedModels field is not a mapping entry");
        const parsed = parsedScalar(line.text.slice(separator + 1));
        if (!parsed.ok) return unreadablePatchRow("an allowedModels field is not a plain scalar");
        route[line.text.slice(0, separator).trim()] = parsed.value;
      }
      value.allowedModels = routes;
    }
  }
  return snapshotOfRow({ ns: SUBAGENT_MODEL_SELECTION_SETTINGS_NAMESPACE, value });
}

function revisionOfService(
  service: SettingsDescribeServiceLike | undefined,
): number | undefined {
  if (service === undefined) return undefined;
  try {
    const rows = service.describe();
    if (!Array.isArray(rows)) return undefined;
    return usableRevision(
      rows.find(
        (row) => row?.ns === SUBAGENT_MODEL_SELECTION_SETTINGS_NAMESPACE,
      )?.revision,
    );
  } catch {
    return undefined;
  }
}







export interface SubagentModelSelectionSettingsSeam {
  
  inspect(): SubagentModelSelectionSnapshot;
  



  inspectDurable(): SubagentModelSelectionSnapshot;
  
  write(payload: SubagentModelSelectionPayload): Promise<number | undefined>;
}


export interface SubagentModelSelectionSeamOptions {
  
  readonly patchPath?: string;
}

export function createSubagentModelSelectionSettingsSeam(
  ctx: AdapterContext,
  options: SubagentModelSelectionSeamOptions = {},
): SubagentModelSelectionSettingsSeam {
  let describeService: SettingsDescribeServiceLike | undefined;
  let updateService: SettingsUpdateServiceLike | undefined;
  const describe = (): SettingsDescribeServiceLike | undefined => {
    if (describeService === undefined) {
      describeService = readSettingsDescribeService(ctx);
    }
    return describeService;
  };
  const update = (): SettingsUpdateServiceLike | undefined => {
    if (updateService === undefined) {
      updateService = readSettingsUpdateService(ctx);
    }
    return updateService;
  };
  return {
    inspect: () => snapshotOfService(describe()),
    inspectDurable() {
      if (options.patchPath === undefined) {
        return {
          status: "unreadable",
          detail:
            "the active profile patch path was not captured while the profile context was live",
        };
      }
      try {
        return readSubagentModelSelectionPatchRow(
          readFileSync(options.patchPath, "utf8"),
        );
      } catch (error) {
        return {
          status: "unreadable",
          detail: "the profile patch could not be read: " + settingsErrorMessage(error),
        };
      }
    },
    async write(payload) {
      const settings = update();
      if (settings === undefined) {
        throw new ModelChoiceSettingsUnavailableError(
          'the DSH settings service is not mounted (ctx.get("settings") has no update method)',
        );
      }
      return writePayloadThroughService(
        settings,
        payload,
        () => revisionOfService(describe()),
      );
    },
  };
}


export type SubagentModelSelectionBootRow = Exclude<
  SubagentModelSelectionSnapshot,
  { readonly status: "unreadable" }
>;


export interface SubagentModelSelectionLastWritten {
  readonly payload: SubagentModelSelectionPayload;
  readonly revision?: number;
}

export type SubagentModelSelectionRestoreOutcome =
  | { readonly kind: "left-absent" }
  | { readonly kind: "left-unreadable"; readonly detail: string }
  | { readonly kind: "left-external-edit"; readonly detail: string }
  | { readonly kind: "left-no-writes" }
  | {
      readonly kind: "restored-boot";
      readonly payload: SubagentModelSelectionPayload;
      readonly revision?: number;
    }
  | { readonly kind: "restored-neutral"; readonly revision?: number }
  | {
      readonly kind: "healed-invalid";
      readonly detail: string;
      readonly revision?: number;
    }
  | {
      readonly kind: "write-failed";
      readonly attempted: "boot" | "neutral";
      readonly error: string;
    }
  | {
      readonly kind: "write-timeout";
      readonly attempted: "boot" | "neutral";
      readonly timeoutMs: number;
    };

function payloadsEqual(
  left: SubagentModelSelectionPayload,
  right: SubagentModelSelectionPayload,
): boolean {
  if (left.enabled !== right.enabled) return false;
  if (left.allowedModels.length !== right.allowedModels.length) return false;
  return left.allowedModels.every((route, index) => {
    const other = right.allowedModels[index];
    return (
      other !== undefined &&
      route.provider === other.provider &&
      route.model === other.model
    );
  });
}


function describeDurableState(row: SubagentModelSelectionSnapshot): string {
  switch (row.status) {
    case "absent":
      return "is absent";
    case "valid":
      return "holds " + describeRow(row);
    case "invalid":
      return "is invalid (" + row.detail + ")";
    case "unreadable":
      return "could not be re-read (" + row.detail + ")";
  }
}

function describeRow(row: SubagentModelSelectionSnapshot): string {
  switch (row.status) {
    case "absent":
      return "absent";
    case "valid":
      return (
        "enabled=" + String(row.payload.enabled) + ", " +
        String(row.payload.allowedModels.length) + " allowed route(s)"
      );
    case "invalid":
      return "invalid: " + row.detail;
    case "unreadable":
      return "unreadable: " + row.detail;
  }
}






export const RESTORE_WRITE_TIMEOUT_MS = 5000;


export interface SubagentModelSelectionRestoreOptions {
  readonly writeTimeoutMs?: number;
  







  readonly inspectDurable?: () => SubagentModelSelectionSnapshot;
}

class RestoreWriteTimeoutError extends Error {
  constructor(timeoutMs: number) {
    super(
      "the restore write did not finish within " + String(timeoutMs) + "ms",
    );
    this.name = "RestoreWriteTimeoutError";
  }
}


function durableSnapshot(
  inspectDurable: (() => SubagentModelSelectionSnapshot) | undefined,
): SubagentModelSelectionSnapshot {
  if (inspectDurable === undefined) {
    return {
      status: "unreadable",
      detail: "no durable profile patch reader was supplied for the restore write",
    };
  }
  try {
    return inspectDurable();
  } catch (error) {
    return {
      status: "unreadable",
      detail: "the durable profile patch read threw: " + settingsErrorMessage(error),
    };
  }
}

type RestoreWriteResult =
  | { readonly ok: true; readonly revision?: number }
  | {
      readonly ok: false;
      readonly error: string;
      readonly timedOut: boolean;
    };






async function writeRestorePayload(
  seam: Pick<SubagentModelSelectionSettingsSeam, "write">,
  payload: SubagentModelSelectionPayload,
  timeoutMs: number,
): Promise<RestoreWriteResult> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(
      () => reject(new RestoreWriteTimeoutError(timeoutMs)),
      timeoutMs,
    );
  });
  try {
    const revision = await Promise.race([seam.write(payload), timeout]);
    return { ok: true, ...revisionField(revision) };
  } catch (error) {
    return {
      ok: false,
      error: settingsErrorMessage(error),
      timedOut: error instanceof RestoreWriteTimeoutError,
    };
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

function restoreRecoveryText(): string {
  return (
    "Recovery: set " +
    SUBAGENT_MODEL_SELECTION_SETTINGS_NAMESPACE +
    " to " +
    JSON.stringify(NEUTRAL_SUBAGENT_MODEL_SELECTION_SETTINGS) +
    " in the settings page (or remove that entry)."
  );
}







async function correctLateRestoreWrite(
  seam: Pick<SubagentModelSelectionSettingsSeam, "inspect" | "write">,
  target: SubagentModelSelectionPayload,
  writeTimeoutMs: number,
  warn: (message: string) => void,
): Promise<{ readonly revision?: number }> {
  const read = (): SubagentModelSelectionSnapshot => {
    try {
      return seam.inspect();
    } catch (error) {
      return { status: "unreadable", detail: settingsErrorMessage(error) };
    }
  };
  const first = read();
  if (first.status === "valid" && payloadsEqual(first.payload, target)) {
    return {};
  }
  if (first.status === "unreadable") {
    warn(
      "model-choice settings restore: the DSH settings row " +
        SUBAGENT_MODEL_SELECTION_SETTINGS_NAMESPACE +
        " could not be re-read after restore (" +
        first.detail +
        "); a late write could not be checked.",
    );
    return {};
  }
  const landed = describeRow(first);
  const rewrite = await writeRestorePayload(seam, target, writeTimeoutMs);
  if (!rewrite.ok) {
    warn(
      "model-choice settings restore: a late settings write landed after restore (" +
        landed +
        ") but the one correction write failed (" +
        rewrite.error +
        ")" +
        (rewrite.timedOut
          ? " — timed out after " + String(writeTimeoutMs) + "ms"
          : "") +
        "; the DSH settings row " +
        SUBAGENT_MODEL_SELECTION_SETTINGS_NAMESPACE +
        " was left as it is.",
    );
    return {};
  }
  warn(
    "model-choice settings restore: a late settings write landed after restore (" +
      landed +
      "); the DSH settings row " +
      SUBAGENT_MODEL_SELECTION_SETTINGS_NAMESPACE +
      " was rewritten once to the restored value " +
      JSON.stringify(target) +
      ".",
  );
  const again = read();
  if (again.status === "valid" && payloadsEqual(again.payload, target)) {
    return { ...revisionField(rewrite.revision) };
  }
  const residual =
    again.status === "unreadable" ? "unreadable: " + again.detail : describeRow(again);
  warn(
    "model-choice settings restore: a late settings write still landed after one correction (" +
      residual +
      "); the DSH settings row " +
      SUBAGENT_MODEL_SELECTION_SETTINGS_NAMESPACE +
      " may not match the restored value; no further write was attempted.",
  );
  return { ...revisionField(rewrite.revision) };
}























export async function restoreSubagentModelSelectionSettings(
  seam: Pick<SubagentModelSelectionSettingsSeam, "inspect" | "write">,
  boot: SubagentModelSelectionBootRow | undefined,
  lastWritten: SubagentModelSelectionLastWritten | undefined,
  warn: (message: string) => void,
  options: SubagentModelSelectionRestoreOptions = {},
): Promise<SubagentModelSelectionRestoreOutcome> {
  const requestedTimeout = options.writeTimeoutMs;
  const writeTimeoutMs =
    typeof requestedTimeout === "number" &&
    Number.isFinite(requestedTimeout) &&
    requestedTimeout > 0
      ? requestedTimeout
      : RESTORE_WRITE_TIMEOUT_MS;
  let row: SubagentModelSelectionSnapshot;
  try {
    row = seam.inspect();
  } catch (error) {
    row = { status: "unreadable", detail: settingsErrorMessage(error) };
  }
  if (row.status === "unreadable") {
    
    
    
    if (boot !== undefined || lastWritten !== undefined) {
      warn(
        "model-choice settings restore: the DSH settings row " +
          SUBAGENT_MODEL_SELECTION_SETTINGS_NAMESPACE +
          " could not be read (" +
          row.detail +
          "); it was left untouched.",
      );
    }
    return { kind: "left-unreadable", detail: row.detail };
  }
  if (row.status === "absent") return { kind: "left-absent" };
  if (row.status === "invalid") {
    
    
    
    const heal = await writeRestorePayload(
      seam,
      NEUTRAL_SUBAGENT_MODEL_SELECTION_SETTINGS,
      writeTimeoutMs,
    );
    if (heal.ok) {
      warn(
        "model-choice settings restore: the DSH settings row " +
          SUBAGENT_MODEL_SELECTION_SETTINGS_NAMESPACE +
          " is invalid (" +
          row.detail +
          ") and native DSH refuses explicit selection on that row until it is healed; it was healed to the neutral payload " +
          JSON.stringify(NEUTRAL_SUBAGENT_MODEL_SELECTION_SETTINGS) +
          ".",
      );
      const late = await correctLateRestoreWrite(
        seam,
        NEUTRAL_SUBAGENT_MODEL_SELECTION_SETTINGS,
        writeTimeoutMs,
        warn,
      );
      return {
        kind: "healed-invalid",
        detail: row.detail,
        ...revisionField(late.revision ?? heal.revision),
      };
    }
    warn(
      "model-choice settings restore: the invalid DSH settings row " +
        SUBAGENT_MODEL_SELECTION_SETTINGS_NAMESPACE +
        " could not be healed to neutral (" +
        heal.error +
        ")" +
        (heal.timedOut
          ? " — the bounded restore write timed out after " +
            String(writeTimeoutMs) +
            "ms"
          : "") +
        "; explicit selection and model-discovery calls keep failing with INVALID_MODEL_SELECTION_SETTINGS until it is repaired. " +
        restoreRecoveryText(),
    );
    return heal.timedOut
      ? { kind: "write-timeout", attempted: "neutral", timeoutMs: writeTimeoutMs }
      : { kind: "write-failed", attempted: "neutral", error: heal.error };
  }
  if (lastWritten === undefined) {
    return { kind: "left-no-writes" };
  }
  if (!payloadsEqual(row.payload, lastWritten.payload)) {
    const detail = describeRow(row);
    warn(
      "model-choice settings restore: the DSH settings row " +
        SUBAGENT_MODEL_SELECTION_SETTINGS_NAMESPACE +
        " changed after the plugin's last write (" +
        detail +
        "); it was left untouched.",
    );
    return { kind: "left-external-edit", detail };
  }
  const restoreBoot = boot !== undefined && boot.status === "valid";
  const attempted: "boot" | "neutral" = restoreBoot ? "boot" : "neutral";
  const target = restoreBoot
    ? boot.payload
    : NEUTRAL_SUBAGENT_MODEL_SELECTION_SETTINGS;
  const write = await writeRestorePayload(seam, target, writeTimeoutMs);
  if (write.ok) {
    
    
    const late = await correctLateRestoreWrite(
      seam,
      target,
      writeTimeoutMs,
      warn,
    );
    const revision = late.revision ?? write.revision;
    return restoreBoot
      ? { kind: "restored-boot", payload: target, ...revisionField(revision) }
      : { kind: "restored-neutral", ...revisionField(revision) };
  }
  
  
  
  
  
  
  const durable = durableSnapshot(options.inspectDurable);
  if (durable.status === "valid" && payloadsEqual(durable.payload, target)) {
    
    
    
    return restoreBoot
      ? { kind: "restored-boot", payload: target }
      : { kind: "restored-neutral" };
  }
  if (durable.status === "absent") return { kind: "left-absent" };
  if (durable.status === "invalid") {
    warn(
      "model-choice settings restore: the DSH settings row " +
        SUBAGENT_MODEL_SELECTION_SETTINGS_NAMESPACE +
        " is invalid (" +
        durable.detail +
        ") after the restore write " +
        (write.timedOut
          ? "timed out after " + String(writeTimeoutMs) + "ms"
          : "failed (" + write.error + ")") +
        "; native DSH throws on that row at top-level session creation. " +
        restoreRecoveryText(),
    );
    return write.timedOut
      ? { kind: "write-timeout", attempted, timeoutMs: writeTimeoutMs }
      : { kind: "write-failed", attempted, error: write.error };
  }
  if (write.timedOut) {
    warn(
      "model-choice settings restore: writing the DSH settings row " +
        SUBAGENT_MODEL_SELECTION_SETTINGS_NAMESPACE +
        " did not finish within " +
        String(writeTimeoutMs) +
        "ms (the bounded restore write); the durable row " +
        describeDurableState(durable) +
        " and may still grant the stale allowlist. " +
        restoreRecoveryText(),
    );
    return { kind: "write-timeout", attempted, timeoutMs: writeTimeoutMs };
  }
  warn(
    "model-choice settings restore: writing the DSH settings row " +
      SUBAGENT_MODEL_SELECTION_SETTINGS_NAMESPACE +
      " failed after one conflict retry (" +
      write.error +
      "); the durable row " +
      describeDurableState(durable) +
      " and may still grant the stale allowlist. " +
      restoreRecoveryText(),
  );
  return { kind: "write-failed", attempted, error: write.error };
}
