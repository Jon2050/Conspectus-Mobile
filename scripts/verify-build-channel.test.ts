import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { DOCUMENT_CSP, PRODUCTION_CSP } from './security-policy.mjs';

const thisFilePath = fileURLToPath(import.meta.url);
const scriptsDirectoryPath = path.dirname(thisFilePath);
const repositoryRootPath = path.resolve(scriptsDirectoryPath, '..');
const verifyScriptPath = path.resolve(scriptsDirectoryPath, 'verify-build-channel.mjs');

const createFixtureDirectory = () => mkdtempSync(path.join(tmpdir(), 'verify-build-channel-'));

const writeText = (filePath: string, value: string) => {
  mkdirSync(path.dirname(filePath), { recursive: true });
  writeFileSync(filePath, value, 'utf8');
};

type DistFixtureOptions = {
  includeCspMeta?: boolean;
  includeHtaccess?: boolean;
  cspMetaContent?: string;
};

const VALID_HTACCESS = `DirectoryIndex index.html

<IfModule mod_headers.c>
  Header always set Content-Security-Policy "${PRODUCTION_CSP}"
  Header always set X-Content-Type-Options "nosniff"
  Header always set Referrer-Policy "strict-origin-when-cross-origin"
</IfModule>`;

const VALID_SERVICE_WORKER = 'register(new Route(bind("index.html")))';
const VALID_PREVIEW_SERVICE_WORKER = 'register(new Route(bind("index.html")))';
const VALID_BUILD_INFO = {
  version: '1.1.0',
  commitSha: '1234567890abcdef1234567890abcdef12345678',
  buildTimeUtc: '2026-10-21T10:20:30Z',
};
const VALID_MANIFEST_ICONS = [
  { src: 'icons/moneysack192x192.png', sizes: '192x192', purpose: 'any' },
  { src: 'icons/moneysack512x512.png', sizes: '512x512', purpose: 'any maskable' },
  { src: 'icons/moneysack-maskable192x192.png', sizes: '192x192', purpose: 'maskable' },
];

const createDistFixture = (
  fixtureRootPath: string,
  jsAssetContent: string,
  options: DistFixtureOptions = {},
) => {
  const distPath = path.join(fixtureRootPath, 'dist');
  const basePath = '/test-app/';
  const includeCspMeta = options.includeCspMeta ?? true;
  const cspMetaContent = options.cspMetaContent ?? DOCUMENT_CSP;
  const cspMetaTag = includeCspMeta
    ? `<meta http-equiv="Content-Security-Policy" content="${cspMetaContent}" />`
    : '';

  writeText(
    path.join(distPath, 'index.html'),
    `<!doctype html>
<html lang="en">
  <head>
    ${cspMetaTag}
    <link rel="manifest" href="${basePath}manifest.webmanifest" />
    <link rel="stylesheet" href="${basePath}assets/index.css" />
  </head>
  <body>
    <div id="app"></div>
    <script type="module" src="${basePath}assets/index.js"></script>
  </body>
</html>`,
  );

  writeText(
    path.join(distPath, 'manifest.webmanifest'),
    JSON.stringify(
      {
        name: 'Conspectus Mobile',
        start_url: basePath,
        scope: basePath,
        icons: VALID_MANIFEST_ICONS,
      },
      null,
      2,
    ),
  );

  writeText(path.join(distPath, 'assets', 'index.css'), '.app { color: #111; }');
  writeText(
    path.join(distPath, 'assets', 'index.js'),
    `${jsAssetContent}\nconst buildInfo = ${JSON.stringify(VALID_BUILD_INFO)};`,
  );
  writeText(path.join(distPath, 'build-info.json'), JSON.stringify(VALID_BUILD_INFO));
  writeText(path.join(distPath, 'sw.js'), VALID_SERVICE_WORKER);
  if (options.includeHtaccess ?? true) {
    writeText(path.join(distPath, '.htaccess'), VALID_HTACCESS);
  }
  return distPath;
};

const runVerifier = (args: string[]) =>
  spawnSync('node', [verifyScriptPath, ...args], {
    cwd: repositoryRootPath,
    encoding: 'utf8',
  });

