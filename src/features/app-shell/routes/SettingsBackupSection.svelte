<!-- Shows the state of the settings backup in OneDrive and lets the user run or restore it. -->
<script lang="ts">
  import { _ } from 'svelte-i18n';
  import { SETTINGS_BACKUP_PATH } from '../settingsBackup/settingsBackupDocument';
  import type { SettingsBackupController } from '../settingsBackup/settingsBackupController';
  import { restoreSettingsWithFeedback } from '../settingsBackup/settingsRestoreFeedback';
  import { formatSettingsTimestampUtc } from './settingsInformation';

  let { controller }: { controller: SettingsBackupController } = $props();
  let dialogElement = $state<HTMLDialogElement | null>(null);

  const isBusy = $derived($controller.operation !== 'idle');

  const confirmRestore = (): void => {
    dialogElement?.close();
    void restoreSettingsWithFeedback(controller, $_);
  };
</script>

<p class="settings-screen__help">
  {$_('settings.backup.description', { values: { path: SETTINGS_BACKUP_PATH } })}
</p>
<p class="settings-screen__help">{$_('settings.backup.keyNotice')}</p>

<dl class="settings-screen__binding-summary">
  <div>
    <dt>{$_('settings.backup.lastBackup')}</dt>
    <dd data-testid="settings-last-backup">
      {$controller.lastBackupAtIso === null
        ? $_('settings.backup.none')
        : formatSettingsTimestampUtc($controller.lastBackupAtIso)}
    </dd>
  </div>
</dl>

{#if isBusy || $controller.failure !== null}
  <div
    class={isBusy ? 'settings-screen__sync-status' : 'settings-screen__binding-error'}
    role="status"
    data-testid="settings-backup-status"
  >
    {isBusy
      ? $_(`settings.backup.status.${$controller.operation}`)
      : $_(`settings.backup.failure.${$controller.failure}`)}
  </div>
{/if}

<div class="settings-screen__actions">
  <button
    class="app-button app-button--primary"
    type="button"
    data-testid="settings-backup-now"
    disabled={isBusy}
    onclick={() => void controller.backUpNow()}
  >
    {$_('settings.backup.backUpNow')}
  </button>
  <button
    class="app-button app-button--secondary"
    type="button"
    data-testid="settings-backup-restore"
    disabled={isBusy}
    onclick={() => dialogElement?.showModal()}
  >
    {$_('settings.backup.restore')}
  </button>
</div>

<dialog
  bind:this={dialogElement}
  class="settings-screen__confirmation"
  aria-labelledby="settings-restore-title"
  data-testid="settings-restore-confirmation"
>
  <h4 id="settings-restore-title">{$_('settings.backup.confirmTitle')}</h4>
  <p>{$_('settings.backup.confirmDescription')}</p>
  <div class="settings-screen__actions">
    <button
      class="app-button app-button--secondary"
      type="button"
      onclick={() => dialogElement?.close()}
    >
      {$_('settings.reset.cancel')}
    </button>
    <button
      class="app-button app-button--primary"
      type="button"
      data-testid="settings-restore-confirm"
      onclick={confirmRestore}
    >
      {$_('settings.backup.restore')}
    </button>
  </div>
</dialog>
