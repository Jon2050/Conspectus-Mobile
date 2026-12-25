<!-- Renders manual Add Transfer entry and the transient staged receipt-preparation workflow. -->
<script lang="ts">
  import { onDestroy, onMount, tick } from 'svelte';
  import { get } from 'svelte/store';
  import { _ } from 'svelte-i18n';
  import {
    appAccountQueryService,
    appCategoryQueryService,
    PRIMARY_INCOME_ACCOUNT_TYPE_ID,
    PRIMARY_SPENDINGS_ACCOUNT_TYPE_ID,
  } from '@db';
  import {
    appSyncStateStore,
    appNetworkStateStore,
    type SyncState,
    type SyncStateStore,
    type NetworkStateStore,
  } from '@shared';
  import {
    createReceiptTransferPreparationController,
    discardSharedReceipt,
    findReceiptFile,
    listReceiptSourceAccountOptions,
    readReceiptFromClipboard,
    ReceiptClipboardError,
    takeSharedReceipt,
    validateReceiptSetup,
    DEFAULT_TRANSFER_DERIVATION_RULES,
  } from '../../receipt';
  import type {
    ReadyDictationConfiguration,
    ReceiptAnalysisController,
    ReceiptAnalysisState,
    ReceiptCaptureController,
    ReceiptCaptureErrorCode,
    ReceiptCaptureState,
    ReceiptClipboardErrorCode,
    ReceiptTransferPreparationController,
    ReceiptTransferPreparationError,
    ReceiptTransferPreparationState,
  } from '../../receipt';
  import { presentOperationFailure } from '../failurePresentation';
  import BottomSheet from '../components/BottomSheet.svelte';
  import DictatedTextCard from './DictatedTextCard.svelte';
  import DictationPanel from './DictationPanel.svelte';
  import ManualTransferForm from './ManualTransferForm.svelte';
  import ReceiptCapturePanel from './ReceiptCapturePanel.svelte';
  import type { ReceiptReviewDraft } from '../../receipt/receiptReviewDraft';
  import TransferCommitStatus from './TransferCommitStatus.svelte';
  import './addTransfer.css';
  import {
    createReceiptTransferCommitController,
    type ReceiptTransferCommitContext,
    type ReceiptTransferCommitController,
    type ReceiptTransferCommitState,
  } from '../receiptTransferCommitController';
  import {
    createInitialFormFields,
    isValidIsoDate,
    type AddTransferFormFields,
  } from '../../transfers/addTransferFormState';
  import { parseAmountInputCents } from '../../transfers/addTransferAmountInput';
  import {
    FIELD_ELEMENT_IDS,
    getInvalidAddTransferFields,
  } from '../../transfers/addTransferValidation';
  import { clearFieldHighlights, highlightAndFocusInvalidFields } from './fieldHighlight';
  import {
    createAddTransferOptionsController,
    shouldReloadAddTransferOptionsForSyncState,
    type AddTransferOptionsController,
    type AddTransferOptionsState,
  } from './addTransferOptionsController';
  import {
    createAddTransferSaveController,
    type AddTransferSaveController,
    type AddTransferSaveState,
  } from './addTransferSaveController';
  import { appLastUsedAccountsStore, type LastUsedAccountsStore } from '../lastUsedAccountsStore';
  import type {
    AddManualRequest,
    AddReceiptRequest,
    AddRouteRequest,
    SharedReceiptErrorCode,
  } from '../addRouteRequest';
  import {
    appManualTransferTemplateStore,
    type ManualTransferTemplateStore,
  } from '../manualTransferTemplateStore';
  import { resolveAddTransferPrefill } from '../../transfers/addTransferPrefill';

  export let controller: AddTransferOptionsController = createAddTransferOptionsController(
    appAccountQueryService,
    appCategoryQueryService,
  );
  export let saveController: AddTransferSaveController = createAddTransferSaveController();
  export let fields: AddTransferFormFields = createInitialFormFields();
  export let isSubmitting = false;
  export let formError: string | null = null;
  export let syncStateStore: SyncStateStore = appSyncStateStore;
  export let networkStateStore: NetworkStateStore = appNetworkStateStore;
  export let canOpenPanel = true;
  export let canCreateTransfer = true;
  export let resolveReceiptRules: () => string | null = () => null;
  export let resolveDictationConfiguration: () => ReadyDictationConfiguration | null = () => null;
  export let receiptCaptureController: ReceiptCaptureController | null = null;
  export let receiptAnalysisController: ReceiptAnalysisController | null = null;
  export let receiptPreparationController: ReceiptTransferPreparationController =
    createReceiptTransferPreparationController();
  export let receiptCommitController: ReceiptTransferCommitController =
    createReceiptTransferCommitController();
  export let resolveReceiptCommitIdentity: () => {
    readonly isAuthenticated: boolean;
    readonly isVerifiedCurrent: boolean;
    readonly contextKey: string | null;
  } = () => ({ isAuthenticated: false, isVerifiedCurrent: false, contextKey: null });
  export let lastUsedAccountsStore: LastUsedAccountsStore = appLastUsedAccountsStore;
  export let lastUsedContextKey: string | null | undefined = undefined;
  export let templateStore: ManualTransferTemplateStore = appManualTransferTemplateStore;
  export let request: AddRouteRequest | null = null;
  export let onRequestConsumed: () => void = () => {};
  /** False when the quick-entry menu already opened the camera inside its own tap. */
  export let opensCameraOnRequest = true;
  export let capturedReceiptFile: File | null = null;
  export let onCapturedReceiptConsumed: () => void = () => {};

  let isOpen = true;
  let componentHasMounted = false;
  let componentIsDestroyed = false;
  let hasRequestedOptionsLoad = false;
  let formElement: HTMLFormElement | null = null;
  let receiptSetupError: ReceiptTransferPreparationError | null = null;
  let receiptInputErrorCode:
    | ReceiptCaptureErrorCode
    | ReceiptClipboardErrorCode
    | SharedReceiptErrorCode
    | null = null;
  let receiptLaunch: { preselectLastAccount: boolean; opensCamera: boolean } | null = null;
  /** Set while the dictation view replaces the form; a new object restarts it. */
  let dictation: { readonly initialText: string } | null = null;
  let dictatedText: string | null = null;
  let lastConsumedEntry: AddRouteRequest | File | null = null;
  let requestNotice: 'blocked' | 'templateMissing' | 'referencesUnavailable' | null = null;
  let optionsState: AddTransferOptionsState = controller.getState();
  let defaultAccountsApplied = false;
  let saveState: AddTransferSaveState = saveController.getState();
  let receiptCaptureState: ReceiptCaptureState = receiptCaptureController?.getState() ?? {
    phase: 'idle',
    errorCode: null,
  };
  let receiptAnalysisState: ReceiptAnalysisState = receiptAnalysisController?.getState() ?? {
    phase: 'idle',
    stage: null,
    errorCode: null,
    errorReason: null,
    derivation: null,
    extractedItemIndexes: null,
  };
  let receiptPreparationState: ReceiptTransferPreparationState =
    receiptPreparationController.getState();
  let receiptCommitState: ReceiptTransferCommitState = receiptCommitController.getState();
  let lastObservedSyncState: SyncState = 'idle';
  $: isOffline = !$networkStateStore;
  $: isOptionsLoading = optionsState.operation === 'loading';
  $: saveIsBusy =
    saveState.phase === 'local_save' ||
    saveState.phase === 'uploading' ||
    saveState.phase === 'conflict_syncing' ||
    saveState.phase === 'remote_commit_syncing' ||
    saveState.phase === 'local_commit_syncing';
  $: conflictRecoveryIsRequired =
    saveState.phase === 'conflict' || saveState.phase === 'conflict_syncing';
  $: remoteCommitRecoveryIsRequired =
    saveState.phase === 'remote_commit_syncing' ||
    saveState.phase === 'remote_commit_recovered' ||
    saveState.phase === 'remote_commit_recovery_failed';
  $: saveBlocksEditing =
    saveState.canRetry ||
    conflictRecoveryIsRequired ||
    remoteCommitRecoveryIsRequired ||
    saveState.phase === 'local_commit_syncing' ||
    saveState.phase === 'local_commit_recovery_failed' ||
    saveState.phase === 'invalidated';
  $: receiptCaptureIsBusy =
    receiptCaptureState.phase === 'normalizing' ||
    (receiptCaptureState.phase === 'handed_off' && !receiptPreparationState.draft) ||
    receiptAnalysisState.phase === 'extracting' ||
    receiptAnalysisState.phase === 'deriving';
  $: receiptWorkflowIsActive =
    receiptPreparationState.phase !== 'idle' || receiptCommitState.phase !== 'idle';
  $: receiptCommitIsBusy = [
    'validating',
    'local_save',
    'uploading',
    'local_commit_syncing',
    'conflict_syncing',
    'remote_commit_syncing',
  ].includes(receiptCommitState.phase);
  $: displayedReceiptSteps =
    receiptPreparationState.phase !== 'idle'
      ? receiptPreparationState.steps
      : [
          { id: 'extraction' as const, status: 'complete' as const },
          { id: 'derivation' as const, status: 'complete' as const },
          {
            id: 'creation' as const,
            status:
              receiptCommitState.phase === 'saved'
                ? ('complete' as const)
                : receiptCommitIsBusy
                  ? ('active' as const)
                  : ('error' as const),
          },
        ];
  $: receiptSourceAccountOptions = listReceiptSourceAccountOptions(optionsState);
  $: effectiveLastUsedContextKey =
    lastUsedContextKey === undefined
      ? resolveReceiptCommitIdentity().contextKey
      : lastUsedContextKey;
  $: lastUsedEntry =
    effectiveLastUsedContextKey === null
      ? { manualFromAccountId: null, manualToAccountId: null, receiptSourceAccountId: null }
      : ($lastUsedAccountsStore[effectiveLastUsedContextKey] ?? {
          manualFromAccountId: null,
          manualToAccountId: null,
          receiptSourceAccountId: null,
        });
  $: lastUsedManualFromAccount =
    optionsState.operation === 'ready' && lastUsedEntry.manualFromAccountId !== null
      ? (optionsState.fromAccountOptions.find(
          (account) => account.accountId === lastUsedEntry.manualFromAccountId,
        ) ?? null)
      : null;
  $: lastUsedManualToAccount =
    optionsState.operation === 'ready' && lastUsedEntry.manualToAccountId !== null
      ? (optionsState.toAccountOptions.find(
          (account) => account.accountId === lastUsedEntry.manualToAccountId,
        ) ?? null)
      : null;
  $: lastUsedReceiptSourceAccount =
    optionsState.operation === 'ready' && lastUsedEntry.receiptSourceAccountId !== null
      ? (receiptSourceAccountOptions.find(
          (account) => account.accountId === lastUsedEntry.receiptSourceAccountId,
        ) ?? null)
      : null;
  const translateReceiptPreparationError = (
    error: ReceiptTransferPreparationError | null,
  ): string | null => {
    if (error === null) return null;
    const detail =
      error.code === 'invalid_transfer' && error.detail?.startsWith('addTransfer.')
        ? $_(error.detail)
        : error.detail;
    return $_(`addTransfer.receipt.preparationErrors.${error.code}`, {
      values: { detail: detail ?? '' },
    });
  };
  $: receiptPreparationError = translateReceiptPreparationError(receiptPreparationState.error);
  $: receiptCommitError =
    receiptCommitState.error === null
      ? null
      : receiptCommitState.error.preparationError !== null
        ? translateReceiptPreparationError(receiptCommitState.error.preparationError)
        : $_(`addTransfer.receipt.commit.errors.${receiptCommitState.error.code}`);
  $: receiptAnalysisMessage =
    receiptAnalysisState.errorCode === null
      ? null
      : $_(
          `addTransfer.receipt.analysisErrors.${receiptAnalysisState.errorCode === 'model_unavailable' && receiptAnalysisState.stage !== null ? `model_unavailable_${receiptAnalysisState.stage}` : receiptAnalysisState.errorCode}`,
        );
  $: receiptAnalysisError =
    receiptAnalysisState.phase !== 'error'
      ? null
      : receiptAnalysisState.errorReason === null
        ? receiptAnalysisMessage
        : `${receiptAnalysisMessage} ${receiptAnalysisState.errorReason}`;
  $: receiptCaptureError =
    translateReceiptPreparationError(receiptSetupError) ??
    receiptCommitError ??
    receiptPreparationError ??
    receiptAnalysisError ??
    (receiptCaptureState.errorCode === null
      ? receiptInputErrorCode === null
        ? null
        : $_(`addTransfer.receipt.errors.${receiptInputErrorCode}`)
      : $_(`addTransfer.receipt.errors.${receiptCaptureState.errorCode}`));
  $: effectiveFormError =
    formError ??
    receiptCaptureError ??
    (conflictRecoveryIsRequired ? null : saveState.errorMessage) ??
    (optionsState.error === null
      ? null
      : $_(presentOperationFailure(optionsState.error.cause).messageKey)) ??
    null;
  $: controlsAreDisabled =
    isSubmitting ||
    isOptionsLoading ||
    saveIsBusy ||
    receiptCommitIsBusy ||
    saveBlocksEditing ||
    receiptCaptureIsBusy;
  $: sourceAccountIsDisabled = isSubmitting || isOptionsLoading || saveIsBusy || saveBlocksEditing;
  $: submitIsDisabled =
    !canCreateTransfer || controlsAreDisabled || isOffline || optionsState.operation !== 'ready';
  // A native picker can return while an unchanged foreground check temporarily revokes writes.
  // Accept its image under the still-open context; the commit remains gated by current verification.
  $: receiptFileSelectionIsDisabled =
    !canOpenPanel ||
    receiptCaptureController === null ||
    controlsAreDisabled ||
    isOffline ||
    optionsState.operation !== 'ready';
  $: receiptCaptureIsDisabled = !canCreateTransfer || receiptFileSelectionIsDisabled;

  $: missingDictatedFields =
    dictatedText === null || optionsState.operation !== 'ready'
      ? []
      : getInvalidAddTransferFields(
          fields,
          optionsState.fromAccountOptions,
          optionsState.toAccountOptions,
        );

  let validationErrors: string[] = [];
  const clearValidation = (): void => {
    if (validationErrors.length > 0) {
      validationErrors = [];
    }
    requestNotice = null;
    clearFieldHighlights(formElement);
  };

  const scrollFormToTop = async (): Promise<void> => {
    await tick();
    formElement?.parentElement?.scrollTo({ top: 0, behavior: 'auto' });
  };

  const requestOptionsLoad = (): void => {
    hasRequestedOptionsLoad = true;
    void controller.load();
  };

  const handleSubmit = async (): Promise<void> => {
    if (receiptWorkflowIsActive) {
      await handleReceiptSave();
      return;
    }
    const result = await saveController.submit(fields, optionsState, $_, isOffline);
    validationErrors = [...result.validationErrors];
    if (validationErrors.length > 0) {
      const invalidKeys = getInvalidAddTransferFields(
        fields,
        optionsState.fromAccountOptions,
        optionsState.toAccountOptions,
      );
      const invalidElements = invalidKeys.map((key) => {
        const id = FIELD_ELEMENT_IDS[key];
        return formElement?.querySelector<HTMLElement>(`#${id}`) ?? null;
      });
      highlightAndFocusInvalidFields(invalidElements);
      if (invalidKeys.includes('date') || invalidKeys.includes('name')) {
        await scrollFormToTop();
      }
    }
  };

  const handleRetry = async (): Promise<void> => {
    await saveController.retry($_, isOffline);
  };

  const handleResolveConflict = async (): Promise<void> => {
    await saveController.resolveConflict($_, isOffline);
  };

  const checkReceiptSetup = (): boolean => {
    const rules = resolveReceiptRules();
    receiptSetupError =
      rules === null
        ? null
        : validateReceiptSetup(optionsState, rules === DEFAULT_TRANSFER_DERIVATION_RULES.text);
    receiptInputErrorCode = rules === null ? 'configuration_unavailable' : null;
    return rules !== null && receiptSetupError === null;
  };

  const openReceiptCapture = (input: HTMLInputElement | null): void => {
    if (!receiptCaptureIsDisabled && checkReceiptSetup()) {
      input?.click();
    }
  };

  const handleReceiptFileChange = (event: Event): void => {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.item(0) ?? null;
    input.value = '';
    if (file !== null) startReceiptCapture(file);
  };

  const startReceiptCapture = (file: File): void => {
    if (
      receiptCaptureController === null ||
      receiptFileSelectionIsDisabled ||
      !checkReceiptSetup()
    ) {
      return;
    }

    clearValidation();
    dictatedText = null;
    receiptCommitController.reset();
    receiptPreparationController.beginRun();
    if (receiptLaunch?.preselectLastAccount && lastUsedReceiptSourceAccount !== null) {
      receiptPreparationController.selectSourceAccount(
        lastUsedReceiptSourceAccount.accountId,
        optionsState,
      );
    }
    void receiptCaptureController.capture(file);
  };

  const pasteReceipt = async (): Promise<void> => {
    if (receiptCaptureIsDisabled || !checkReceiptSetup()) return;
    try {
      const file = await readReceiptFromClipboard();
      if (!componentIsDestroyed) startReceiptCapture(file);
    } catch (error) {
      receiptInputErrorCode =
        error instanceof ReceiptClipboardError ? error.code : 'clipboard_unsupported';
    }
  };

  const handlePaste = (event: ClipboardEvent): void => {
    if (dictation !== null || receiptWorkflowIsActive || receiptCaptureIsDisabled) return;
    const file = findReceiptFile(event.clipboardData?.files ?? []);
    if (file === null) return;
    event.preventDefault();
    event.stopPropagation();
    startReceiptCapture(file);
  };

  const openDictation = (initialText = ''): void => {
    clearValidation();
    receiptLaunch = null;
    receiptSetupError = null;
    receiptInputErrorCode = null;
    dictation = { initialText };
  };

  const handleDictationFilled = (dictated: AddTransferFormFields, text: string): void => {
    fields = dictated;
    dictatedText = text;
    dictation = null;
    void scrollFormToTop();
  };

  const applyManualRequest = ({ template, prefill }: AddManualRequest): void => {
    receiptLaunch = null;
    const templates =
      effectiveLastUsedContextKey === null
        ? []
        : ($templateStore[effectiveLastUsedContextKey] ?? []);
    const selectedTemplate =
      template === null
        ? undefined
        : 'id' in template
          ? templates.find((candidate) => candidate.id === template.id)
          : templates[template.index];
    const templateIsMissing = template !== null && selectedTemplate === undefined;
    if (templateIsMissing) requestNotice = 'templateMissing';
    if (selectedTemplate === undefined && prefill === null) return;

    const resolved = resolveAddTransferPrefill(
      {
        name: '',
        buyplace: '',
        amountCents: null,
        fromAccountId: null,
        toAccountId: null,
        categoryIds: [],
        ...selectedTemplate,
        ...prefill,
      },
      optionsState,
    );
    fields = withDefaultAccounts(resolved.fields);
    if (resolved.hasUnavailableReferences && !templateIsMissing) {
      requestNotice = 'referencesUnavailable';
    }
  };

  const applyReceiptRequest = async (receiptRequest: AddReceiptRequest): Promise<void> => {
    const launch = {
      preselectLastAccount: receiptRequest.preselectLastAccount,
      opensCamera:
        opensCameraOnRequest &&
        !receiptRequest.hasSharedFile &&
        receiptRequest.sharedErrorCode === null,
    };
    receiptLaunch = launch;
    receiptInputErrorCode =
      resolveReceiptRules() === null ? 'configuration_unavailable' : receiptRequest.sharedErrorCode;
    if (!receiptRequest.hasSharedFile) return;

    const file = await takeSharedReceipt();
    // Another entry or the switch to manual input may have replaced this launch meanwhile.
    if (componentIsDestroyed || receiptLaunch !== launch || receiptInputErrorCode !== null) return;
    if (file === null || receiptFileSelectionIsDisabled) {
      receiptInputErrorCode = 'shared_unavailable';
    } else {
      startReceiptCapture(file);
    }
  };

  const applyRequest = (nextRequest: AddRouteRequest): void => {
    const draftIsProtected =
      saveIsBusy ||
      saveBlocksEditing ||
      receiptCaptureIsBusy ||
      receiptCommitState.phase !== 'idle' ||
      Boolean(receiptPreparationState.draft);
    clearValidation();
    if (draftIsProtected) {
      requestNotice = 'blocked';
      void discardSharedReceipt();
    } else {
      // A failed previous receipt run must not hide the newly requested entry.
      receiptCaptureController?.reset();
      receiptPreparationController.reset();
      receiptSetupError = null;
      receiptInputErrorCode = null;
      dictation = null;
      dictatedText = null;
      if (nextRequest.mode === 'receipt') void applyReceiptRequest(nextRequest);
      else if (nextRequest.mode === 'dictate') openDictation();
      else applyManualRequest(nextRequest);
    }
    onRequestConsumed();
  };

  const handleReceiptSourceAccountChange = (event: Event): void => {
    const value = (event.currentTarget as HTMLSelectElement).value;
    const sourceAccountId = value.length === 0 ? null : Number(value);
    receiptPreparationController.selectSourceAccount(sourceAccountId, optionsState);
  };

  const handleSelectLastUsedReceiptSourceAccount = (accountId: number): void => {
    receiptPreparationController.selectSourceAccount(accountId, optionsState);
    clearValidation();
  };

  const handleReceiptDraftChange = (draft: ReceiptReviewDraft): void => {
    receiptPreparationController.updateDraft(draft);
  };

  const handleReceiptSave = async (): Promise<void> => {
    if (submitIsDisabled || receiptCaptureIsBusy || receiptCommitState.phase !== 'idle') return;

    if (receiptPreparationState.sourceAccountId === null) {
      const sourceAccountSelect =
        formElement?.querySelector<HTMLSelectElement>('#receipt-source-account') ?? null;
      if (sourceAccountSelect) {
        highlightAndFocusInvalidFields([sourceAccountSelect]);
      }
      return;
    }

    if (receiptPreparationState.draft) {
      const draft = receiptPreparationState.draft;
      const invalidDraftElements: HTMLElement[] = [];

      if (!isValidIsoDate(draft.date)) {
        const dateInput = formElement?.querySelector<HTMLElement>('#receipt-review-date') ?? null;
        if (dateInput) invalidDraftElements.push(dateInput);
      }

      for (const row of draft.transfers) {
        if (row.name.trim().length <= 2) {
          const nameInput =
            formElement?.querySelector<HTMLElement>(`#receipt-review-name-${row.id}`) ?? null;
          if (nameInput) invalidDraftElements.push(nameInput);
        }
        const cents = parseAmountInputCents(row.amount);
        if (cents === null || cents <= 0) {
          const amountInput =
            formElement?.querySelector<HTMLElement>(`#receipt-review-amount-${row.id}`) ?? null;
          if (amountInput) invalidDraftElements.push(amountInput);
        }
      }

      if (invalidDraftElements.length > 0) {
        highlightAndFocusInvalidFields(invalidDraftElements);
        return;
      }
    }

    receiptPreparationController.prepareForSave(optionsState);
    const commands = receiptPreparationController.claimReadyForCommit();
    if (commands === null) {
      await scrollFormToTop();
      return;
    }
    clearFieldHighlights(formElement);
    receiptCaptureController?.reset();
    receiptAnalysisController?.reset();
    await receiptCommitController.commit(commands, createReceiptCommitContext(), $_);
  };

  const handleReceiptFileCancel = (event: Event): void => {
    // File-input cancellation bubbles; it must not close the surrounding dialog.
    event.stopPropagation();
    (event.currentTarget as HTMLInputElement).value = '';
  };

  const createReceiptCommitContext = (): ReceiptTransferCommitContext => {
    const identity = resolveReceiptCommitIdentity();
    return {
      isOnline: get(networkStateStore),
      isAuthenticated: identity.isAuthenticated,
      isVerifiedCurrent: identity.isVerifiedCurrent,
      contextKey: identity.contextKey,
      optionsState,
    };
  };

  const retryReceiptUpload = async (): Promise<void> => {
    receiptPreparationController.markCommitActive();
    await receiptCommitController.retryUpload(createReceiptCommitContext(), $_);
  };

  const resolveReceiptConflict = async (): Promise<void> => {
    receiptPreparationController.markCommitActive();
    await receiptCommitController.resolveConflict(async () => {
      await controller.load();
      return createReceiptCommitContext();
    }, $_);
  };

  const retryReceiptAfterConflict = async (): Promise<void> => {
    receiptPreparationController.markCommitActive();
    await receiptCommitController.retryAfterConflict(createReceiptCommitContext(), $_);
  };

  const retryReceiptLocalCommitRecovery = async (): Promise<void> => {
    receiptPreparationController.markCommitActive();
    await receiptCommitController.retryLocalCommitRecovery($_);
  };

  const withDefaultAccounts = (draft: AddTransferFormFields): AddTransferFormFields => ({
    ...draft,
    fromAccountId:
      draft.fromAccountId ??
      optionsState.fromAccountOptions.find(
        (account) => account.accountTypeId === PRIMARY_INCOME_ACCOUNT_TYPE_ID,
      )?.accountId ??
      null,
    toAccountId:
      draft.toAccountId ??
      optionsState.toAccountOptions.find(
        (account) => account.accountTypeId === PRIMARY_SPENDINGS_ACCOUNT_TYPE_ID,
      )?.accountId ??
      null,
  });

  const applyDefaultAccounts = (): void => {
    if (optionsState.operation !== 'ready' || defaultAccountsApplied) return;
    defaultAccountsApplied = true;
    fields = withDefaultAccounts(fields);
  };

  const unsubscribeController = controller.subscribe((nextState) => {
    optionsState = nextState;
    applyDefaultAccounts();
    receiptPreparationController.refreshOptions(nextState);
  });
  const unsubscribeSaveController = saveController.subscribe((nextState) => {
    const isNewSave = nextState.phase === 'saved' && saveState.phase !== 'saved';
    saveState = nextState;
    if (isNewSave) {
      void closeAfterSuccessfulSave();
    }
  });
  const unsubscribeReceiptCaptureController =
    receiptCaptureController?.subscribe((nextState) => {
      receiptCaptureState = nextState;
      if (nextState.phase === 'error') {
        receiptPreparationController.handleCaptureFailure();
      }
    }) ?? (() => {});
  const unsubscribeReceiptAnalysisController =
    receiptAnalysisController?.subscribe((nextState) => {
      receiptAnalysisState = nextState;
      receiptPreparationController.handleAnalysisState(nextState, optionsState);
    }) ?? (() => {});
  const unsubscribeReceiptPreparationController = receiptPreparationController.subscribe(
    (nextState) => {
      const isNewLocalFailure =
        nextState.phase === 'error' &&
        nextState.error !== null &&
        receiptPreparationState.phase !== 'error';
      receiptPreparationState = nextState;
      if (isNewLocalFailure) {
        receiptCaptureController?.reset();
        receiptAnalysisController?.reset();
      }
    },
  );
  const unsubscribeReceiptCommitController = receiptCommitController.subscribe((nextState) => {
    const isNewSave = nextState.phase === 'saved' && receiptCommitState.phase !== 'saved';
    receiptCommitState = nextState;
    if (nextState.phase === 'saved') {
      receiptPreparationController.markCommitted();
      receiptCaptureController?.reset();
      receiptAnalysisController?.reset();
      if (isNewSave) {
        void closeAfterSuccessfulSave();
      }
    } else if (
      [
        'upload_failed',
        'local_commit_recovery_failed',
        'conflict',
        'conflict_ready',
        'remote_commit_recovery_failed',
        'failed',
        'invalidated',
      ].includes(nextState.phase)
    ) {
      receiptPreparationController.markCommitFailed();
      receiptCaptureController?.reset();
      receiptAnalysisController?.reset();
    } else if (
      [
        'validating',
        'local_save',
        'uploading',
        'local_commit_syncing',
        'conflict_syncing',
        'remote_commit_syncing',
      ].includes(nextState.phase)
    ) {
      receiptPreparationController.markCommitActive();
    }
  });
  const unsubscribeSyncState = syncStateStore.subscribe((syncSnapshot) => {
    if (syncSnapshot.state === lastObservedSyncState) {
      return;
    }

    lastObservedSyncState = syncSnapshot.state;
    if (
      shouldReloadAddTransferOptionsForSyncState(syncSnapshot.state) &&
      !(syncSnapshot.branch === 'online_unchanged' && optionsState.operation === 'ready')
    ) {
      void controller.load();
    }
  });

  const handleClose = (): void => {
    if (isSubmitting || saveIsBusy || receiptCommitIsBusy) {
      return;
    }

    clearFieldHighlights(formElement);
    dictation = null;
    dictatedText = null;
    receiptCaptureController?.cancel();
    receiptPreparationController.reset();
    if (receiptCommitController.getState().phase === 'saved') {
      receiptCommitController.reset();
    }
    isOpen = false;
    if (typeof window !== 'undefined') {
      window.location.hash = '#/transfers';
    }
  };

  // A completed save returns to the transfer list; the success toast confirms the booking.
  async function closeAfterSuccessfulSave(): Promise<void> {
    // Let the busy flags derived from the previous upload phase settle before closing.
    await tick();
    if (componentIsDestroyed) return;
    validationErrors = [];
    handleClose();
  }

  const handleReopen = (): void => {
    saveController.reset();
    isOpen = true;
  };

  $: if (componentHasMounted && canOpenPanel && !hasRequestedOptionsLoad) {
    requestOptionsLoad();
  }

  $: if (canOpenPanel && !isOpen) {
    isOpen = true;
  }

  // Applied after the current update, so every derived value sees the changes.
  const consumeEntry = async (): Promise<void> => {
    await tick();
    if (componentIsDestroyed || !canOpenPanel || optionsState.operation !== 'ready') return;
    // The parent clears its props later, so a second update could apply the same entry again.
    if (request !== null) {
      if (request === lastConsumedEntry) return;
      lastConsumedEntry = request;
      applyRequest(request);
    } else if (
      capturedReceiptFile !== null &&
      capturedReceiptFile !== lastConsumedEntry &&
      !receiptFileSelectionIsDisabled
    ) {
      lastConsumedEntry = capturedReceiptFile;
      startReceiptCapture(capturedReceiptFile);
      onCapturedReceiptConsumed();
    }
  };

  $: if (
    (request !== null || (capturedReceiptFile !== null && !receiptFileSelectionIsDisabled)) &&
    componentHasMounted &&
    canOpenPanel &&
    optionsState.operation === 'ready'
  ) {
    void consumeEntry();
  }

  $: if (!canOpenPanel) {
    // A panel that reappears later must not start the microphone by itself.
    dictation = null;
    receiptCaptureController?.cancel();
    receiptPreparationController.reset();
  }

  $: if (
    componentHasMounted &&
    receiptWorkflowIsActive &&
    isOffline &&
    receiptPreparationState.error?.code !== 'offline' &&
    ['processing', 'waiting_for_source', 'reviewing', 'ready_for_commit'].includes(
      receiptPreparationState.phase,
    )
  ) {
    receiptPreparationController.failForOffline();
    receiptCaptureController?.cancel();
  }

  onMount(() => {
    componentHasMounted = true;
    if (canOpenPanel) {
      requestOptionsLoad();
    }
  });

  onDestroy(() => {
    componentIsDestroyed = true;
    unsubscribeController();
    unsubscribeSaveController();
    unsubscribeReceiptCaptureController();
    unsubscribeReceiptAnalysisController();
    unsubscribeReceiptPreparationController();
    unsubscribeReceiptCommitController();
    unsubscribeSyncState();
    receiptCaptureController?.cancel();
    receiptPreparationController.reset();
  });
