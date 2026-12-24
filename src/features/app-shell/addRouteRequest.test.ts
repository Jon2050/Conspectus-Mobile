// Verifies defensive parsing of shortcut, share-target and deep-link parameters on #/add.
import { describe, expect, it } from 'vitest';

import { DICTATE_TRANSFER_HASH, NEW_TRANSFER_HASH, RECEIPT_SCAN_HASH } from '../pwaEntryPoints';
import { parseAddRouteRequest, toTemplateHash } from './addRouteRequest';

describe('parseAddRouteRequest', () => {
  it.each([
    '',
    '#/add',
    '#/add?',
    '#/add?unknown=1',
    '#/settings?mode=receipt',
    '#code=a?mode=receipt',
  ])('ignores %j', (hash) => {
    expect(parseAddRouteRequest(hash)).toBeNull();
  });

  it('reads the receipt shortcut and keeps shares free of account preselection', () => {
    expect(parseAddRouteRequest(RECEIPT_SCAN_HASH)).toEqual({
      mode: 'receipt',
      preselectLastAccount: true,
      hasSharedFile: false,
      sharedErrorCode: null,
    });
    expect(parseAddRouteRequest('#/add?mode=receipt&shared=1')).toMatchObject({
      preselectLastAccount: false,
      hasSharedFile: true,
    });
  });

  it('accepts only known share errors', () => {
    expect(parseAddRouteRequest('#/add?mode=receipt&shareError=source_too_large')).toMatchObject({
      sharedErrorCode: 'source_too_large',
    });
    expect(parseAddRouteRequest('#/add?mode=receipt&shareError=<b>')).toMatchObject({
      sharedErrorCode: null,
    });
  });

  it('opens a plain transfer without supplying values that would replace a draft', () => {
    expect(parseAddRouteRequest(NEW_TRANSFER_HASH)).toEqual({
      mode: 'manual',
      template: null,
      prefill: null,
    });
  });

  it('opens the dictation view', () => {
    expect(parseAddRouteRequest(DICTATE_TRANSFER_HASH)).toEqual({ mode: 'dictate' });
  });

  it('round-trips template IDs and reads zero-based template slots', () => {
    expect(parseAddRouteRequest(toTemplateHash('a&b=ä 1'))).toMatchObject({
      template: { id: 'a&b=ä 1' },
    });
    expect(parseAddRouteRequest('#/add?templateIndex=1')).toMatchObject({ template: { index: 1 } });
    expect(parseAddRouteRequest('#/add?templateIndex=-1')).toBeNull();
  });

  it('reads explicit fields', () => {
    expect(
      parseAddRouteRequest(
        '#/add?name=Wocheneinkauf&buyplace=REWE+City&amount=12,5&fromAccountId=3&toAccountId=2&category1Id=10&category3Id=12',
      ),
    ).toEqual({
      mode: 'manual',
      template: null,
      prefill: {
        name: 'Wocheneinkauf',
        buyplace: 'REWE City',
        amountCents: 1250,
        fromAccountId: 3,
        toAccountId: 2,
        categoryIds: [10, 12],
      },
    });
  });

  it.each(['-5', '0', '1.234,56', '12,345', '1e3', 'NaN'])(
    'drops the invalid amount %s but keeps valid fields',
    (amount) => {
      expect(parseAddRouteRequest(`#/add?name=Miete&amount=${amount}`)).toMatchObject({
        prefill: { name: 'Miete' },
      });
      expect(parseAddRouteRequest(`#/add?amount=${amount}`)).toBeNull();
    },
  );

  it.each(['0', '-1', '1.5', '99999999999999999', 'abc'])('drops the invalid ID %s', (id) => {
    expect(parseAddRouteRequest(`#/add?fromAccountId=${id}&category1Id=${id}`)).toBeNull();
  });
});
