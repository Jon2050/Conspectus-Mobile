<!-- Displays receipt capture and progress; the route owns all workflow transitions. -->
<script lang="ts">
  import { _ } from 'svelte-i18n';
  import { tick } from 'svelte';
  import {
    RECEIPT_FILE_ACCEPT,
    receiptClipboardIsAvailable,
    type ReceiptCaptureController,
    type ReceiptTransferPreparationState,
  } from '../../receipt';
  import ActionIcon from '../components/ActionIcon.svelte';
  import {
    formatLocalizedAccountName,
    type AddTransferAccountOption,
  } from '../../transfers/addTransferFormState';
  import type { AddTransferOptionsState } from '../../transfers/transferOptions';
  import type { ReceiptReviewDraft } from '../../receipt/receiptReviewDraft';
  import ReceiptReviewForm from './ReceiptReviewForm.svelte';
  import LastUsedAccountButton from './LastUsedAccountButton.svelte';
  let {
    launch = null,
    pasteReceipt,
    openDictation,
    dictationIsDisabled,
    receiptCaptureIsDisabled,
    receiptFileSelectionIsDisabled,
    receiptWorkflowIsActive,
    receiptPreparationState,
    receiptCaptureController,
    displayedReceiptSteps,
    receiptSourceAccountOptions,
    handleReceiptFileChange,
    handleReceiptFileCancel,
    openReceiptCapture,
    handleReceiptSourceAccountChange,
    receiptCategoryOptions,
    reviewIsDisabled,
    sourceIsDisabled,
    handleReceiptDraftChange,
    lastUsedSourceAccount = null,
    onSelectLastUsedSourceAccount = () => {},
  }: {
    /** Set when a shortcut requested the receipt workflow instead of the manual form. */
    launch?: { readonly preselectLastAccount: boolean; readonly opensCamera: boolean } | null;
    pasteReceipt: () => Promise<void>;
    openDictation: () => void;
    dictationIsDisabled: boolean;
    receiptCaptureIsDisabled: boolean;
    receiptFileSelectionIsDisabled: boolean;
    receiptWorkflowIsActive: boolean;
    receiptPreparationState: ReceiptTransferPreparationState;
    receiptCaptureController: ReceiptCaptureController | null;
    displayedReceiptSteps: ReceiptTransferPreparationState['steps'];
    receiptSourceAccountOptions: readonly AddTransferAccountOption[];
    handleReceiptFileChange: (event: Event) => void;
    handleReceiptFileCancel: (event: Event) => void;
    openReceiptCapture: (input: HTMLInputElement | null) => void;
    handleReceiptSourceAccountChange: (event: Event) => void;
    receiptCategoryOptions: AddTransferOptionsState['categoryOptions'];
    reviewIsDisabled: boolean;
    sourceIsDisabled: boolean;
    handleReceiptDraftChange: (draft: ReceiptReviewDraft) => void;
    lastUsedSourceAccount?: AddTransferAccountOption | null;
    onSelectLastUsedSourceAccount?: (accountId: number) => void;
  } = $props();

  let receiptCameraInputElement = $state<HTMLInputElement | null>(null);
  let receiptFileInputElement = $state<HTMLInputElement | null>(null);
  let sourceMenuElement = $state<HTMLDivElement | null>(null);
  let launchCameraButtonElement = $state<HTMLButtonElement | null>(null);
  let launchIsHandled = false;
  const clipboardIsAvailable = receiptClipboardIsAvailable();
  // Keep the established native picker on iOS and desktop; Android needs an explicit camera choice.
  const useAndroidSourceMenu =
    typeof navigator !== 'undefined' && /\bAndroid\b/i.test(navigator.userAgent);
  const actionIsDisabled = $derived(receiptCaptureController === null || receiptCaptureIsDisabled);
  const fileInputIsDisabled = $derived(
    receiptFileSelectionIsDisabled ||
      (receiptWorkflowIsActive &&
        receiptPreparationState.phase !== 'error' &&
        !receiptPreparationState.draft),
  );

  const selectPhotoSource = (input: HTMLInputElement | null): void => {
    sourceMenuElement?.hidePopover();
    openReceiptCapture(input);
  };

  $effect(() => {
    if (receiptCaptureIsDisabled || receiptWorkflowIsActive) sourceMenuElement?.hidePopover();
  });

  $effect(() => {
    if (launch === null) {
      launchIsHandled = false;
      return;
    }
    if (launchIsHandled || actionIsDisabled || launchCameraButtonElement === null) return;
    launchIsHandled = true;
    // Startup usually outlives the tap that launched the app; then the focused button is one tap.
    if (launch.opensCamera && navigator.userActivation?.isActive) {
      openReceiptCapture(receiptCameraInputElement);
    }
    void tick().then(() => launchCameraButtonElement?.focus({ preventScroll: true }));
  });
