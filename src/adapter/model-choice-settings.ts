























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
  
  write(payload: SubagentModelSelectionPayload): Promise<number | undefined>;
}

export function createSubagentModelSelectionSettingsSeam(
  ctx: AdapterContext,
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
}

class RestoreWriteTimeoutError extends Error {
  constructor(timeoutMs: number) {
    super(
      "the restore write did not finish within " + String(timeoutMs) + "ms",
    );
    this.name = "RestoreWriteTimeoutError";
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
          ") and native DSH throws on that row at top-level session creation; it was healed to the neutral payload " +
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
        "; new top-level sessions may still throw until it is repaired. " +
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
  if (write.timedOut) {
    warn(
      "model-choice settings restore: writing the DSH settings row " +
        SUBAGENT_MODEL_SELECTION_SETTINGS_NAMESPACE +
        " did not finish within " +
        String(writeTimeoutMs) +
        "ms (the bounded restore write); the row may still grant the stale allowlist. " +
        restoreRecoveryText(),
    );
    return { kind: "write-timeout", attempted, timeoutMs: writeTimeoutMs };
  }
  warn(
    "model-choice settings restore: writing the DSH settings row " +
      SUBAGENT_MODEL_SELECTION_SETTINGS_NAMESPACE +
      " failed after one conflict retry (" +
      write.error +
      "); the row may still grant the stale allowlist. " +
      restoreRecoveryText(),
  );
  return { kind: "write-failed", attempted, error: write.error };
}
