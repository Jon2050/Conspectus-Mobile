// Verifies tolerant matching of model answers against the user's accounts and categories.
import { describe, expect, it } from 'vitest';

import { getTodayIsoDate } from '../transfers/addTransferFormState';
import { readDictationResult } from './dictationResult';

const account = (accountId: number, name: string, accountTypeId = 3) => ({
  accountId,
  name,
  accountTypeId,
});
const OWN_ACCOUNTS = [
  account(10, 'N26'),
  account(11, 'Girokonto Sparkasse'),
  account(12, 'Bargeld'),
  account(13, 'Sparkonto A'),
  account(14, 'Sparkonto B'),
];
const OPTIONS = {
  fromAccountOptions: [account(1, 'Einnahmen', 1), ...OWN_ACCOUNTS],
  toAccountOptions: [account(2, 'Ausgaben', 2), ...OWN_ACCOUNTS],
  categoryOptions: [
    { categoryId: 20, name: 'Einkauf' },
    { categoryId: 21, name: 'Restaurant, Bar, Bäcker' },
    { categoryId: 22, name: 'Süßigkeiten' },
    { categoryId: 23, name: 'Auto, Tanken' },
  ],
};
const ANSWER = {
  kind: 'expense',
  date: '2026-12-23',
  amount: '7,68',
  name: 'Kaffee und Kuchen',
  buyplace: 'Bäcker',
  account: 'N26',
  targetAccount: null,
  categoryNames: ['Einkauf', 'Restaurant, Bar, Bäcker'],
};
const read = (overrides: Record<string, unknown> = {}) =>
  readDictationResult(JSON.stringify({ ...ANSWER, ...overrides }), OPTIONS);

describe('readDictationResult', () => {
  it('fills every form field of an expense', () => {
    expect(read()).toEqual({
      date: '2026-12-23',
      name: 'Kaffee und Kuchen',
      buyplace: 'Bäcker',
      amount: '7,68€',
      fromAccountId: 10,
      toAccountId: 2,
      category1Id: 20,
      category2Id: 21,
      category3Id: -1,
    });
  });

  it('derives both accounts from the booking direction', () => {
    expect(read({ kind: 'income' })).toMatchObject({ fromAccountId: 1, toAccountId: 10 });
    expect(
      read({ kind: 'transfer', account: 'Girokonto Sparkasse', targetAccount: 'Bargeld' }),
    ).toMatchObject({ fromAccountId: 11, toAccountId: 12 });
    expect(read({ kind: 'transfer', targetAccount: 'N26' })).toMatchObject({
      fromAccountId: 10,
      toAccountId: null,
    });
  });

  it.each([undefined, null, 'umbuchung'])('leaves both accounts empty for the kind %j', (kind) => {
    expect(read({ kind })).toMatchObject({ fromAccountId: null, toAccountId: null });
  });

  it.each([
    ['n 26', 10],
    ['Sparkasse', 11],
    ['Mein Bargeld', 12],
    ['Sparkonto', null],
    ['Kreditkarte', null],
    [null, null],
  ])('resolves the account %j to %j without guessing', (name, accountId) => {
    expect(read({ account: name })?.fromAccountId).toBe(accountId);
  });

  it('accepts shortened categories and drops unknown or repeated ones', () => {
    expect(
      read({ categoryNames: ['restaurant, bar', 'Restaurant, Bar, Bäcker', 'Urlaub', 'Tanken'] }),
    ).toMatchObject({ category1Id: 21, category2Id: 23, category3Id: -1 });
  });

  it.each([
    ['1.250,00 €', '1250,00€'],
    ['7.68', '7,68€'],
    ['12,5 Euro', '12,50€'],
    ['1.250', '1250,00€'],
    ['1,250.50', '1250,50€'],
    [1250, '1250,00€'],
    ['0.500', ''],
    ['7,500', ''],
    ['-5,00', ''],
    ['etwa zehn', ''],
    [null, ''],
  ])('reads the amount %j as %j', (amount, expected) => {
    expect(read({ amount })?.amount).toBe(expected);
  });

  it('falls back to today for an impossible date', () => {
    expect(read({ date: '2026-02-30' })?.date).toBe(getTodayIsoDate());
  });

  it('reads an answer wrapped in Markdown', () => {
    expect(
      readDictationResult(`Hier:\n\`\`\`json\n${JSON.stringify(ANSWER)}\n\`\`\``, OPTIONS)?.name,
    ).toBe('Kaffee und Kuchen');
  });

  it('reports answers without any usable content', () => {
    expect(readDictationResult('Das habe ich nicht verstanden.', OPTIONS)).toBeNull();
    expect(read({ name: null, amount: null, buyplace: null })).toBeNull();
  });
});