</script>

<section
  class="add-transfer-form__receipt add-transfer-form__upload"
  aria-labelledby="receipt-capture-heading"
>
  <details class="receipt-capture-details">
    <summary id="receipt-capture-heading">{$_('addTransfer.receipt.heading')}</summary>
    <p class="add-transfer-form__receipt-hint">{$_('addTransfer.receipt.description')}</p>
    <p class="add-transfer-form__receipt-hint">{$_('addTransfer.receipt.imageGuidance')}</p>
    <p class="add-transfer-form__receipt-hint" data-testid="receipt-semantic-risk">
      {$_('addTransfer.receipt.semanticRisk')}
    </p>
    <p class="add-transfer-form__receipt-hint" data-testid="receipt-correction-hint">
      {$_('addTransfer.receipt.correction')}
    </p>
  </details>
  {#if useAndroidSourceMenu || launch !== null}
    <input
      bind:this={receiptCameraInputElement}
      id="receipt-camera-capture"
      data-testid="receipt-camera-input"
      type="file"
      accept="image/*"
      capture="environment"
      hidden
      disabled={fileInputIsDisabled}
      onchange={handleReceiptFileChange}
      oncancel={handleReceiptFileCancel}
    />
  {/if}
  <input
    bind:this={receiptFileInputElement}
    id="receipt-image-capture"
    data-testid="receipt-image-input"
    type="file"
    accept={RECEIPT_FILE_ACCEPT}
    hidden
    disabled={fileInputIsDisabled}
    onchange={handleReceiptFileChange}
    oncancel={handleReceiptFileCancel}
  />
  {#snippet clipboardButton()}
    {#if clipboardIsAvailable}
      <button
        type="button"
        class="app-button app-button--secondary receipt-capture-actions__button"
        data-testid="receipt-clipboard-button"
        disabled={actionIsDisabled}
        onclick={() => void pasteReceipt()}
      >
        <ActionIcon name="clipboard" />
        {$_('addTransfer.receipt.clipboardAction')}
      </button>
    {/if}
  {/snippet}
  {#if !receiptWorkflowIsActive && launch !== null}
    <div class="receipt-launch" data-testid="receipt-launch">
      <button
        bind:this={launchCameraButtonElement}
        type="button"
        class="app-button app-button--primary receipt-launch__camera"
        data-testid="receipt-launch-camera"
        aria-controls="receipt-camera-capture"
        disabled={actionIsDisabled}
        onclick={() => openReceiptCapture(receiptCameraInputElement)}
      >
        <ActionIcon name="camera" />
        {$_('addTransfer.receipt.launch.openCamera')}
      </button>
      <div class="receipt-capture-actions">
        <button
          type="button"
          class="app-button app-button--secondary receipt-capture-actions__button"
          data-testid="receipt-launch-file"
          aria-controls="receipt-image-capture"
          disabled={actionIsDisabled}
          onclick={() => openReceiptCapture(receiptFileInputElement)}
        >
          <ActionIcon name="file" />
          {$_('addTransfer.receipt.launch.selectFile')}
        </button>
        {@render clipboardButton()}
      </div>
      {#if launch.preselectLastAccount && lastUsedSourceAccount !== null}
        <p class="add-transfer-form__receipt-hint" data-testid="receipt-launch-account">
          {$_('addTransfer.receipt.launch.account', {
            values: { account: formatLocalizedAccountName(lastUsedSourceAccount, $_) },
          })}
        </p>
      {/if}
    </div>
  {:else if !receiptWorkflowIsActive}
    <div class="receipt-capture-actions">
      <button
        type="button"
        class="app-button app-button--secondary receipt-capture-actions__button"
        data-testid="receipt-photo-button"
        popovertarget={useAndroidSourceMenu ? 'receipt-photo-menu' : undefined}
        aria-controls={useAndroidSourceMenu ? undefined : 'receipt-image-capture'}
        onclick={useAndroidSourceMenu
          ? undefined
          : () => openReceiptCapture(receiptFileInputElement)}
        disabled={actionIsDisabled}
      >
        <ActionIcon name="camera" />
        {$_('addTransfer.receipt.action')}
      </button>
      {@render clipboardButton()}
      <button
        type="button"
        class="app-button app-button--secondary receipt-capture-actions__icon-button"
        data-testid="add-transfer-dictate"
        aria-label={$_('newEntryMenu.dictate')}
        title={$_('newEntryMenu.dictate')}
        disabled={dictationIsDisabled}
        onclick={openDictation}
      >
        <ActionIcon name="microphone" />
      </button>
    </div>
    {#if useAndroidSourceMenu}
      <div
        bind:this={sourceMenuElement}
        id="receipt-photo-menu"
        class="receipt-photo-menu"
        data-testid="receipt-photo-menu"
        popover="auto"
        role="group"
        aria-label={$_('addTransfer.receipt.action')}
      >
        <button
          type="button"
          class="app-button app-button--secondary add-transfer-form__action"
          data-testid="receipt-camera-action"
          aria-controls="receipt-camera-capture"
          disabled={actionIsDisabled}
          onclick={() => selectPhotoSource(receiptCameraInputElement)}
        >
          {$_('addTransfer.receipt.captureAction')}
        </button>
        <button
          type="button"
          class="app-button app-button--secondary add-transfer-form__action"
          data-testid="receipt-upload-action"
          aria-controls="receipt-image-capture"
          disabled={actionIsDisabled}
          onclick={() => selectPhotoSource(receiptFileInputElement)}
        >
          {$_('addTransfer.receipt.uploadAction')}
        </button>
      </div>
    {/if}
    {#if receiptCaptureController === null}
      <p class="add-transfer-form__receipt-hint" data-testid="receipt-capture-unavailable">
        {$_('addTransfer.receipt.integrationPending')}
      </p>
    {/if}
  {:else}
    <ol
      class="receipt-progress"
      aria-label={$_('addTransfer.receipt.progressLabel')}
      aria-live="polite"
      data-testid="receipt-progress"
    >
      {#each displayedReceiptSteps as step (step.id)}
        <li
          class={`receipt-progress__step receipt-progress__step--${step.status}`}
          data-testid={`receipt-step-${step.id}`}
          data-state={step.status}
          aria-current={step.status === 'active' ? 'step' : undefined}
        >
          <span class="receipt-progress__marker" aria-hidden="true"></span>
          <span>{$_(`addTransfer.receipt.steps.${step.id}`)}</span>
          <span class="app-visually-hidden"
            >{$_(`addTransfer.receipt.stepStates.${step.status}`)}</span
          >
        </li>
      {/each}
    </ol>

    {#if displayedReceiptSteps.some((step) => step.status === 'active')}
      <p class="add-transfer-form__receipt-hint" data-testid="receipt-activity">
        {$_('addTransfer.receipt.processing')}
      </p>
    {/if}

    {#if receiptPreparationState.phase === 'processing' || receiptPreparationState.phase === 'waiting_for_source' || receiptPreparationState.phase === 'reviewing' || receiptPreparationState.phase === 'ready_for_commit'}
      <div class="add-transfer-form__field receipt-source-account">
        <div class="add-transfer-form__label-header">
          <label class="add-transfer-form__label" for="receipt-source-account">
            {$_('addTransfer.receipt.sourceAccount')}
          </label>
          {#if lastUsedSourceAccount !== null}
            <LastUsedAccountButton
              account={lastUsedSourceAccount}
              idPrefix="receipt-source-last-used"
              rowTestId="receipt-source-last-used-row"
              buttonTestId="receipt-source-last-used"
              disabled={receiptPreparationState.phase === 'ready_for_commit' || sourceIsDisabled}
              onSelect={onSelectLastUsedSourceAccount}
            />
          {/if}
        </div>
        <select
          id="receipt-source-account"
          class="app-input"
          data-testid="add-transfer-from-account"
          value={receiptPreparationState.sourceAccountId ?? ''}
          disabled={receiptPreparationState.phase === 'ready_for_commit' || sourceIsDisabled}
          onchange={handleReceiptSourceAccountChange}
        >
          <option value="">{$_('addTransfer.fromAccountPlaceholder')}</option>
          {#each receiptSourceAccountOptions as account (account.accountId)}
            <option value={account.accountId}>{formatLocalizedAccountName(account, $_)}</option>
          {/each}
        </select>
      </div>
      {#if receiptPreparationState.phase === 'waiting_for_source'}
        <p class="add-transfer-form__status" role="status" data-testid="receipt-account-required">
          {$_('addTransfer.receipt.accountRequired')}
        </p>
      {:else if receiptPreparationState.phase === 'ready_for_commit' && receiptPreparationState.readyForCommit !== null}
        <p class="add-transfer-form__status" role="status" data-testid="receipt-analysis-success">
          {$_(
            receiptPreparationState.readyForCommit.length === 1
              ? 'addTransfer.receipt.analysisSuccessOne'
              : 'addTransfer.receipt.analysisSuccessMany',
            { values: { count: receiptPreparationState.readyForCommit.length } },
          )}
        </p>
      {/if}
      {#if receiptPreparationState.draft}
        <ReceiptReviewForm
          draft={receiptPreparationState.draft}
          categories={receiptCategoryOptions}
          disabled={reviewIsDisabled || receiptPreparationState.phase === 'ready_for_commit'}
          onChange={handleReceiptDraftChange}
        />
      {/if}
    {/if}
  {/if}
</section>
