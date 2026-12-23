// Provides formatting utilities for monetary amounts and epoch-day dates.
import { MILLIS_PER_DAY } from './utils';

export type AmountSemantic = 'positive' | 'negative' | 'neutral';

export const deriveAmountSemantic = (amountCents: number): AmountSemantic => {
  if (amountCents > 0) {
    return 'positive';
  }

  if (amountCents < 0) {
    return 'negative';
  }

  return 'neutral';
};

export const formatAmountDisplay = (
  amountCents: number,
  semantic: AmountSemantic,
  locale?: string | null,
): string => {
  const value = Math.abs(amountCents) / 100;
  const formatted = new Intl.NumberFormat(locale || 'de-DE', {
    style: 'currency',
    currency: 'EUR',
  }).format(value);

  if (semantic === 'positive') return `+${formatted}`;
  if (semantic === 'negative') return `-${formatted}`;
  return formatted;
};

export const formatEpochDayToDate = (epochDay: number, locale?: string | null): string => {
  const date = new Date(epochDay * MILLIS_PER_DAY);
  return new Intl.DateTimeFormat(locale || 'de-DE', {
    month: 'long',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(date);
};
