<!-- Shows what was understood above the filled form and names what is still missing. -->
<script lang="ts">
  import { _ } from 'svelte-i18n';
  import type { AddTransferFieldKey } from '../../transfers/addTransferValidation';
  import ActionIcon from '../components/ActionIcon.svelte';

  let {
    text,
    missingFields,
    disabled,
    onEdit,
    onRepeat,
  }: {
    text: string;
    missingFields: readonly AddTransferFieldKey[];
    disabled: boolean;
    onEdit: () => void;
    onRepeat: () => void;
  } = $props();

  const LABEL_KEYS: Record<AddTransferFieldKey, string> = {
    date: 'addTransfer.date',
    name: 'addTransfer.name',
    amount: 'addTransfer.amount',
    fromAccountId: 'addTransfer.fromAccount',
    toAccountId: 'addTransfer.toAccount',
  };
</script>

<section class="dictated-text" data-testid="dictated-text">
  <button
    type="button"
    class="dictated-text__quote"
    data-testid="dictated-text-edit"
    title={$_('addTransfer.dictation.editText')}
    {disabled}
    onclick={onEdit}
  >
    „{text}“
  </button>
  <button
    type="button"
    class="dictated-text__repeat"
    data-testid="dictated-text-repeat"
    aria-label={$_('addTransfer.dictation.repeat')}
    {disabled}
    onclick={onRepeat}
  >
    <ActionIcon name="microphone" />
  </button>
  {#if missingFields.length > 0}
    <p role="status" data-testid="dictation-missing">
      {$_('addTransfer.dictation.missing', {
        values: { fields: missingFields.map((field) => $_(LABEL_KEYS[field])).join(', ') },
      })}
    </p>
  {/if}
</section>

<style>
  .dictated-text {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
    gap: 0.35rem 0.6rem;
    padding: 0.6rem 0.6rem 0.6rem 0.85rem;
    border: 1px solid color-mix(in srgb, var(--accent) 36%, transparent);
    border-radius: var(--radius-md);
    background: color-mix(in srgb, var(--accent) 9%, var(--surface-strong));
  }

  .dictated-text__quote {
    padding: 0;
    border: none;
    color: var(--text-primary);
    background: none;
    font: inherit;
    font-size: 0.9rem;
    line-height: 1.4;
    text-align: left;
    overflow-wrap: anywhere;
    cursor: pointer;
  }

  .dictated-text__repeat {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 2.75rem;
    height: 2.75rem;
    padding: 0;
    border: none;
    border-radius: var(--radius-pill);
    color: #ffffff;
    background: var(--accent);
    cursor: pointer;
    touch-action: manipulation;
  }

  .dictated-text__quote:focus-visible,
  .dictated-text__repeat:focus-visible {
    outline: 2px solid var(--text-primary);
    outline-offset: 2px;
  }

  .dictated-text__quote:disabled,
  .dictated-text__repeat:disabled {
    cursor: default;
    opacity: 0.6;
  }

  .dictated-text p {
    grid-column: 1 / -1;
    margin: 0;
    font-size: 0.86rem;
    font-weight: 650;
  }
</style>
