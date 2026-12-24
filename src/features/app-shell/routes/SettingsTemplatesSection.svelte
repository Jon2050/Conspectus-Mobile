<!-- Lists, creates, edits and deletes the manual transfer templates of the selected database. -->
<script lang="ts">
  import { onDestroy } from 'svelte';
  import { _ } from 'svelte-i18n';
  import { appAccountQueryService, appCategoryQueryService } from '@db';
  import type { SyncStateStore } from '@shared';
  import {
    formatAmountInputDigits,
    parseAmountInputCents,
  } from '../../transfers/addTransferAmountInput';
  import {
    createInitialFormFields,
    formatLocalizedAccountName,
    NO_CATEGORY_SELECTED,
    type AddTransferFormFields,
  } from '../../transfers/addTransferFormState';
  import { resolveAddTransferPrefill } from '../../transfers/addTransferPrefill';
  import { FIELD_ELEMENT_IDS } from '../../transfers/addTransferValidation';
  import { getInvalidTransferTemplateFields } from '../../transfers/transferTemplateValidation';
  import ActionIcon from '../components/ActionIcon.svelte';
  import BottomSheet from '../components/BottomSheet.svelte';
  import {
    appManualTransferTemplateStore,
    type ManualTransferTemplate,
    type ManualTransferTemplateStore,
  } from '../manualTransferTemplateStore';
  import { createAddTransferOptionsController } from './addTransferOptionsController';
  import { clearFieldHighlights, highlightAndFocusInvalidFields } from './fieldHighlight';
  import ManualTransferForm from './ManualTransferForm.svelte';
  import './addTransfer.css';

  let {
    contextKey,
    syncStateStore,
    templateStore = appManualTransferTemplateStore,
  }: {
    contextKey: string;
    syncStateStore: SyncStateStore;
    templateStore?: ManualTransferTemplateStore;
  } = $props();

  const optionsController = createAddTransferOptionsController(
    appAccountQueryService,
    appCategoryQueryService,
  );
  let optionsState = $state.raw(optionsController.getState());
  let editorIsOpen = $state(false);
  let deleteConfirmationIsOpen = $state(false);
  let editedTemplate = $state.raw<ManualTransferTemplate | null>(null);
  let fields = $state<AddTransferFormFields>(createInitialFormFields());
  let hasUnavailableReferences = $state(false);
  let storageHasFailed = $state(false);
  let formElement = $state<HTMLFormElement | null>(null);

  const templates = $derived($templateStore[contextKey] ?? []);
  const databaseIsReady = $derived(
    $syncStateStore.state === 'synced' && optionsState.operation === 'ready',
  );

  const unsubscribeOptions = optionsController.subscribe((nextState) => {
    optionsState = nextState;
  });
  onDestroy(unsubscribeOptions);

  $effect(() => {
    // An open editor keeps its options, so a foreground check cannot clear its selections.
    if ($syncStateStore.state === 'synced' && !editorIsOpen) void optionsController.load();
  });

  const openEditor = (template: ManualTransferTemplate | null): void => {
    if (!databaseIsReady) return;
    const resolved = template === null ? null : resolveAddTransferPrefill(template, optionsState);
    editedTemplate = template;
    fields = resolved?.fields ?? createInitialFormFields();
    hasUnavailableReferences = resolved?.hasUnavailableReferences ?? false;
    storageHasFailed = false;
    editorIsOpen = true;
  };

  const clearValidation = (): void => clearFieldHighlights(formElement);

  const save = (event: Event): void => {
    event.preventDefault();
    clearValidation();
    const invalidFields = getInvalidTransferTemplateFields(fields, optionsState);
    if (invalidFields.length > 0) {
      highlightAndFocusInvalidFields(
        invalidFields.map(
          (key) => formElement?.querySelector<HTMLElement>(`#${FIELD_ELEMENT_IDS[key]}`) ?? null,
        ),
      );
      return;
    }

    const isSaved = templateStore.save(contextKey, {
      id: editedTemplate?.id ?? crypto.randomUUID(),
      name: fields.name,
      buyplace: fields.buyplace,
      amountCents: parseAmountInputCents(fields.amount),
      fromAccountId: fields.fromAccountId,
      toAccountId: fields.toAccountId,
      categoryIds: [fields.category1Id, fields.category2Id, fields.category3Id].filter(
        (categoryId) => categoryId !== NO_CATEGORY_SELECTED,
      ),
    });
    storageHasFailed = !isSaved;
    editorIsOpen = !isSaved;
  };

  const confirmDelete = (): void => {
    if (editedTemplate === null) return;
    const isRemoved = templateStore.remove(contextKey, editedTemplate.id);
    deleteConfirmationIsOpen = false;
    storageHasFailed = !isRemoved;
    editorIsOpen = !isRemoved;
  };

  const describe = (template: ManualTransferTemplate): string[] => {
    const accountName = (
      options: typeof optionsState.fromAccountOptions,
      accountId: number | null,
    ): string | null => {
      const account = options.find((candidate) => candidate.accountId === accountId);
      return account === undefined ? null : formatLocalizedAccountName(account, $_);
    };
    const accounts = [
      accountName(optionsState.fromAccountOptions, template.fromAccountId),
      accountName(optionsState.toAccountOptions, template.toAccountId),
    ].filter((name) => name !== null);
    const purchase = [
      template.buyplace,
      template.amountCents === null ? '' : formatAmountInputDigits(`${template.amountCents}`),
    ].filter((detail) => detail.length > 0);
    return [purchase.join(' · '), accounts.join(' → ')].filter((line) => line.length > 0);
  };
