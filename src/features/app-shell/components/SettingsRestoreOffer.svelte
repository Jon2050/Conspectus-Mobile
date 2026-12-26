<!-- Offers the settings backup found in OneDrive on an installation without settings. -->
<script lang="ts">
  import { _ } from 'svelte-i18n';
  import type { SettingsBackupController } from '../settingsBackup/settingsBackupController';
  import { restoreSettingsWithFeedback } from '../settingsBackup/settingsRestoreFeedback';

  let { controller }: { controller: SettingsBackupController } = $props();
  const isRestoring = $derived($controller.operation === 'restoring');
</script>

{#if $controller.restoreIsOffered}
  <section class="file-recovery" role="status" data-testid="settings-restore-offer">
    <div>
      <h2>{$_('settings.backup.offerTitle')}</h2>
      <p>{$_('settings.backup.offerDescription')}</p>
    </div>
    <div class="pending-transfer-sync__actions">
      <button
        type="button"
        class="app-button app-button--secondary"
        data-testid="settings-restore-decline"
        disabled={isRestoring}
        onclick={() => controller.declineRestore()}
      >
        {$_('settings.backup.decline')}
      </button>
      <button
        type="button"
        class="app-button app-button--primary"
        data-testid="settings-restore-accept"
        aria-busy={isRestoring}
        disabled={isRestoring}
        onclick={() => void restoreSettingsWithFeedback(controller, $_)}
      >
        {isRestoring ? $_('settings.backup.status.restoring') : $_('settings.backup.restore')}
      </button>
    </div>
  </section>
{/if}
