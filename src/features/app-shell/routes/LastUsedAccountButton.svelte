<!-- Renders a one-tap quick-select button for the last committed account on a transfer field. -->
<script lang="ts">
  import { _ } from 'svelte-i18n';
  import {
    formatLocalizedAccountName,
    type AddTransferAccountOption,
  } from '../../transfers/addTransferFormState';

  let {
    account,
    idPrefix,
    rowTestId,
    buttonTestId,
    disabled,
    onSelect,
  }: {
    account: AddTransferAccountOption;
    idPrefix: string;
    rowTestId: string;
    buttonTestId: string;
    disabled: boolean;
    onSelect: (accountId: number) => void;
  } = $props();
</script>

<div class="add-transfer-form__last-used" data-testid={rowTestId}>
  <span id={`${idPrefix}-label`} class="add-transfer-form__last-used-label">
    {$_('addTransfer.lastUsedLabel')}
  </span>
  <button
    type="button"
    class="add-transfer-form__last-used-button"
    data-testid={buttonTestId}
    aria-labelledby={`${idPrefix}-label ${idPrefix}-name`}
    {disabled}
    onclick={() => onSelect(account.accountId)}
  >
    <span id={`${idPrefix}-name`} class="add-transfer-form__last-used-name">
      {formatLocalizedAccountName(account, $_)}
    </span>
  </button>
</div>
