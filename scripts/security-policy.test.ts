// Verifies canonical CSP comparison and Apache header extraction for deployment checks.
import { describe, expect, it } from 'vitest';

import {
  assertCspEquivalent,
  assertDeployedCsp,
  DOCUMENT_CSP,
  extractApacheHeaderValue,
  extractCspMetaContent,
} from './security-policy.mjs';

describe('security policy helpers', () => {
  it('permits ephemeral receipt blob images without enabling blob scripts', () => {
    expect(DOCUMENT_CSP).toContain("img-src 'self' data: blob:");
    expect(DOCUMENT_CSP).not.toMatch(/script-src[^;]*blob:/u);
    expect(() =>
      assertCspEquivalent(DOCUMENT_CSP.replace(' blob:', ''), DOCUMENT_CSP, 'Receipt fallback'),
    ).toThrow('does not match');
  });
  it('treats directive and source ordering as equivalent', () => {
    expect(() =>
      assertCspEquivalent(
        "script-src 'wasm-unsafe-eval' 'self'; default-src 'self'",
        "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'",
        'Test policy',
      ),
    ).not.toThrow();
  });

  it('rejects a policy that omits a required source', () => {
    expect(() =>
      assertCspEquivalent(
        DOCUMENT_CSP.replace(" 'wasm-unsafe-eval'", ''),
        DOCUMENT_CSP,
        'Test policy',
      ),
    ).toThrow('does not match the canonical security policy');
  });

  it('rejects a policy that blocks the OpenRouter API origin', () => {
    expect(() =>
      assertCspEquivalent(
        DOCUMENT_CSP.replace(' https://openrouter.ai', ''),
        DOCUMENT_CSP,
        'Test policy',
      ),
    ).toThrow('does not match the canonical security policy');
  });

  it('accepts the policy of a retained production artifact only for deployed checks', () => {
    const releasedPolicy =
      "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; img-src 'self' data: blob:; font-src 'self' https://fonts.gstatic.com; connect-src 'self' https://login.microsoftonline.com https://graph.microsoft.com https://*.1drv.com https://*.microsoftpersonalcontent.com https://openrouter.ai; frame-src 'self' https://login.microsoftonline.com; worker-src 'self'; manifest-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'";

    expect(() => assertDeployedCsp(releasedPolicy, 'Live policy')).not.toThrow();
    expect(() => assertCspEquivalent(releasedPolicy, DOCUMENT_CSP, 'Build policy')).toThrow();
    expect(() => assertDeployedCsp(`${releasedPolicy} https://example.com`, 'Live policy')).toThrow(
      'does not match the canonical security policy',
    );
  });

  it('extracts the CSP meta value from HTML', () => {
    const html = `<meta http-equiv="Content-Security-Policy" content="${DOCUMENT_CSP}" />`;

    expect(extractCspMetaContent(html)).toBe(DOCUMENT_CSP);
  });

  it('extracts an Apache response header value', () => {
    const htaccess = 'Header always set X-Content-Type-Options "nosniff"';

    expect(extractApacheHeaderValue(htaccess, 'X-Content-Type-Options')).toBe('nosniff');
  });
});
