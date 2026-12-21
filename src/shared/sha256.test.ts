import { afterEach, describe, expect, it, vi } from 'vitest';

import { computeSha256Hex, isValidSha256Hex } from './sha256';

describe('sha256 helpers', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('computes lowercase 64-character SHA-256 hex digests for full and sliced views', async () => {
    await expect(computeSha256Hex(new Uint8Array())).resolves.toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    );

    const backingBuffer = new Uint8Array([0xff, 1, 2, 3, 0xee]).buffer;
    const slicedView = new Uint8Array(backingBuffer, 1, 3);
    const directBytes = Uint8Array.from([1, 2, 3]);

    const slicedDigest = await computeSha256Hex(slicedView);
    const directDigest = await computeSha256Hex(directBytes);

    expect(slicedDigest).toBe(directDigest);
    expect(isValidSha256Hex(slicedDigest)).toBe(true);
  });

  it('validates strict lowercase 64-hex SHA-256 format', () => {
    expect(isValidSha256Hex('a'.repeat(64))).toBe(true);
    expect(isValidSha256Hex('A'.repeat(64))).toBe(false);
    expect(isValidSha256Hex('a'.repeat(63))).toBe(false);
    expect(isValidSha256Hex('g'.repeat(64))).toBe(false);
    expect(isValidSha256Hex(null)).toBe(false);
  });

  it('returns undefined when WebCrypto subtle digest is unavailable or throws', async () => {
    vi.stubGlobal('crypto', {});
    await expect(computeSha256Hex(Uint8Array.from([1, 2, 3]))).resolves.toBeUndefined();

    vi.stubGlobal('crypto', {
      subtle: {
        digest: vi.fn(async () => {
          throw new Error('subtle failed');
        }),
      },
    });
    await expect(computeSha256Hex(Uint8Array.from([1, 2, 3]))).resolves.toBeUndefined();
  });
});
