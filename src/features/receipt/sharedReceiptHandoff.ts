// Hands one shared receipt from the service worker to the app; reading it always deletes it.
const DATABASE_NAME = 'conspectus-shared-receipt';
const STORE_NAME = 'pending';
const PENDING_KEY = 'receipt';
export const SHARED_RECEIPT_MAX_AGE_MS = 10 * 60 * 1000;

interface PendingSharedReceipt {
  readonly bytes: ArrayBuffer;
  readonly name: string;
  readonly type: string;
  readonly storedAt: number;
}

const openDatabase = (): Promise<IDBDatabase> =>
  new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE_NAME);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

/** Runs one read-write transaction and resolves only after it has committed. */
const runTransaction = async <Result>(
  operation: (store: IDBObjectStore) => IDBRequest<Result>,
): Promise<Result> => {
  const database = await openDatabase();
  try {
    return await new Promise<Result>((resolve, reject) => {
      const transaction = database.transaction(STORE_NAME, 'readwrite');
      const request = operation(transaction.objectStore(STORE_NAME));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    database.close();
  }
};

export const storeSharedReceipt = async (file: File): Promise<void> => {
  const pending: PendingSharedReceipt = {
    bytes: await file.arrayBuffer(),
    name: file.name,
    type: file.type,
    storedAt: Date.now(),
  };
  await runTransaction((store) => store.put(pending, PENDING_KEY));
};

/** Returns the pending file once, or null when it is missing, expired or unreadable. */
export const takeSharedReceipt = async (): Promise<File | null> => {
  try {
    const pending = await runTransaction<PendingSharedReceipt | undefined>((store) => {
      const request = store.get(PENDING_KEY);
      store.delete(PENDING_KEY);
      return request;
    });
    return pending === undefined || Date.now() - pending.storedAt > SHARED_RECEIPT_MAX_AGE_MS
      ? null
      : new File([pending.bytes], pending.name, { type: pending.type });
  } catch {
    return null;
  }
};

export const discardSharedReceipt = async (): Promise<void> => {
  try {
    await runTransaction((store) => store.delete(PENDING_KEY));
  } catch (error) {
    console.warn('Discarding a pending shared receipt failed.', error);
  }
};