</script>

<svelte:window on:paste|capture={handlePaste} />

<section class="add-route" data-testid="route-add">
  {#if !canOpenPanel}
    <div
      class="add-route__closed add-route__closed--info"
      role="status"
      data-testid="add-transfer-database-required"
    >
      <p>{$_('addTransfer.databaseRequired')}</p>
    </div>
  {:else}
    {#if !isOpen}
      <div class="add-route__closed" data-testid="add-route-closed">
        <p>{$_('addTransfer.title')}</p>
        <button
          type="button"
          class="app-button app-button--primary"
          data-testid="add-route-reopen-button"
          on:click={handleReopen}>{$_('addTransfer.submit')}</button
        >
      </div>
    {/if}

    <BottomSheet
      {isOpen}
      showCloseButton={false}
      canClose={!isSubmitting && !saveIsBusy && !receiptCommitIsBusy}
      closeLabel={$_('addTransfer.close')}
      title={$_(
        dictation !== null
          ? 'addTransfer.dictation.title'
          : receiptLaunch === null
            ? 'addTransfer.title'
            : 'addTransfer.receipt.launch.title',
      )}
      onClose={handleClose}
    >
      <form
        bind:this={formElement}
        class="add-transfer-form"
        data-testid="add-transfer-form"
        aria-busy={isSubmitting || isOptionsLoading || saveIsBusy || receiptCaptureIsBusy}
        on:submit|preventDefault={handleSubmit}
        on:input={clearValidation}
        on:change={clearValidation}
      >
        <TransferCommitStatus
          {receiptCommitState}
          {isOptionsLoading}
          {effectiveFormError}
          {isOffline}
          {saveState}
          {remoteCommitRecoveryIsRequired}
          {validationErrors}
          {retryReceiptUpload}
          {resolveReceiptConflict}
          {retryReceiptAfterConflict}
          {retryReceiptLocalCommitRecovery}
        />

        {#if requestNotice !== null}
          <p class="add-transfer-form__notice" role="status" data-testid="add-request-notice">
            {$_(`addTransfer.request.${requestNotice}`)}
          </p>
        {/if}

        {#if dictation !== null}
          {#key dictation}
            <DictationPanel
              resolveConfiguration={resolveDictationConfiguration}
              {optionsState}
              {isOffline}
              initialText={dictation.initialText}
              onFilled={handleDictationFilled}
            />
          {/key}
        {:else if dictatedText !== null}
          <DictatedTextCard
            text={dictatedText}
            missingFields={missingDictatedFields}
            disabled={controlsAreDisabled}
            onEdit={() => openDictation(dictatedText ?? '')}
            onRepeat={() => openDictation()}
          />
        {:else}
          <ReceiptCapturePanel
            launch={receiptLaunch}
            {pasteReceipt}
            openDictation={() => openDictation()}
            dictationIsDisabled={controlsAreDisabled}
            {receiptCaptureIsDisabled}
            {receiptFileSelectionIsDisabled}
            {receiptWorkflowIsActive}
            {receiptPreparationState}
            {receiptCaptureController}
            {displayedReceiptSteps}
            {receiptSourceAccountOptions}
            {handleReceiptFileChange}
            {handleReceiptFileCancel}
            {openReceiptCapture}
            {handleReceiptSourceAccountChange}
            receiptCategoryOptions={optionsState.categoryOptions}
            reviewIsDisabled={submitIsDisabled || receiptCaptureIsBusy}
            sourceIsDisabled={sourceAccountIsDisabled || receiptCommitIsBusy || isOffline}
            {handleReceiptDraftChange}
            lastUsedSourceAccount={lastUsedReceiptSourceAccount}
            onSelectLastUsedSourceAccount={handleSelectLastUsedReceiptSourceAccount}
          />
        {/if}

        {#if dictation !== null}
          <div class="add-transfer-form__actions">
            <button
              type="button"
              class="app-button app-button--secondary add-transfer-form__action"
              data-testid="add-transfer-close"
              on:click={handleClose}
            >
              {$_('addTransfer.close')}
            </button>
            <button
              type="button"
              class="app-button app-button--secondary add-transfer-form__action"
              data-testid="dictation-manual"
              on:click={() => {
                dictation = null;
              }}
            >
              {$_('addTransfer.receipt.launch.manual')}
            </button>
          </div>
        {:else if receiptLaunch !== null && !receiptWorkflowIsActive}
          <div class="add-transfer-form__actions">
            <button
              type="button"
              class="app-button app-button--secondary add-transfer-form__action"
              data-testid="add-transfer-close"
              on:click={handleClose}
            >
              {$_('addTransfer.close')}
            </button>
            <button
              type="button"
              class="app-button app-button--secondary add-transfer-form__action"
              data-testid="receipt-launch-manual"
              on:click={() => {
                receiptLaunch = null;
                receiptInputErrorCode = null;
                receiptSetupError = null;
              }}
            >
              {$_('addTransfer.receipt.launch.manual')}
            </button>
          </div>
        {:else if !receiptWorkflowIsActive}
          <ManualTransferForm
            bind:fields
            {optionsState}
            {controlsAreDisabled}
            {sourceAccountIsDisabled}
            {clearValidation}
            lastUsedFromAccount={lastUsedManualFromAccount}
            lastUsedToAccount={lastUsedManualToAccount}
          />

          <div
            class="add-transfer-form__actions"
            class:add-transfer-form__actions--sticky={dictatedText !== null}
          >
            <button
              type="button"
              class="app-button app-button--secondary add-transfer-form__action"
              data-testid="add-transfer-close"
              disabled={isSubmitting || saveIsBusy || receiptCommitIsBusy}
              on:click={handleClose}
            >
              {$_('addTransfer.close')}
            </button>
            {#if saveState.canRetry}
              <button
                type="button"
                class="app-button app-button--primary add-transfer-form__action"
                data-testid="add-transfer-retry"
                disabled={saveIsBusy || isOffline}
                on:click={handleRetry}
              >
                {$_('addTransfer.save.retry')}
              </button>
            {:else if saveState.phase === 'conflict' || saveState.phase === 'conflict_syncing' || saveState.phase === 'local_commit_recovery_failed'}
              <button
                type="button"
                class="app-button app-button--primary add-transfer-form__action"
                data-testid="add-transfer-resolve-conflict"
                disabled={saveState.phase === 'conflict_syncing' || isOffline}
                on:click={handleResolveConflict}
              >
                {saveState.phase === 'conflict_syncing'
                  ? $_('addTransfer.save.conflictSyncingButton')
                  : $_('addTransfer.save.conflictAction')}
              </button>
            {:else}
              <button
                type="submit"
                class="app-button app-button--primary add-transfer-form__action"
                data-testid="add-transfer-submit"
                disabled={submitIsDisabled}
              >
                {saveIsBusy || isSubmitting ? $_('addTransfer.saving') : $_('addTransfer.submit')}
              </button>
            {/if}
          </div>
        {:else}
          <div class="add-transfer-form__actions">
            <button
              type="button"
              class="app-button app-button--secondary add-transfer-form__action"
              data-testid="add-transfer-close"
              disabled={isSubmitting || saveIsBusy || receiptCommitIsBusy}
              on:click={handleClose}
            >
              {$_('addTransfer.close')}
            </button>
            {#if receiptPreparationState.draft && ['processing', 'waiting_for_source', 'reviewing', 'ready_for_commit'].includes(receiptPreparationState.phase)}
              <button
                type="button"
                class="app-button app-button--primary add-transfer-form__action"
                data-testid="receipt-review-save"
                disabled={submitIsDisabled ||
                  receiptCaptureIsBusy ||
                  receiptPreparationState.phase === 'ready_for_commit'}
                on:click={handleReceiptSave}
              >
                {$_('addTransfer.receipt.review.save')}
              </button>
            {/if}
          </div>
        {/if}
      </form>
    </BottomSheet>
  {/if}
</section>
