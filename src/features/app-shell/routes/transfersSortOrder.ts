// Keeps the transfer-list presentation preference in this browser, independent of database writes.
import { notifySettingsChanged } from '@shared';
import type { TransfersRouteTransfer } from './transfersRouteController';

const TRANSFERS_SORT_ORDERS = ['oldest-first', 'newest-first'] as const;

export type TransfersSortOrder = (typeof TRANSFERS_SORT_ORDERS)[number];

export const DEFAULT_TRANSFERS_SORT_ORDER: TransfersSortOrder = 'oldest-first';

const STORAGE_KEY = 'conspectus.transfersSortOrder';

export const isTransfersSortOrder = (value: unknown): value is TransfersSortOrder =>
  TRANSFERS_SORT_ORDERS.some((order) => order === value);

export const readTransfersSortOrder = (): TransfersSortOrder => {
  try {
    if (
      typeof window !== 'undefined' &&
      window.localStorage.getItem(STORAGE_KEY) === 'newest-first'
    ) {
      return 'newest-first';
    }
  } catch {
    // Storage can be unavailable; preserve the existing oldest-first default.
  }
  return DEFAULT_TRANSFERS_SORT_ORDER;
};

export const saveTransfersSortOrder = (order: TransfersSortOrder): void => {
  try {
    window.localStorage.setItem(STORAGE_KEY, order);
    notifySettingsChanged();
  } catch {
    // Sorting remains usable for this view even when browser persistence is blocked.
  }
};

export const sortTransfers = (
  transfers: readonly TransfersRouteTransfer[],
  order: TransfersSortOrder,
): TransfersRouteTransfer[] => {
  const direction = order === 'newest-first' ? -1 : 1;
  return [...transfers].sort(
    (left, right) =>
      direction *
      (left.bookingDateEpochDay - right.bookingDateEpochDay || left.transferId - right.transferId),
  );
};
