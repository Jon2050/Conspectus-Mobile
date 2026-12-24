// Parses one-shot #/add parameters from shortcuts, share targets and external deep links.
import type { AddTransferPrefill } from '../transfers/addTransferPrefill';
import { resolveRouteFromHash } from './hashRouting';

export const SHARED_RECEIPT_ERROR_CODES = [
  'empty_file',
  'source_too_large',
  'unsupported_file',
  'shared_unavailable',
] as const;
export type SharedReceiptErrorCode = (typeof SHARED_RECEIPT_ERROR_CODES)[number];

export interface AddReceiptRequest {
  readonly mode: 'receipt';
  readonly preselectLastAccount: boolean;
  readonly hasSharedFile: boolean;
  readonly sharedErrorCode: SharedReceiptErrorCode | null;
}

export interface AddManualRequest {
  readonly mode: 'manual';
  readonly template: { readonly id: string } | { readonly index: number } | null;
  /** Null when no explicit field was supplied, so an existing draft is left untouched. */
  readonly prefill: Partial<AddTransferPrefill> | null;
}

export interface AddDictationRequest {
  readonly mode: 'dictate';
}

export type AddRouteRequest = AddReceiptRequest | AddManualRequest | AddDictationRequest;

const MAX_TEXT_LENGTH = 200;
const MAX_TEMPLATE_INDEX = 99;
const CATEGORY_PARAMETERS = ['category1Id', 'category2Id', 'category3Id'] as const;

const parseId = (value: string | null): number | null => {
  if (value === null || !/^[1-9]\d{0,15}$/u.test(value)) return null;
  const id = Number(value);
  return Number.isSafeInteger(id) ? id : null;
};

const parseText = (value: string | null): string | null => {
  const text = value?.replace(/\p{Cc}/gu, ' ').trim() ?? '';
  return text.length === 0 || text.length > MAX_TEXT_LENGTH ? null : text;
};

/** Accepts plain euro amounts such as 12, 12.5 or 12,34; grouping and signs are rejected. */
const parseEuroAmountCents = (value: string | null): number | null => {
  const match = /^(\d{1,9})(?:[.,](\d{1,2}))?$/u.exec(value?.trim() ?? '');
  if (match === null) return null;
  const cents = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
  return cents > 0 ? cents : null;
};

const parsePrefill = (parameters: URLSearchParams): Partial<AddTransferPrefill> | null => {
  const name = parseText(parameters.get('name'));
  const buyplace = parseText(parameters.get('buyplace'));
  const amountCents = parseEuroAmountCents(parameters.get('amount'));
  const fromAccountId = parseId(parameters.get('fromAccountId'));
  const toAccountId = parseId(parameters.get('toAccountId'));
  const categoryIds = CATEGORY_PARAMETERS.map((key) => parseId(parameters.get(key))).filter(
    (id): id is number => id !== null,
  );
  const prefill: Partial<AddTransferPrefill> = {
    ...(name === null ? {} : { name }),
    ...(buyplace === null ? {} : { buyplace }),
    ...(amountCents === null ? {} : { amountCents }),
    ...(fromAccountId === null ? {} : { fromAccountId }),
    ...(toAccountId === null ? {} : { toAccountId }),
    ...(categoryIds.length === 0 ? {} : { categoryIds }),
  };
  return Object.keys(prefill).length === 0 ? null : prefill;
};

const parseTemplate = (parameters: URLSearchParams): AddManualRequest['template'] => {
  const id = parseText(parameters.get('template'));
  if (id !== null) return { id };
  const index = parameters.get('templateIndex') ?? '';
  return /^\d{1,2}$/u.test(index) && Number(index) <= MAX_TEMPLATE_INDEX
    ? { index: Number(index) }
    : null;
};

/** Returns null for every other route and for #/add without a recognized parameter. */
export const parseAddRouteRequest = (hash: string): AddRouteRequest | null => {
  const queryStart = hash.indexOf('?');
  if (queryStart === -1 || resolveRouteFromHash(hash, 'accounts') !== 'add') return null;
  const parameters = new URLSearchParams(hash.slice(queryStart + 1));

  if (parameters.get('mode') === 'receipt') {
    const sharedError = parameters.get('shareError');
    return {
      mode: 'receipt',
      preselectLastAccount: parameters.get('preselectLast') === '1',
      hasSharedFile: parameters.get('shared') === '1',
      sharedErrorCode: SHARED_RECEIPT_ERROR_CODES.find((code) => code === sharedError) ?? null,
    };
  }

  if (parameters.get('mode') === 'dictate') return { mode: 'dictate' };

  const template = parseTemplate(parameters);
  const prefill = parsePrefill(parameters);
  return template === null && prefill === null && parameters.get('mode') !== 'manual'
    ? null
    : { mode: 'manual', template, prefill };
};

export const toTemplateHash = (templateId: string): string =>
  `#/add?template=${encodeURIComponent(templateId)}`;
