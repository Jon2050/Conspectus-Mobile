// Runs a restore and reports its result as a toast, because the restore rebuilds the open view.
import { get } from 'svelte/store';
import { appToastStore } from '@shared';
import type { SettingsBackupController } from './settingsBackupController';

export const restoreSettingsWithFeedback = async (
  controller: SettingsBackupController,
  translate: (key: string) => string,
): Promise<void> => {
  const isRestored = await controller.restore();
  const { failure } = get(controller);
  if (isRestored) {
    appToastStore.show(translate('settings.backup.restored'), 'success');
  } else if (failure !== null) {
    appToastStore.show(translate(`settings.backup.failure.${failure}`), 'error');
  }
};
