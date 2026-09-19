
















































export const SETTINGS_NAMESPACE = "multitask-dispatcher";










export interface SettingsOwnerScopeLike {
  get?(): unknown;
  watch?(onChange: (value: unknown) => void): () => void;
  update?(value: unknown): unknown;
  replace?(value: unknown): unknown;
}


export interface SettingsSectionInstallOptions {
  




  readonly onScope?: (scope: SettingsOwnerScopeLike) => void;
}


export interface SettingsProviderLike {
  





  register(
    ns: string,
    schema: unknown,
    options?: { base?: unknown; applies?: string },
  ): SettingsOwnerScopeLike;
}


export interface SettingsAwareContext {
  settings?: SettingsProviderLike;
}





export interface SettingsInjectContext {
  inject(
    services: readonly string[],
    callback: (child: SettingsAwareContext) => void,
  ): unknown;
}


















export function installMultitaskSettingsSection(
  ctx: SettingsInjectContext,
  schema: unknown,
  config: unknown,
  options?: SettingsSectionInstallOptions,
): void {
  ctx.inject(["settings"], (settingsCtx) => {
    const settings = settingsCtx.settings;
    if (settings === undefined) return;
    const scope = settings.register(SETTINGS_NAMESPACE, schema, {
      base: config,
    });
    if (scope !== undefined && options?.onScope !== undefined) {
      options.onScope(scope);
    }
  });
}
