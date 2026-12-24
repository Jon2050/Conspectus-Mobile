// Verifies prefill resolution and template validation against changing database options.
import { describe, expect, it } from 'vitest';

import { createInitialFormFields, NO_CATEGORY_SELECTED } from './addTransferFormState';
import { resolveAddTransferPrefill, type AddTransferPrefill } from './addTransferPrefill';
import { getInvalidTransferTemplateFields } from './transferTemplateValidation';

const OPTIONS = {
  fromAccountOptions: [
    { accountId: 1, name: 'Einnahmen', accountTypeId: 1 },
    { accountId: 3, name: 'Girokonto', accountTypeId: 3 },
  ],
  toAccountOptions: [
    { accountId: 2, name: 'Ausgaben', accountTypeId: 2 },
    { accountId: 3, name: 'Girokonto', accountTypeId: 3 },
  ],
  categoryOptions: [
    { categoryId: 10, name: 'Lebensmittel' },
    { categoryId: 11, name: 'Drogerie' },
  ],
};

const PREFILL: AddTransferPrefill = {
  name: 'Einkauf',
  buyplace: 'REWE',
  amountCents: 1250,
  fromAccountId: 3,
  toAccountId: 2,
  categoryIds: [10, 11],
};

describe('resolveAddTransferPrefill', () => {
  it('fills the form with today and all available references', () => {
    expect(resolveAddTransferPrefill(PREFILL, OPTIONS)).toEqual({
      fields: {
        ...createInitialFormFields(),
        name: 'Einkauf',
        buyplace: 'REWE',
        amount: '12,50€',
        fromAccountId: 3,
        toAccountId: 2,
        category1Id: 10,
        category2Id: 11,
        category3Id: NO_CATEGORY_SELECTED,
      },
      hasUnavailableReferences: false,
    });
  });

  it.each([{ fromAccountId: 99 }, { toAccountId: 99 }, { categoryIds: [99, 11] }])(
    'omits deleted references and reports them: %o',
    (stale) => {
      const { fields, hasUnavailableReferences } = resolveAddTransferPrefill(
        { ...PREFILL, ...stale },
        OPTIONS,
      );

      expect(hasUnavailableReferences).toBe(true);
      expect(Object.values(fields)).not.toContain(99);
    },
  );
});

describe('getInvalidTransferTemplateFields', () => {
  const named = { ...createInitialFormFields(), name: 'Miete' };

  it('requires only a valid name', () => {
    expect(getInvalidTransferTemplateFields(named, OPTIONS)).toEqual([]);
    expect(getInvalidTransferTemplateFields({ ...named, name: 'ab' }, OPTIONS)).toEqual(['name']);
  });

  it('rejects filled values that could never be saved as a transfer', () => {
    expect(
      getInvalidTransferTemplateFields(
        { ...named, amount: '0,00€', fromAccountId: 1, toAccountId: 2 },
        OPTIONS,
      ),
    ).toEqual(['amount', 'fromAccountId', 'toAccountId']);
  });
});