</script>

<p class="settings-screen__help">{$_('settings.templates.description')}</p>

{#if templates.length === 0}
  <p class="settings-templates__empty" data-testid="settings-templates-empty">
    {$_('settings.templates.empty')}
  </p>
{:else}
  <ul class="settings-templates" data-testid="settings-templates-list">
    {#each templates as template (template.id)}
      <li>
        <button
          type="button"
          class="settings-templates__item"
          data-testid="settings-template"
          aria-label={$_('settings.templates.edit', { values: { name: template.name } })}
          disabled={!databaseIsReady}
          onclick={() => openEditor(template)}
        >
          <span class="settings-templates__icon"><ActionIcon name="template" /></span>
          <span class="settings-templates__text">
            <span class="settings-templates__name">{template.name}</span>
            {#each describe(template) as detail, index (index)}
              <span class="settings-templates__detail">{detail}</span>
            {/each}
          </span>
          <ActionIcon name="chevron-right" />
        </button>
      </li>
    {/each}
  </ul>
{/if}

<div class="settings-screen__actions">
  <button
    type="button"
    class="app-button app-button--primary settings-templates__add"
    data-testid="settings-template-add"
    disabled={!databaseIsReady}
    onclick={() => openEditor(null)}
  >
    <ActionIcon name="plus" />
    {$_('settings.templates.add')}
  </button>
</div>
{#if !databaseIsReady}
  <p class="settings-screen__help" role="status">{$_('settings.templates.databaseRequired')}</p>
{/if}
<p class="settings-screen__help">{$_('settings.templates.shortcutHint')}</p>

<BottomSheet
  bind:isOpen={editorIsOpen}
  title={$_(
    editedTemplate === null ? 'settings.templates.createTitle' : 'settings.templates.editTitle',
  )}
  showCloseButton={false}
  canClose={!deleteConfirmationIsOpen}
>
  {#snippet headerActions()}
    {#if editedTemplate !== null}
      <button
        type="button"
        class="app-button settings-templates__delete"
        data-testid="settings-template-delete"
        onclick={() => {
          deleteConfirmationIsOpen = true;
        }}>{$_('settings.templates.delete')}</button
      >
    {/if}
  {/snippet}
  <form
    bind:this={formElement}
    class="add-transfer-form"
    data-testid="settings-template-form"
    novalidate
    onsubmit={save}
    oninput={clearValidation}
    onchange={clearValidation}
  >
    <p class="add-transfer-form__receipt-hint settings-templates__hint">
      {$_('settings.templates.formHint')}
    </p>
    {#if hasUnavailableReferences}
      <p class="add-transfer-form__notice" role="status">
        {$_('addTransfer.request.referencesUnavailable')}
      </p>
    {/if}
    <ManualTransferForm
      bind:fields
      {optionsState}
      controlsAreDisabled={false}
      sourceAccountIsDisabled={false}
      {clearValidation}
      showDate={false}
    />
    {#if storageHasFailed}
      <p class="add-transfer-form__error" role="alert">{$_('settings.templates.storageFailed')}</p>
    {/if}
    <div class="add-transfer-form__actions">
      <button
        type="button"
        class="app-button app-button--secondary add-transfer-form__action"
        data-testid="settings-template-cancel"
        onclick={() => {
          editorIsOpen = false;
        }}>{$_('settings.templates.cancel')}</button
      >
      <button
        type="submit"
        class="app-button app-button--primary add-transfer-form__action"
        data-testid="settings-template-save">{$_('settings.templates.save')}</button
      >
    </div>
  </form>
</BottomSheet>

<BottomSheet
  bind:isOpen={deleteConfirmationIsOpen}
  title={$_('settings.templates.confirmDeleteTitle')}
  showCloseButton={false}
>
  <div class="add-transfer-form" data-testid="settings-template-delete-confirmation">
    <p class="settings-templates__confirmation">
      {$_('settings.templates.confirmDeleteDescription', {
        values: { name: editedTemplate?.name ?? '' },
      })}
    </p>
    <div class="add-transfer-form__actions">
      <button
        type="button"
        class="app-button app-button--secondary add-transfer-form__action"
        onclick={() => {
          deleteConfirmationIsOpen = false;
        }}>{$_('settings.templates.cancel')}</button
      >
      <button
        type="button"
        class="app-button app-button--danger add-transfer-form__action"
        data-testid="settings-template-delete-confirm"
        onclick={confirmDelete}>{$_('settings.templates.delete')}</button
      >
    </div>
  </div>
</BottomSheet>

<style>
  .settings-templates {
    display: grid;
    gap: 0.45rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .settings-templates__item {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    width: 100%;
    min-height: 3.5rem;
    padding: 0.55rem 0.7rem;
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    color: var(--text-secondary);
    background: var(--surface);
    font: inherit;
    text-align: left;
    cursor: pointer;
    touch-action: manipulation;
  }

  .settings-templates__item:disabled {
    opacity: 0.65;
    cursor: not-allowed;
  }

  .settings-templates__item:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }

  .settings-templates__icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 2.25rem;
    height: 2.25rem;
    flex: none;
    border-radius: 0.7rem;
    color: var(--accent);
    background: color-mix(in srgb, var(--accent) 14%, transparent);
  }

  .settings-templates__text {
    display: grid;
    flex: 1;
    min-width: 0;
  }

  .settings-templates__name {
    font-weight: 600;
    color: var(--text-primary);
    overflow-wrap: anywhere;
  }

  .settings-templates__detail {
    font-size: 0.8rem;
    overflow-wrap: anywhere;
  }

  .settings-templates__empty {
    margin: 0;
    padding: 1rem;
    border: 1px dashed var(--border);
    border-radius: var(--radius-md);
    color: var(--text-secondary);
    text-align: center;
  }

  .settings-templates__add {
    gap: 0.5rem;
  }

  .settings-templates__delete {
    flex: none;
    color: var(--amount-negative);
    background: var(--surface);
    border: 1px solid currentColor;
  }

  .settings-templates__hint,
  .settings-templates__confirmation {
    margin: 0;
    overflow-wrap: anywhere;
  }
</style>
