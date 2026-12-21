// Computes and validates SHA-256 hex digests for local snapshot integrity checks.
const SHA256_HEX_PATTERN = /^[0-9a-f]{64}$/u;

export const isValidSha256Hex = (value: unknown): value is string =>
  typeof value === 'string' && SHA256_HEX_PATTERN.test(value);

const toDigestInput = (bytes: Uint8Array): Uint8Array<ArrayBuffer> => {
  if (
    bytes.buffer instanceof ArrayBuffer &&
    bytes.byteOffset === 0 &&
    bytes.byteLength === bytes.buffer.byteLength
  ) {
    return bytes as Uint8Array<ArrayBuffer>;
  }

  return new Uint8Array(bytes);
};

export const computeSha256Hex = async (bytes: Uint8Array): Promise<string | undefined> => {
  const subtle = globalThis.crypto?.subtle;
  if (subtle === undefined || typeof subtle.digest !== 'function') {
    return undefined;
  }

  try {
    const digestBuffer = await subtle.digest('SHA-256', toDigestInput(bytes));
    const digestBytes = new Uint8Array(digestBuffer);
    let hex = '';
    for (let index = 0; index < digestBytes.length; index += 1) {
      hex += digestBytes[index]!.toString(16).padStart(2, '0');
    }
    return hex;
  } catch {
    return undefined;
  }
};
