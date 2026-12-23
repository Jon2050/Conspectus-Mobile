// Receipt-specific public names for the common transfer persistence controller.
export {
  type TransferCommitContext as ReceiptTransferCommitContext,
  type TransferCommitController as ReceiptTransferCommitController,
  type TransferCommitState as ReceiptTransferCommitState,
  type TransferCommitPhase as ReceiptTransferCommitPhase,
  type TransferCommitErrorCode as ReceiptTransferCommitErrorCode,
  type TransferCommitError as ReceiptTransferCommitError,
  type TransferCommitTranslator as ReceiptTransferCommitTranslator,
} from './transferCommitController';

import { appToastStore, type ToastStore } from '@shared';
import { validatePreparedReceiptTransferCommands } from '../receipt';
import { createTransferCommitController } from './transferCommitController';
import {
  createAppTransferSaveExportService,
  type TransferBatchSaveExportService,
} from './transferSaveExportService';
import {
  createAppDatabaseConflictRecoveryService,
  type DatabaseConflictRecoveryService,
} from './databaseConflictRecoveryService';
import { appLastUsedAccountsStore, type LastUsedAccountsStore } from './lastUsedAccountsStore';

export const createReceiptTransferCommitController = (
  service: TransferBatchSaveExportService = createAppTransferSaveExportService(),
  recovery: DatabaseConflictRecoveryService = createAppDatabaseConflictRecoveryService(),
  toasts: Pick<ToastStore, 'show'> = appToastStore,
  lastUsedAccountsStore: Pick<LastUsedAccountsStore, 'recordForContext'> = appLastUsedAccountsStore,
) =>
  createTransferCommitController(
    service,
    recovery,
    toasts,
    validatePreparedReceiptTransferCommands,
    ({ contextKey, commands }) => {
      const sourceAccountId = commands[0]?.fromAccountId;
      if (sourceAccountId !== undefined) {
        lastUsedAccountsStore.recordForContext(contextKey, {
          receiptSourceAccountId: sourceAccountId,
        });
      }
    },
  );