describe('verify-build-channel script', () => {
  it.each(['1.1.1-dev+12345678', '1.1.0+12345678'])(
    'rejects production version suffixes even when metadata matches the bundle: %s',
    (version) => {
      const fixturePath = createFixtureDirectory();
      try {
        const distPath = createDistFixture(
          fixturePath,
          "navigator.serviceWorker.register('/test-app/sw.js', { scope: '/test-app/' });",
        );
        const info = { ...VALID_BUILD_INFO, version };
        writeText(path.join(distPath, 'build-info.json'), JSON.stringify(info));
        writeText(
          path.join(distPath, 'assets', 'identity.js'),
          `const info = ${JSON.stringify(info)};`,
        );
        const result = runVerifier([
          '--dist',
          distPath,
          '--channel',
          'production',
          '--base',
          '/test-app/',
        ]);
        expect(result.status).toBe(1);
        expect(result.stderr).toContain('production requires X.Y.Z');
      } finally {
        rmSync(fixturePath, { force: true, recursive: true });
      }
    },
  );

  it.each([
    {
      name: 'timestamp from another build',
      overrides: { buildTimeUtc: '2026-10-20T10:20:30Z' },
      expected: 'does not match the identity embedded',
    },
    {
      name: 'invalid timestamp',
      overrides: { buildTimeUtc: 'invalid' },
      expected: 'valid UTC build timestamp',
    },
    {
      name: 'prerelease version unrelated to the commit',
      overrides: { version: '1.1.1-dev+aaaaaaaa' },
      expected: 'Build metadata requires',
    },
  ])('rejects $name', ({ overrides, expected }) => {
    const fixturePath = createFixtureDirectory();
    try {
      const distPath = createDistFixture(
        fixturePath,
        "navigator.serviceWorker.register('/test-app/sw.js', { scope: '/test-app/' });",
      );
      writeText(
        path.join(distPath, 'build-info.json'),
        JSON.stringify({ ...VALID_BUILD_INFO, ...overrides }),
      );
      const result = runVerifier([
        '--dist',
        distPath,
        '--channel',
        'preview',
        '--base',
        '/test-app/',
      ]);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain(expected);
    } finally {
      rmSync(fixturePath, { force: true, recursive: true });
    }
  });

  it('rejects a missing identity file and an artifact from a different commit', () => {
    const fixturePath = createFixtureDirectory();
    try {
      const distPath = createDistFixture(
        fixturePath,
        "navigator.serviceWorker.register('/test-app/sw.js', { scope: '/test-app/' });",
      );
      const args = ['--dist', distPath, '--channel', 'preview', '--base', '/test-app/'];
      const wrongCommit = runVerifier([...args, '--commit', 'a'.repeat(40)]);
      expect(wrongCommit.status).toBe(1);
      expect(wrongCommit.stderr).toContain('Build commit mismatch');
      rmSync(path.join(distPath, 'build-info.json'));
      const missingIdentity = runVerifier(args);
      expect(missingIdentity.status).toBe(1);
      expect(missingIdentity.stderr).toContain('Missing expected file:');
      expect(missingIdentity.stderr).toContain('build-info.json');
    } finally {
      rmSync(fixturePath, { force: true, recursive: true });
    }
  });
  it('accepts valid production channel output', () => {
    const fixturePath = createFixtureDirectory();

    try {
      const distPath = createDistFixture(
        fixturePath,
        `if ('serviceWorker' in navigator) { navigator.serviceWorker.register('/test-app/sw.js', { scope: '/test-app/' }); }`,
      );

      const result = runVerifier([
        '--dist',
        distPath,
        '--channel',
        'production',
        '--base',
        '/test-app/',
      ]);

      expect(result.error).toBeUndefined();
      expect(result.status).toBe(0);
      expect(result.stdout).toContain(
        '[verify-build-channel] production build output is valid for base path /test-app/',
      );
    } finally {
      rmSync(fixturePath, { force: true, recursive: true });
    }
  });

  it('fails when the build manifest omits maskable install icons', () => {
    const fixturePath = createFixtureDirectory();

    try {
      const distPath = createDistFixture(
        fixturePath,
        `if ('serviceWorker' in navigator) { navigator.serviceWorker.register('/test-app/sw.js', { scope: '/test-app/' }); }`,
      );
      writeText(
        path.join(distPath, 'manifest.webmanifest'),
        JSON.stringify({
          name: 'Conspectus Mobile',
          start_url: '/test-app/',
          scope: '/test-app/',
          icons: VALID_MANIFEST_ICONS.map((icon) => ({
            ...icon,
            purpose: icon.purpose
              .split(/\s+/u)
              .filter((purpose) => purpose !== 'maskable')
              .join(' '),
          })),
        }),
      );

      const result = runVerifier([
        '--dist',
        distPath,
        '--channel',
        'production',
        '--base',
        '/test-app/',
      ]);

      expect(result.status).toBe(1);
      expect(result.stderr).toContain('purpose maskable');
    } finally {
      rmSync(fixturePath, { force: true, recursive: true });
    }
  });

  it('fails when index.html is missing the CSP meta tag', () => {
    const fixturePath = createFixtureDirectory();

    try {
      const distPath = createDistFixture(
        fixturePath,
        `if ('serviceWorker' in navigator) { navigator.serviceWorker.register('/test-app/sw.js', { scope: '/test-app/' }); }`,
        { includeCspMeta: false },
      );

      const result = runVerifier([
        '--dist',
        distPath,
        '--channel',
        'production',
        '--base',
        '/test-app/',
      ]);

      expect(result.error).toBeUndefined();
      expect(result.status).toBe(1);
      expect(result.stderr).toContain('Missing Content-Security-Policy meta tag in index.html.');
    } finally {
      rmSync(fixturePath, { force: true, recursive: true });
    }
  });

  it('fails when the build output is missing the Apache security configuration', () => {
    const fixturePath = createFixtureDirectory();

    try {
      const distPath = createDistFixture(
        fixturePath,
        `if ('serviceWorker' in navigator) { navigator.serviceWorker.register('/test-app/sw.js', { scope: '/test-app/' }); }`,
        { includeHtaccess: false },
      );

      const result = runVerifier([
        '--dist',
        distPath,
        '--channel',
        'production',
        '--base',
        '/test-app/',
      ]);

      expect(result.status).toBe(1);
      expect(result.stderr).toContain('Missing expected file:');
      expect(result.stderr).toContain('.htaccess');
    } finally {
      rmSync(fixturePath, { force: true, recursive: true });
    }
  });

  it('fails when a service worker uses the removed PHP app shell', () => {
    const fixturePath = createFixtureDirectory();

    try {
      const distPath = createDistFixture(
        fixturePath,
        `if ('serviceWorker' in navigator) { navigator.serviceWorker.register('/test-app/sw.js', { scope: '/test-app/' }); }`,
      );
      writeText(path.join(distPath, 'sw.js'), 'register(new Route(bind("index.php")))');

      const result = runVerifier([
        '--dist',
        distPath,
        '--channel',
        'preview',
        '--base',
        '/test-app/',
      ]);

      expect(result.status).toBe(1);
      expect(result.stderr).toContain('static index.html app shell');
    } finally {
      rmSync(fixturePath, { force: true, recursive: true });
    }
  });

  it('fails when root-absolute asset paths leak outside expected base', () => {
    const fixturePath = createFixtureDirectory();

    try {
      const distPath = createDistFixture(
        fixturePath,
        `const leaked = '/assets/should-not-be-rooted.js';\nconsole.log(leaked);\nif ('serviceWorker' in navigator) { navigator.serviceWorker.register('/test-app/sw.js', { scope: '/test-app/' }); }`,
      );

      const result = runVerifier([
        '--dist',
        distPath,
        '--channel',
        'production',
        '--base',
        '/test-app/',
      ]);

      expect(result.error).toBeUndefined();
      expect(result.status).toBe(1);
      expect(result.stderr).toContain('Found root-path leakage outside expected base');
    } finally {
      rmSync(fixturePath, { force: true, recursive: true });
    }
  });

  it('fails when script-src does not include wasm-unsafe-eval', () => {
    const fixturePath = createFixtureDirectory();

    try {
      const distPath = createDistFixture(
        fixturePath,
        `if ('serviceWorker' in navigator) { navigator.serviceWorker.register('/test-app/sw.js', { scope: '/test-app/' }); }`,
        {
          cspMetaContent:
            "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' https://login.microsoftonline.com https://graph.microsoft.com https://*.1drv.com https://*.microsoftpersonalcontent.com; object-src 'none'; base-uri 'self'",
        },
      );

      const result = runVerifier([
        '--dist',
        distPath,
        '--channel',
        'production',
        '--base',
        '/test-app/',
      ]);

      expect(result.error).toBeUndefined();
      expect(result.status).toBe(1);
      expect(result.stderr).toContain('does not match the canonical security policy');
    } finally {
      rmSync(fixturePath, { force: true, recursive: true });
    }
  });

  it('fails when connect-src does not allow OneDrive download hosts', () => {
    const fixturePath = createFixtureDirectory();

    try {
      const distPath = createDistFixture(
        fixturePath,
        `if ('serviceWorker' in navigator) { navigator.serviceWorker.register('/test-app/sw.js', { scope: '/test-app/' }); }`,
        {
          cspMetaContent:
            "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' https://login.microsoftonline.com https://graph.microsoft.com; object-src 'none'; base-uri 'self'",
        },
      );

      const result = runVerifier([
        '--dist',
        distPath,
        '--channel',
        'production',
        '--base',
        '/test-app/',
      ]);

      expect(result.error).toBeUndefined();
      expect(result.status).toBe(1);
      expect(result.stderr).toContain('does not match the canonical security policy');
    } finally {
      rmSync(fixturePath, { force: true, recursive: true });
    }
  });

  it('fails when service worker scope is not restricted to the expected base', () => {
    const fixturePath = createFixtureDirectory();

    try {
      const distPath = createDistFixture(
        fixturePath,
        `if ('serviceWorker' in navigator) { navigator.serviceWorker.register('/test-app/sw.js', { scope: '/' }); }`,
      );

      const result = runVerifier([
        '--dist',
        distPath,
        '--channel',
        'production',
        '--base',
        '/test-app/',
      ]);

      expect(result.error).toBeUndefined();
      expect(result.status).toBe(1);
      expect(result.stderr).toContain('Service worker scope is not restricted to /test-app/.');
    } finally {
      rmSync(fixturePath, { force: true, recursive: true });
    }
  });

  it('accepts valid preview channel output with the shared fixed-slot base path', () => {
    const fixturePath = createFixtureDirectory();
    const previewBase = '/Conspectus-Mobile/previews/test/';

    try {
      const distPath = path.join(fixturePath, 'dist');

      writeText(
        path.join(distPath, 'index.html'),
        `<!doctype html>
<html lang="en">
  <head>
    <meta http-equiv="Content-Security-Policy" content="${DOCUMENT_CSP}" />
    <link rel="manifest" href="${previewBase}manifest.webmanifest" />
    <link rel="stylesheet" href="${previewBase}assets/index.css" />
  </head>
  <body>
    <div id="app"></div>
    <script type="module" src="${previewBase}assets/index.js"></script>
  </body>
</html>`,
      );

      writeText(
        path.join(distPath, 'manifest.webmanifest'),
        JSON.stringify({
          name: 'Conspectus Mobile',
          start_url: previewBase,
          scope: previewBase,
          icons: VALID_MANIFEST_ICONS,
        }),
      );

      writeText(path.join(distPath, 'assets', 'index.css'), '.app { color: #111; }');
      writeText(path.join(distPath, 'sw.js'), VALID_PREVIEW_SERVICE_WORKER);
      writeText(path.join(distPath, '.htaccess'), VALID_HTACCESS);
      writeText(path.join(distPath, 'build-info.json'), JSON.stringify(VALID_BUILD_INFO));
      writeText(
        path.join(distPath, 'assets', 'index.js'),
        `if ('serviceWorker' in navigator) { navigator.serviceWorker.register('${previewBase}sw.js', { scope: '${previewBase}' }); }\nconst buildInfo = ${JSON.stringify(VALID_BUILD_INFO)};`,
      );

      const result = runVerifier([
        '--dist',
        distPath,
        '--channel',
        'preview',
        '--base',
        previewBase,
      ]);

      expect(result.error).toBeUndefined();
      expect(result.status).toBe(0);
      expect(result.stdout).toContain(
        `[verify-build-channel] preview build output is valid for base path ${previewBase}`,
      );
    } finally {
      rmSync(fixturePath, { force: true, recursive: true });
    }
  });

  it('fails when manifest start_url does not match the expected base path', () => {
    const fixturePath = createFixtureDirectory();

    try {
      const distPath = path.join(fixturePath, 'dist');
      const basePath = '/test-app/';

      writeText(
        path.join(distPath, 'index.html'),
        `<!doctype html>
<html lang="en">
  <head>
    <meta http-equiv="Content-Security-Policy" content="${DOCUMENT_CSP}" />
    <link rel="manifest" href="${basePath}manifest.webmanifest" />
    <link rel="stylesheet" href="${basePath}assets/index.css" />
  </head>
  <body>
    <div id="app"></div>
    <script type="module" src="${basePath}assets/index.js"></script>
  </body>
</html>`,
      );

      writeText(
        path.join(distPath, 'manifest.webmanifest'),
        JSON.stringify({
          name: 'Conspectus Mobile',
          start_url: '/wrong-path/',
          scope: basePath,
          icons: VALID_MANIFEST_ICONS,
        }),
      );

      writeText(path.join(distPath, 'assets', 'index.css'), '.app { color: #111; }');
      writeText(path.join(distPath, 'sw.js'), VALID_SERVICE_WORKER);
      writeText(path.join(distPath, '.htaccess'), VALID_HTACCESS);
      writeText(
        path.join(distPath, 'assets', 'index.js'),
        `if ('serviceWorker' in navigator) { navigator.serviceWorker.register('${basePath}sw.js', { scope: '${basePath}' }); }`,
      );

      const result = runVerifier([
        '--dist',
        distPath,
        '--channel',
        'production',
        '--base',
        basePath,
      ]);

      expect(result.error).toBeUndefined();
      expect(result.status).toBe(1);
      expect(result.stderr).toContain('Manifest start_url mismatch');
    } finally {
      rmSync(fixturePath, { force: true, recursive: true });
    }
  });
});
