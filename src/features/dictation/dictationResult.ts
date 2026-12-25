// Turns a model answer into form fields; unusable values stay empty instead of failing the whole entry.
import { PRIMARY_INCOME_ACCOUNT_TYPE_ID, PRIMARY_SPENDINGS_ACCOUNT_TYPE_ID } from '@db';

import { formatAmountInputDigits } from '../transfers/addTransferAmountInput';
import {
  createInitialFormFields,
  isValidIsoDate,
  NO_CATEGORY_SELECTED,
  type AddTransferAccountOption,
  type AddTransferFormFields,
} from '../transfers/addTransferFormState';
import type { AddTransferOptionsState } from '../transfers/transferOptions';

type DictationOptions = Pick<
  AddTransferOptionsState,
  'fromAccountOptions' | 'toAccountOptions' | 'categoryOptions'
>;

const MAX_TEXT_LENGTH = 200;
const MAX_CATEGORIES = 3;

const isPrimaryAccount = ({ accountTypeId }: AddTransferAccountOption): boolean =>
  accountTypeId === PRIMARY_INCOME_ACCOUNT_TYPE_ID ||
  accountTypeId === PRIMARY_SPENDINGS_ACCOUNT_TYPE_ID;

/** Primary income and spendings are implied by the booking direction and never dictated. */
export const listOwnAccounts = (options: DictationOptions): readonly AddTransferAccountOption[] =>
  options.fromAccountOptions.filter((account) => !isPrimaryAccount(account));

const parseObject = (raw: string): Record<string, unknown> | null => {
  // Some models wrap the object in Markdown or add a sentence despite the instructions.
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start === -1 || end < start) return null;
  try {
    const value: unknown = JSON.parse(raw.slice(start, end + 1));
    return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
};

const readText = (value: unknown): string =>
  typeof value === 'string' ? value.replace(/\s+/gu, ' ').trim().slice(0, MAX_TEXT_LENGTH) : '';

/** Accepts 7,68 · 7.68 · 1.250 · 1.250,00 € · 1,250.00 and JSON numbers; anything else is no amount. */
const readAmountCents = (value: unknown): number | null => {
  const text = (typeof value === 'number' ? value.toFixed(2) : readText(value))
    .replace(/€|eur(?:o)?|\s/giu, '')
    // Only unmistakable grouping is removed; 0.500 or 7,500 would otherwise grow a thousandfold.
    .replace(/^[1-9]\d{0,2}(?:\.\d{3})+(?=,|$)/u, (euros) => euros.replaceAll('.', ''))
    .replace(/^[1-9]\d{0,2}(?:,\d{3})+(?=\.)/u, (euros) => euros.replaceAll(',', ''));
  const match = /^(\d{1,9})(?:[.,](\d{1,2}))?$/u.exec(text);
  if (match === null) return null;
  const cents = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
  return cents > 0 ? cents : null;
};

const toWords = (name: string): readonly string[] =>
  name.toLocaleLowerCase('de').match(/[\p{L}\p{N}]+/gu) ?? [];

/**
 * Finds the one option a possibly abbreviated or misspaced name refers to. Several equally good
 * options are no match, because guessing would silently book to the wrong one.
 */
const findByName = <T extends { readonly name: string }>(
  value: unknown,
  options: readonly T[],
): T | null => {
  const words = toWords(readText(value));
  if (words.length === 0) return null;
  const isSame = (option: T): boolean => toWords(option.name).join('') === words.join('');
  const includesWords = (option: T): boolean => {
    const optionWords = toWords(option.name);
    return (
      words.every((word) => optionWords.includes(word)) ||
      (optionWords.length > 0 && optionWords.every((word) => words.includes(word)))
    );
  };
  for (const matches of [(option: T) => option.name === value, isSame, includesWords]) {
    const found = options.filter(matches);
    if (found.length > 0) return found.length === 1 ? found[0]! : null;
  }
  return null;
};

/** Returns null when the answer contains nothing that could fill the form. */
export const readDictationResult = (
  raw: string,
  options: DictationOptions,
): AddTransferFormFields | null => {
  const answer = parseObject(raw);
  if (answer === null) return null;

  const name = readText(answer.name);
  const buyplace = readText(answer.buyplace);
  const amountCents = readAmountCents(answer.amount);
  if (name === '' && buyplace === '' && amountCents === null) return null;

  const ownAccounts = listOwnAccounts(options);
  const accountId = findByName(answer.account, ownAccounts)?.accountId ?? null;
  const targetAccountId = findByName(answer.targetAccount, ownAccounts)?.accountId ?? null;
  const findPrimary = (
    accounts: readonly AddTransferAccountOption[],
    typeId: number,
  ): number | null =>
    accounts.find((account) => account.accountTypeId === typeId)?.accountId ?? null;
  const [fromAccountId, toAccountId] =
    answer.kind === 'income'
      ? [findPrimary(options.fromAccountOptions, PRIMARY_INCOME_ACCOUNT_TYPE_ID), accountId]
      : answer.kind === 'transfer'
        ? [accountId, targetAccountId === accountId ? null : targetAccountId]
        : answer.kind === 'expense'
          ? [accountId, findPrimary(options.toAccountOptions, PRIMARY_SPENDINGS_ACCOUNT_TYPE_ID)]
          : // Without a known direction the accounts stay visibly empty.
            [null, null];

  const categoryNames = Array.isArray(answer.categoryNames) ? answer.categoryNames : [];
  const categoryIds = [
    ...new Set(
      categoryNames.flatMap(
        (category) => findByName(category, options.categoryOptions)?.categoryId ?? [],
      ),
    ),
  ].slice(0, MAX_CATEGORIES);

  const initial = createInitialFormFields();
  return {
    date:
      typeof answer.date === 'string' && isValidIsoDate(answer.date) ? answer.date : initial.date,
    name,
    buyplace,
    amount: amountCents === null ? '' : formatAmountInputDigits(`${amountCents}`),
    fromAccountId,
    toAccountId,
    category1Id: categoryIds[0] ?? NO_CATEGORY_SELECTED,
    category2Id: categoryIds[1] ?? NO_CATEGORY_SELECTED,
    category3Id: categoryIds[2] ?? NO_CATEGORY_SELECTED,
  };
};
