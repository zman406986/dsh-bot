












export const SETTINGS_NAMESPACE = "multitask-dispatcher";


export interface SettingsSectionHooksLike<T> {
  setSource?: (current: () => T) => void;
  onChange?: () => void;
  validate?: (value: T) => void;
}


export interface SettingsProviderLike {
  installSection(
    owner: unknown,
    ns: string,
    schema: unknown,
    entry: unknown,
    hooks: SettingsSectionHooksLike<unknown>,
  ): void;
}


export interface SettingsAwareContext {
  settings?: SettingsProviderLike;
}












export function installMultitaskSettingsSection(
  ctx: SettingsAwareContext,
  schema: unknown,
  config: unknown,
): void {
  const settings = ctx.settings;
  if (settings === undefined) return;
  settings.installSection(ctx, SETTINGS_NAMESPACE, schema, config, {
    setSource: () => {
      
    },
    onChange: () => {
      
    },
  });
}
