

















export const SETTINGS_NAMESPACE = "multitask-dispatcher";


export interface SettingsSectionHooksLike<T> {
  setSource?: (current: () => T) => void;
  onChange?: () => void;
  validate?: (value: T) => void;
}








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
  installSection(
    owner: unknown,
    ns: string,
    schema: unknown,
    entry: unknown,
    hooks: SettingsSectionHooksLike<unknown>,
  ): SettingsOwnerScopeLike | void;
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
    const scope = settings.installSection(ctx, SETTINGS_NAMESPACE, schema, config, {
      setSource: () => {
        
      },
      onChange: () => {
        
      },
    });
    if (scope !== undefined && options?.onScope !== undefined) {
      options.onScope(scope);
    }
  });
}
