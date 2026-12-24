// Verifies template persistence, context isolation and tolerance for damaged browser storage.
import { get } from 'svelte/store';
import { describe, expect, it } from 'vitest';

import {
  createManualTransferTemplateStore,
  type ManualTransferTemplate,
  type ManualTransferTemplateStorageAdapter,
} from './manualTransferTemplateStore';

const STORAGE_KEY = 'conspectus.manualTransferTemplates';
const CONTEXT = JSON.stringify(['account-1', 'drive-1', 'item-1']);
const OTHER_CONTEXT = JSON.stringify(['account-2', 'drive-1', 'item-1']);

const createStorage = (initial?: string): ManualTransferTemplateStorageAdapter => {
  const data = new Map<string, string>(initial === undefined ? [] : [[STORAGE_KEY, initial]]);
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
    removeItem: (key) => void data.delete(key),
  };
};

const template = (id: string, name = `Vorlage ${id}`): ManualTransferTemplate => ({
  id,
  name,
  buyplace: 'REWE',
  amountCents: 1250,
  fromAccountId: 3,
  toAccountId: null,
  categoryIds: [10, 11],
});

describe('manualTransferTemplateStore', () => {
  it('persists templates in order per context and edits them in place', () => {
    const storage = createStorage();
    const store = createManualTransferTemplateStore(storage);
    store.save(CONTEXT, template('a'));
    store.save(CONTEXT, template('b'));
    store.save(OTHER_CONTEXT, template('c'));
    store.save(CONTEXT, template('a', 'Geändert'));

    const reloaded = get(createManualTransferTemplateStore(storage));
    expect(reloaded[CONTEXT]).toEqual([template('a', 'Geändert'), template('b')]);
    expect(reloaded[OTHER_CONTEXT]).toEqual([template('c')]);
  });

  it('removes single templates and clears every context on local reset', () => {
    const storage = createStorage();
    const store = createManualTransferTemplateStore(storage);
    store.save(CONTEXT, template('a'));
    store.save(CONTEXT, template('b'));
    store.save(OTHER_CONTEXT, template('c'));

    store.remove(CONTEXT, 'a');
    expect(get(store)[CONTEXT]).toEqual([template('b')]);

    store.clearAll();
    expect(get(store)).toEqual({});
    expect(get(createManualTransferTemplateStore(storage))).toEqual({});
  });

  it('keeps templates another tab saved in the meantime', () => {
    const storage = createStorage();
    const firstTab = createManualTransferTemplateStore(storage);
    const secondTab = createManualTransferTemplateStore(storage);
    firstTab.save(CONTEXT, template('a'));
    secondTab.save(CONTEXT, template('b'));

    expect(get(secondTab)[CONTEXT]).toEqual([template('a'), template('b')]);
  });

  it('drops damaged entries and values without losing valid templates', () => {
    const store = createManualTransferTemplateStore(
      createStorage(
        JSON.stringify({
          version: 1,
          templatesByContext: {
            [CONTEXT]: [
              null,
              { id: 'no-name' },
              {
                ...template('a'),
                amountCents: -5,
                fromAccountId: '3',
                categoryIds: [1, 'x', 2, 3, 4],
              },
            ],
          },
        }),
      ),
    );

    expect(get(store)[CONTEXT]).toEqual([
      { ...template('a'), amountCents: null, fromAccountId: null, categoryIds: [1, 2, 3] },
    ]);
  });

  it.each(['{', 'null', '{"version":2,"templatesByContext":{}}'])(
    'starts empty for unreadable storage %s',
    (raw) => {
      expect(get(createManualTransferTemplateStore(createStorage(raw)))).toEqual({});
    },
  );

  it('reports a failed write and keeps the previous templates', () => {
    const storage = createStorage();
    const store = createManualTransferTemplateStore({
      ...storage,
      setItem: () => {
        throw new DOMException('Full', 'QuotaExceededError');
      },
    });

    expect(store.save(CONTEXT, template('a'))).toBe(false);
    expect(get(store)).toEqual({});
  });
});
