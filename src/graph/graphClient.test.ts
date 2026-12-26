// Tests the Microsoft Graph client browse/read/upload behavior and error normalization.
import { describe, expect, it, vi } from 'vitest';

import { createGraphClient } from './graphClient';

const DRIVE_ITEM_BINDING = {
  driveId: 'drive-123',
  itemId: 'item-456',
  name: 'conspectus.db',
  parentPath: '/Apps/Conspectus',
} as const;

const createAuthClient = (accessTokenResult: string | Error = 'graph-token') => ({
  initialize: vi.fn(async () => {}),
  getSession: vi.fn(() => ({
    isAuthenticated: true,
    account: {
      homeAccountId: 'home-account-id',
      username: 'user@example.com',
      displayName: 'Test User',
    },
  })),
  signIn: vi.fn(async () => {}),
  attemptSessionResume: vi.fn(async () => false),
  reauthenticate: vi.fn(async () => {}),
  signOut: vi.fn(async () => {}),
  getAccessToken: vi.fn(async () => {
    if (accessTokenResult instanceof Error) {
      throw accessTokenResult;
    }

    return accessTokenResult;
  }),
});

const createJsonResponse = (payload: unknown, status = 200): Response =>
  new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Content-Type': 'application/json',
    },
  });

const getRequestHeaders = (call: readonly [string, RequestInit | undefined]): Headers =>
  new Headers(call[1]?.headers);

const getFetchCall = (
  fetchFn: ReturnType<typeof vi.fn>,
): readonly [string, RequestInit | undefined] =>
  (fetchFn.mock.calls[0] as [string, RequestInit | undefined]) ?? ['', undefined];

describe('createGraphClient', () => {
  it.each([false, true])(
    'bounds a stalled fetch upload, preserving HTTP acceptance=%s',
    async (accepted) => {
      vi.useFakeTimers();
      try {
        const response = new Response();
        vi.spyOn(response, 'json').mockImplementation(() => new Promise(() => {}));
        const fetchFn = vi.fn<(input: string, init?: RequestInit) => Promise<Response>>(() =>
          accepted ? Promise.resolve(response) : new Promise(() => {}),
        );
        const graph = createGraphClient({ authClient: createAuthClient(), fetchFn });
        const request = graph.uploadFile(DRIVE_ITEM_BINDING, Uint8Array.of(1), 'v1');
        const assertion = expect(request).rejects.toMatchObject(
          accepted
            ? { code: 'unknown', status: 200 }
            : { code: 'network_error', cause: { name: 'TimeoutError' } },
        );
        await vi.advanceTimersByTimeAsync(30_000);
        expect(fetchFn.mock.calls[0]?.[1]?.signal?.aborted).toBe(false);
        await vi.advanceTimersByTimeAsync(90_000);
        await assertion;
        expect(fetchFn.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
        expect(fetchFn).toHaveBeenCalledOnce();
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it.each([false, true])(
    'allows a slow XHR upload beyond 30 seconds and bounds a stalled request=%s',
    async (stalled) => {
      vi.useFakeTimers();
      try {
        const xhr = {
          timeout: 0,
          status: 0,
          responseText: '',
          upload: { onprogress: null },
          open: vi.fn(),
          setRequestHeader: vi.fn(),
          onload: null as null | (() => void),
          ontimeout: null as null | (() => void),
          send: vi.fn(() => {
            if (!stalled)
              setTimeout(() => {
                xhr.status = 200;
                xhr.responseText = JSON.stringify({
                  eTag: 'v2',
                  size: 720_000,
                  lastModifiedDateTime: '2026-10-22T10:00:00Z',
                });
                xhr.onload?.();
              }, 45_000);
            setTimeout(() => xhr.ontimeout?.(), xhr.timeout);
          }),
        };
        const graph = createGraphClient({
          authClient: createAuthClient(),
          createXhrFn: () => xhr as unknown as XMLHttpRequest,
        });
        const request = graph.uploadFile(
          DRIVE_ITEM_BINDING,
          new Uint8Array(720_000),
          'v1',
          vi.fn(),
        );
        const assertion = stalled
          ? expect(request).rejects.toMatchObject({ code: 'network_error' })
          : expect(request).resolves.toMatchObject({ eTag: 'v2' });
        await vi.advanceTimersByTimeAsync(stalled ? 120_000 : 45_000);
        await assertion;
        expect(xhr.timeout).toBe(120_000);
        expect(xhr.send).toHaveBeenCalledOnce();
        expect(xhr.setRequestHeader).toHaveBeenCalledWith('If-Match', 'v1');
      } finally {
        vi.clearAllTimers();
        vi.useRealTimers();
      }
    },
  );

  it('bounds metadata body consumption and actually aborts the request', async () => {
    vi.useFakeTimers();
    try {
      const response = new Response();
      vi.spyOn(response, 'json').mockImplementation(() => new Promise(() => {}));
      const fetchFn = vi.fn<(input: string, init?: RequestInit) => Promise<Response>>(
        async () => response,
      );
      const graph = createGraphClient({
        authClient: createAuthClient(),
        fetchFn,
        readTimeoutMs: 100,
      });
      const request = graph.getFileMetadata(DRIVE_ITEM_BINDING);
      const assertion = expect(request).rejects.toMatchObject({
        code: 'network_error',
        cause: { name: 'TimeoutError' },
      });
      await vi.advanceTimersByTimeAsync(100);
      await assertion;
      expect(fetchFn.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
  it('retains bounded Retry-After seconds for startup orchestration', async () => {
    const graph = createGraphClient({
      authClient: createAuthClient(),
      fetchFn: vi.fn(
        async () => new Response('', { status: 429, headers: { 'Retry-After': '5' } }),
      ),
    });
    await expect(graph.getFileMetadata(DRIVE_ITEM_BINDING)).rejects.toMatchObject({
      status: 429,
      code: 'network_error',
      retryAfterMs: 5000,
    });
  });
  it('preserves confirmed HTTP acceptance when upload response validation fails', async () => {
    const graph = createGraphClient({
      authClient: createAuthClient(),
      fetchFn: vi.fn(async () => createJsonResponse({ invalid: true }, 200)),
    });
    await expect(
      graph.uploadFile(DRIVE_ITEM_BINDING, Uint8Array.of(1), 'v1'),
    ).rejects.toMatchObject({ code: 'unknown', status: 200 });
  });
  it.each([false, true])(
    'checks upload identity after token acquisition (XHR=%s)',
    async (withProgress) => {
      const authClient = createAuthClient();
      let release!: (token: string) => void;
      authClient.getAccessToken.mockImplementationOnce(
        () =>
          new Promise<string>((resolve) => {
            release = resolve;
          }),
      );
      const fetchFn = vi.fn();
      const createXhrFn = vi.fn();
      const graph = createGraphClient({ authClient, fetchFn, createXhrFn });
      const guard = vi.fn(() => {
        throw new Error('Account changed while acquiring the token');
      });
      const uploading = graph.uploadFile(
        DRIVE_ITEM_BINDING,
        Uint8Array.of(1),
        'v1',
        withProgress ? () => {} : undefined,
        guard,
      );
      release('token-for-new-account');
      await expect(uploading).rejects.toThrow('Account changed');
      expect(guard).toHaveBeenCalledOnce();
      expect(fetchFn).not.toHaveBeenCalled();
      expect(createXhrFn).not.toHaveBeenCalled();
    },
  );

  it('lists root drive children with normalized browse item details', async () => {
    const authClient = createAuthClient();
    const fetchFn = vi.fn(async () =>
      createJsonResponse({
        value: [
          {
            id: 'file-2',
            name: 'zeta.db',
            parentReference: {
              driveId: 'drive-123',
              path: '/drive/root:/Finance',
            },
            file: {},
          },
          {
            id: 'folder-1',
            name: 'Archives',
            parentReference: {
              driveId: 'drive-123',
              path: '/drive/root:',
            },
            folder: {},
          },
          {
            id: 'file-1',
            name: 'alpha.db',
            parentReference: {
              driveId: 'drive-123',
              path: '/drive/root:/Finance',
            },
            file: {},
          },
          {
            id: 'ignored-package',
            name: 'Package',
            parentReference: {
              driveId: 'drive-123',
              path: '/drive/root:',
            },
          },
        ],
      }),
    );
    const client = createGraphClient({ authClient, fetchFn });

    const items = await client.listChildren();

    expect(items).toEqual([
      {
        driveId: 'drive-123',
        itemId: 'folder-1',
        name: 'Archives',
        parentPath: '/',
        kind: 'folder',
      },
      {
        driveId: 'drive-123',
        itemId: 'file-1',
        name: 'alpha.db',
        parentPath: '/Finance',
        kind: 'file',
      },
      {
        driveId: 'drive-123',
        itemId: 'file-2',
        name: 'zeta.db',
        parentPath: '/Finance',
        kind: 'file',
      },
    ]);

    const [requestUrl] = getFetchCall(fetchFn);
    expect(requestUrl).toBe(
      'https://graph.microsoft.com/v1.0/me/drive/root/children?$select=id%2Cname%2CparentReference%2Cfile%2Cfolder',
    );
  });

  it('lists folder children from a selected folder reference', async () => {
    const authClient = createAuthClient();
    const fetchFn = vi.fn(async () =>
      createJsonResponse({
        value: [
          {
            id: 'file-1',
            name: 'conspectus.db',
            parentReference: {
              driveId: 'drive-123',
              path: '/drive/root:/Finance',
            },
            file: {},
          },
        ],
      }),
    );
    const client = createGraphClient({ authClient, fetchFn });

    await client.listChildren({
      driveId: 'drive-123',
      itemId: 'folder-456',
      path: '/Finance',
    });

    const [requestUrl] = getFetchCall(fetchFn);
    expect(requestUrl).toBe(
      'https://graph.microsoft.com/v1.0/drives/drive-123/items/folder-456/children?$select=id%2Cname%2CparentReference%2Cfile%2Cfolder',
    );
  });

  it('resolves a replacement file by its exact saved path with segment encoding', async () => {
    const authClient = createAuthClient();
    const fetchFn = vi.fn(async () =>
      createJsonResponse({
        id: 'new-item-id',
        name: 'budget #100%.db',
        parentReference: {
          driveId: 'drive-123',
          path: '/drive/root:/Finanzen 2026/Überblick',
        },
        file: {},
      }),
    );
    const client = createGraphClient({ authClient, fetchFn });

    await expect(
      client.resolveFileByPath({
        driveId: 'drive-123',
        itemId: 'old-item-id',
        name: 'budget #100%.db',
        parentPath: '/Finanzen 2026/Überblick',
      }),
    ).resolves.toEqual({
      driveId: 'drive-123',
      itemId: 'new-item-id',
      name: 'budget #100%.db',
      parentPath: '/Finanzen 2026/Überblick',
    });

    const [requestUrl] = getFetchCall(fetchFn);
    expect(requestUrl).toBe(
      'https://graph.microsoft.com/v1.0/drives/drive-123/root:/Finanzen%202026/%C3%9Cberblick/budget%20%23100%25.db?$select=id%2Cname%2CparentReference%2Cfile%2Cfolder',
    );
  });

  it('resolves a root-level replacement without adding an empty path segment', async () => {
    const authClient = createAuthClient();
    const fetchFn = vi.fn(async () =>
      createJsonResponse({
        id: 'new-item-id',
        name: 'conspectus.db',
        parentReference: {
          driveId: 'drive-123',
          path: '/drive/root:',
        },
        file: {},
      }),
    );
    const client = createGraphClient({ authClient, fetchFn });

    await client.resolveFileByPath({ ...DRIVE_ITEM_BINDING, parentPath: '/' });

    expect(getFetchCall(fetchFn)[0]).toBe(
      'https://graph.microsoft.com/v1.0/drives/drive-123/root:/conspectus.db?$select=id%2Cname%2CparentReference%2Cfile%2Cfolder',
    );
  });

  it('treats a folder at the saved file path as a definitively missing file', async () => {
    const authClient = createAuthClient();
    const fetchFn = vi.fn(async () =>
      createJsonResponse({
        id: 'folder-id',
        name: 'conspectus.db',
        parentReference: {
          driveId: 'drive-123',
          path: '/drive/root:/Apps/Conspectus',
        },
        folder: {},
      }),
    );
    const client = createGraphClient({ authClient, fetchFn });

    await expect(client.resolveFileByPath(DRIVE_ITEM_BINDING)).rejects.toMatchObject({
      code: 'not_found',
    });
  });

  it('normalizes a missing exact path as not_found', async () => {
    const authClient = createAuthClient();
    const fetchFn = vi.fn(async () => createJsonResponse({}, 404));
    const client = createGraphClient({ authClient, fetchFn });

    await expect(client.resolveFileByPath(DRIVE_ITEM_BINDING)).rejects.toMatchObject({
      code: 'not_found',
      status: 404,
    });
  });

  it('follows paginated children responses until all browse items are loaded', async () => {
    const authClient = createAuthClient();
    const fetchFn = vi
      .fn<(_: string) => Promise<Response>>()
      .mockResolvedValueOnce(
        createJsonResponse({
          value: [
            {
              id: 'folder-1',
              name: 'Finance',
              parentReference: {
                driveId: 'drive-123',
                path: '/drive/root:',
              },
              folder: {},
            },
          ],
          '@odata.nextLink':
            'https://graph.microsoft.com/v1.0/me/drive/root/children?$skiptoken=abc',
        }),
      )
      .mockResolvedValueOnce(
        createJsonResponse({
          value: [
            {
              id: 'file-1',
              name: 'conspectus.db',
              parentReference: {
                driveId: 'drive-123',
                path: '/drive/root:/Finance',
              },
              file: {},
            },
          ],
        }),
      );
    const client = createGraphClient({ authClient, fetchFn });

    const items = await client.listChildren();

    expect(items).toEqual([
      {
        driveId: 'drive-123',
        itemId: 'folder-1',
        name: 'Finance',
        parentPath: '/',
        kind: 'folder',
      },
      {
        driveId: 'drive-123',
        itemId: 'file-1',
        name: 'conspectus.db',
        parentPath: '/Finance',
        kind: 'file',
      },
    ]);
    expect(fetchFn).toHaveBeenNthCalledWith(
      1,
      'https://graph.microsoft.com/v1.0/me/drive/root/children?$select=id%2Cname%2CparentReference%2Cfile%2Cfolder',
      expect.any(Object),
    );
    expect(fetchFn).toHaveBeenNthCalledWith(
      2,
      'https://graph.microsoft.com/v1.0/me/drive/root/children?$skiptoken=abc',
      expect.any(Object),
    );
  });

  it('falls back to the raw parent path when Graph returns malformed percent-encoding', async () => {
    const authClient = createAuthClient();
    const fetchFn = vi.fn(async () =>
      createJsonResponse({
        value: [
          {
            id: 'file-1',
            name: 'conspectus.db',
            parentReference: {
              driveId: 'drive-123',
              path: '/drive/root:/Finance%2',
            },
            file: {},
          },
        ],
      }),
    );
    const client = createGraphClient({ authClient, fetchFn });

    await expect(client.listChildren()).resolves.toEqual([
      {
        driveId: 'drive-123',
        itemId: 'file-1',
        name: 'conspectus.db',
        parentPath: '/Finance%2',
        kind: 'file',
      },
    ]);
  });

  it('fetches file metadata with an auth-backed Graph request', async () => {
    const authClient = createAuthClient();
    const fetchFn = vi.fn(async () =>
      createJsonResponse({
        eTag: '"etag-1"',
        size: 2048,
        lastModifiedDateTime: '2026-03-09T10:15:00Z',
      }),
    );
    const client = createGraphClient({ authClient, fetchFn });

    const metadata = await client.getFileMetadata(DRIVE_ITEM_BINDING);

    expect(metadata).toEqual({
      eTag: '"etag-1"',
      sizeBytes: 2048,
      lastModifiedDateTime: '2026-03-09T10:15:00Z',
    });
    expect(authClient.getAccessToken).toHaveBeenCalledWith(['Files.ReadWrite']);

    const [requestUrl, requestInit] = getFetchCall(fetchFn);
    expect(requestUrl).toBeDefined();
    expect(requestInit).toBeDefined();

    const parsedUrl = new URL(requestUrl as string);
    expect(parsedUrl.origin).toBe('https://graph.microsoft.com');
    expect(parsedUrl.pathname).toBe('/v1.0/drives/drive-123/items/item-456');
    expect(parsedUrl.searchParams.get('$select')).toBe(
      'eTag,size,lastModifiedDateTime,@microsoft.graph.downloadUrl',
    );

    const requestHeaders = getRequestHeaders(getFetchCall(fetchFn));
    expect(requestHeaders.get('Authorization')).toBe('Bearer graph-token');
  });

  it('fetches a short-lived download URL only when file content is needed', async () => {
    const authClient = createAuthClient();
    const fetchFn = vi.fn(async () =>
      createJsonResponse({
        id: 'item-456',
        '@microsoft.graph.downloadUrl': 'https://download.example.com/conspectus.db',
      }),
    );
    const client = createGraphClient({ authClient, fetchFn });

    await expect(client.getFileDownloadUrl(DRIVE_ITEM_BINDING)).resolves.toBe(
      'https://download.example.com/conspectus.db',
    );

    const [requestUrl] = getFetchCall(fetchFn);
    const parsedUrl = new URL(requestUrl as string);
    expect(parsedUrl.pathname).toBe('/v1.0/drives/drive-123/items/item-456');
    expect(parsedUrl.searchParams.get('select')).toBe('id,@microsoft.graph.downloadUrl');
    expect(parsedUrl.searchParams.has('$select')).toBe(false);
    expect(getRequestHeaders(getFetchCall(fetchFn)).get('Authorization')).toBe(
      'Bearer graph-token',
    );
  });

  it('downloads file bytes from the preauthenticated OneDrive download URL without auth headers', async () => {
    const authClient = createAuthClient();
    const fetchFn = vi.fn(
      async () =>
        new Response(Uint8Array.from([1, 2, 3, 4]), {
          status: 200,
        }),
    );
    const client = createGraphClient({ authClient, fetchFn });

    const bytes = await client.downloadFile('https://download.example.com/conspectus.db');

    expect(Array.from(bytes)).toEqual([1, 2, 3, 4]);
    expect(authClient.getAccessToken).not.toHaveBeenCalled();
    const [requestUrl, requestInit] = getFetchCall(fetchFn);
    expect(requestUrl).toBe('https://download.example.com/conspectus.db');
    expect(new Headers(requestInit?.headers).get('Authorization')).toBeNull();
  });

  it('uploads file bytes with If-Match and returns normalized metadata', async () => {
    const authClient = createAuthClient();
    const fetchFn = vi.fn(async () =>
      createJsonResponse({
        eTag: '"etag-2"',
        size: 4096,
        lastModifiedDateTime: '2026-03-09T11:00:00Z',
      }),
    );
    const client = createGraphClient({ authClient, fetchFn });
    const bytes = Uint8Array.from([9, 8, 7]);

    const uploadResult = await client.uploadFile(DRIVE_ITEM_BINDING, bytes, '"etag-1"');

    expect(uploadResult).toEqual({
      eTag: '"etag-2"',
      sizeBytes: 4096,
      lastModifiedDateTime: '2026-03-09T11:00:00Z',
    });

    const [requestUrl, requestInit] = getFetchCall(fetchFn);
    expect(requestUrl).toBe(
      'https://graph.microsoft.com/v1.0/drives/drive-123/items/item-456/content',
    );
    expect(requestInit).toMatchObject({
      method: 'PUT',
    });
    expect(requestInit?.body).toBeInstanceOf(Blob);
    await expect((requestInit?.body as Blob).arrayBuffer()).resolves.toEqual(bytes.buffer);

    const requestHeaders = getRequestHeaders(getFetchCall(fetchFn));
    expect(requestHeaders.get('Authorization')).toBe('Bearer graph-token');
    expect(requestHeaders.get('Content-Type')).toBe('application/octet-stream');
    expect(requestHeaders.get('If-Match')).toBe('"etag-1"');
  });

  it.each([
    [401, 'unauthorized'],
    [403, 'forbidden'],
    [404, 'not_found'],
    [409, 'conflict'],
    [412, 'conflict'],
    [429, 'network_error'],
    [503, 'network_error'],
  ] as const)('maps Graph HTTP %s responses to %s', async (status, expectedCode) => {
    const authClient = createAuthClient();
    const fetchFn = vi.fn(async () =>
      createJsonResponse(
        {
          error: {
            code: `status-${status}`,
            message: `Graph failure ${status}`,
          },
        },
        status,
      ),
    );
    const client = createGraphClient({ authClient, fetchFn });

    await expect(client.getFileMetadata(DRIVE_ITEM_BINDING)).rejects.toMatchObject({
      code: expectedCode,
      status,
    });
  });

  it('maps auth failures to Graph error categories before any network request is made', async () => {
    const authError = Object.assign(new Error('login required'), {
      code: 'interaction_required',
    });
    const authClient = createAuthClient(authError);
    const fetchFn = vi.fn(async () => createJsonResponse({}));
    const client = createGraphClient({ authClient, fetchFn });

    await expect(client.getFileMetadata(DRIVE_ITEM_BINDING)).rejects.toMatchObject({
      code: 'unauthorized',
    });
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('maps auth network failures to network_error before any network request is made', async () => {
    const authError = Object.assign(new Error('network unavailable'), {
      code: 'network_error',
    });
    const authClient = createAuthClient(authError);
    const fetchFn = vi.fn(async () => createJsonResponse({}));
    const client = createGraphClient({ authClient, fetchFn });

    await expect(client.getFileMetadata(DRIVE_ITEM_BINDING)).rejects.toMatchObject({
      code: 'network_error',
    });
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('preserves unexpected auth failure messages before any network request is made', async () => {
    const authError = Object.assign(new Error('silent token flow timed out in the browser'), {
      code: 'unknown',
    });
    const authClient = createAuthClient(authError);
    const fetchFn = vi.fn(async () => createJsonResponse({}));
    const client = createGraphClient({ authClient, fetchFn });

    await expect(client.getFileMetadata(DRIVE_ITEM_BINDING)).rejects.toMatchObject({
      code: 'unknown',
      message: 'silent token flow timed out in the browser',
    });
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('maps fetch rejections to network_error', async () => {
    const authClient = createAuthClient();
    const fetchFn = vi.fn(async () => {
      throw new TypeError('fetch failed');
    });
    const client = createGraphClient({ authClient, fetchFn });

    await expect(client.getFileMetadata(DRIVE_ITEM_BINDING)).rejects.toMatchObject({
      code: 'network_error',
    });
  });

  it('maps JSON body read failures after a successful response to network_error', async () => {
    const authClient = createAuthClient();
    const response = new Response(null, {
      status: 200,
      headers: {
        'Content-Type': 'application/json',
      },
    });
    const json = vi.fn(async () => {
      throw new TypeError('body stream aborted');
    });
    Object.defineProperty(response, 'json', {
      value: json,
    });
    const fetchFn = vi.fn(async () => response);
    const client = createGraphClient({ authClient, fetchFn });

    await expect(client.getFileMetadata(DRIVE_ITEM_BINDING)).rejects.toMatchObject({
      code: 'network_error',
    });
  });

  it('rejects invalid metadata payloads with an unknown Graph error', async () => {
    const authClient = createAuthClient();
    const fetchFn = vi.fn(async () =>
      createJsonResponse({
        size: 2048,
        lastModifiedDateTime: '2026-03-09T10:15:00Z',
      }),
    );
    const client = createGraphClient({ authClient, fetchFn });

    await expect(client.getFileMetadata(DRIVE_ITEM_BINDING)).rejects.toMatchObject({
      code: 'unknown',
      message: 'Microsoft Graph metadata response did not include the required file fields.',
    });
  });

  it('accepts valid freshness metadata when the download URL annotation is absent', async () => {
    const authClient = createAuthClient();
    const fetchFn = vi.fn(async () =>
      createJsonResponse({
        eTag: '"etag-1"',
        size: 2048,
        lastModifiedDateTime: '2026-03-09T10:15:00Z',
      }),
    );
    const client = createGraphClient({ authClient, fetchFn });

    await expect(client.getFileMetadata(DRIVE_ITEM_BINDING)).resolves.toEqual({
      eTag: '"etag-1"',
      sizeBytes: 2048,
      lastModifiedDateTime: '2026-03-09T10:15:00Z',
    });
  });

  it('accepts the legacy content annotation from a download URL response', async () => {
    const authClient = createAuthClient();
    const fetchFn = vi.fn(async () =>
      createJsonResponse({
        '@content.downloadUrl': 'https://download.example.com/conspectus.db',
      }),
    );
    const client = createGraphClient({ authClient, fetchFn });

    await expect(client.getFileDownloadUrl(DRIVE_ITEM_BINDING)).resolves.toBe(
      'https://download.example.com/conspectus.db',
    );
  });

  it('rejects download URL responses without a supported annotation', async () => {
    const authClient = createAuthClient();
    const fetchFn = vi.fn(async () => createJsonResponse({ id: 'item-456' }));
    const client = createGraphClient({ authClient, fetchFn });

    await expect(client.getFileDownloadUrl(DRIVE_ITEM_BINDING)).rejects.toMatchObject({
      code: 'unknown',
      message: 'Microsoft Graph response did not include a download URL for the selected file.',
    });
  });

  it('rejects blank eTag metadata payloads with an unknown Graph error', async () => {
    const authClient = createAuthClient();
    const fetchFn = vi.fn(async () =>
      createJsonResponse({
        eTag: '   ',
        size: 2048,
        lastModifiedDateTime: '2026-03-09T10:15:00Z',
      }),
    );
    const client = createGraphClient({ authClient, fetchFn });

    await expect(client.getFileMetadata(DRIVE_ITEM_BINDING)).rejects.toMatchObject({
      code: 'unknown',
      message: 'Microsoft Graph metadata response did not include the required file fields.',
    });
  });

  it('maps arrayBuffer body read failures after a successful response to network_error', async () => {
    const authClient = createAuthClient();
    const response = new Response(null, {
      status: 200,
    });
    const arrayBuffer = vi.fn(async () => {
      throw new TypeError('body stream aborted');
    });
    Object.defineProperty(response, 'arrayBuffer', {
      value: arrayBuffer,
    });
    const fetchFn = vi.fn(async () => response);
    const client = createGraphClient({ authClient, fetchFn });

    await expect(
      client.downloadFile('https://download.example.com/conspectus.db'),
    ).rejects.toMatchObject({
      code: 'network_error',
    });
  });

  it('normalizes malformed JSON metadata responses to an unknown Graph error', async () => {
    const authClient = createAuthClient();
    const fetchFn = vi.fn(
      async () =>
        new Response('not-json', {
          status: 200,
          headers: {
            'Content-Type': 'application/json',
          },
        }),
    );
    const client = createGraphClient({ authClient, fetchFn });

    await expect(client.getFileMetadata(DRIVE_ITEM_BINDING)).rejects.toMatchObject({
      code: 'unknown',
      message: 'Microsoft Graph metadata response did not include the required file fields.',
    });
  });

  it('rejects invalid upload payloads with an unknown Graph error', async () => {
    const authClient = createAuthClient();
    const fetchFn = vi.fn(async () =>
      createJsonResponse({
        eTag: '"etag-2"',
        lastModifiedDateTime: '2026-03-09T11:00:00Z',
      }),
    );
    const client = createGraphClient({ authClient, fetchFn });

    await expect(
      client.uploadFile(DRIVE_ITEM_BINDING, Uint8Array.from([9, 8, 7]), '"etag-1"'),
    ).rejects.toMatchObject({
      code: 'unknown',
      message: 'Microsoft Graph upload response did not include the required file fields.',
    });
  });

  it('rejects invalid children payloads with an unknown Graph error', async () => {
    const authClient = createAuthClient();
    const fetchFn = vi.fn(async () =>
      createJsonResponse({
        value: [
          {
            id: 'file-1',
            name: 'conspectus.db',
            parentReference: {
              path: '/drive/root:/Finance',
            },
            file: {},
          },
        ],
      }),
    );
    const client = createGraphClient({ authClient, fetchFn });

    await expect(client.listChildren()).rejects.toMatchObject({
      code: 'unknown',
      message: 'Microsoft Graph children response did not include the required file fields.',
    });
  });

  it('reports progress when downloading a file using the reader stream', async () => {
    const authClient = createAuthClient();
    const encoder = new TextEncoder();
    const chunk1 = encoder.encode('hello ');
    const chunk2 = encoder.encode('world!');

    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(chunk1);
        controller.enqueue(chunk2);
        controller.close();
      },
    });

    const fetchFn = vi.fn(
      async () =>
        new Response(stream, {
          status: 200,
          headers: {
            'Content-Length': '12',
          },
        }),
    );
    const client = createGraphClient({ authClient, fetchFn });
    const onProgress = vi.fn();

    const result = await client.downloadFile(
      'https://download.example.com/conspectus.db',
      onProgress,
    );

    const text = new TextDecoder().decode(result);
    expect(text).toBe('hello world!');
    expect(onProgress).toHaveBeenCalledWith(6, 12);
    expect(onProgress).toHaveBeenCalledWith(12, 12);
  });

  it('reports upload progress using XHR fallback', async () => {
    const authClient = createAuthClient();

    interface XhrMockType {
      upload: {
        onprogress?: (event: { lengthComputable: boolean; loaded: number; total: number }) => void;
      };
      status: number;
      responseText: string;
      onload?: (event: Event) => void;
    }

    const xhrMock = {
      open: vi.fn(),
      setRequestHeader: vi.fn(),
      send: vi.fn(function (this: XhrMockType) {
        if (this.upload.onprogress) {
          this.upload.onprogress({ lengthComputable: true, loaded: 5, total: 10 });
          this.upload.onprogress({ lengthComputable: true, loaded: 10, total: 10 });
        }
        this.status = 200;
        this.responseText = JSON.stringify({
          eTag: '"etag-2"',
          size: 10,
          lastModifiedDateTime: '2026-03-09T11:00:00Z',
          id: 'test-id',
          name: 'test.db',
          parentReference: {
            driveId: 'test-drive',
            path: '/test',
          },
          file: {},
        });
        if (this.onload) {
          this.onload({} as Event);
        }
      }),
      upload: { onprogress: undefined },
    } as unknown as XMLHttpRequest;

    const createXhrFn = () => xhrMock;
    const client = createGraphClient({ authClient, createXhrFn });
    const onProgress = vi.fn();

    const bytes = Uint8Array.from([1, 2, 3]);
    const result = await client.uploadFile(DRIVE_ITEM_BINDING, bytes, '"etag-1"', onProgress);

    expect(result.eTag).toBe('"etag-2"');
    expect(onProgress).toHaveBeenCalledWith(5, 10);
    expect(onProgress).toHaveBeenCalledWith(10, 10);
  });

  describe('files of the own drive addressed by path', () => {
    const PATH = '/Apps/Conspectus Mobile/settings.json';
    const FILE_URL =
      'https://graph.microsoft.com/v1.0/me/drive/root:/Apps/Conspectus%20Mobile/settings.json';
    const CREATE_URL = `${FILE_URL}:/content?@microsoft.graph.conflictBehavior=fail`;
    const ITEM = {
      eTag: '"v1"',
      size: 5,
      lastModifiedDateTime: '2026-03-09T11:00:00Z',
      '@microsoft.graph.downloadUrl': 'https://download.example.com/settings',
    };
    const createClient = (...responses: readonly Response[]) => {
      const fetchFn = vi.fn<(input: string, init: RequestInit | undefined) => Promise<Response>>();
      responses.forEach((response) => fetchFn.mockResolvedValueOnce(response));
      return { fetchFn, client: createGraphClient({ authClient: createAuthClient(), fetchFn }) };
    };

    it('reads the content without sending the token to the download host', async () => {
      const { client, fetchFn } = createClient(createJsonResponse(ITEM), new Response('hello'));

      const file = await client.readFileByPath(PATH, 100);

      expect(file?.eTag).toBe('"v1"');
      expect(new TextDecoder().decode(file!.bytes!)).toBe('hello');
      expect(fetchFn.mock.calls[0]![0]).toBe(FILE_URL);
      expect(getRequestHeaders(fetchFn.mock.calls[1]!).has('Authorization')).toBe(false);
    });

    it('distinguishes a missing file from a failed download and an oversized file', async () => {
      const missing = createClient(new Response(null, { status: 404 }));
      await expect(missing.client.readFileByPath(PATH, 100)).resolves.toBeNull();

      const failed = createClient(createJsonResponse(ITEM), new Response(null, { status: 404 }));
      await expect(failed.client.readFileByPath(PATH, 100)).rejects.toMatchObject({
        code: 'not_found',
      });

      const oversized = createClient(createJsonResponse(ITEM));
      await expect(oversized.client.readFileByPath(PATH, 4)).resolves.toEqual({
        eTag: '"v1"',
        lastModifiedDateTime: ITEM.lastModifiedDateTime,
        bytes: null,
      });
      expect(oversized.fetchFn).toHaveBeenCalledOnce();
    });

    it('updates only the expected version', async () => {
      const { client, fetchFn } = createClient(new Response(null, { status: 412 }));

      await expect(client.writeFileByPath(PATH, Uint8Array.of(1), '"v1"')).rejects.toMatchObject({
        code: 'conflict',
      });

      const [url, init] = fetchFn.mock.calls[0]!;
      expect(url).toBe(`${FILE_URL}:/content`);
      expect(init?.method).toBe('PUT');
      expect(getRequestHeaders(fetchFn.mock.calls[0]!).get('If-Match')).toBe('"v1"');
    });

    it('creates a file without replacing one that another device just created', async () => {
      const { client, fetchFn } = createClient(new Response(null, { status: 409 }));

      await expect(client.writeFileByPath(PATH, Uint8Array.of(1), null)).rejects.toMatchObject({
        code: 'conflict',
      });

      expect(fetchFn).toHaveBeenCalledOnce();
      expect(fetchFn.mock.calls[0]![0]).toBe(CREATE_URL);
      expect(getRequestHeaders(fetchFn.mock.calls[0]!).has('If-Match')).toBe(false);
    });

    it('creates missing parent folders and accepts existing ones', async () => {
      const { client, fetchFn } = createClient(
        new Response(null, { status: 404 }),
        new Response(null, { status: 409 }),
        createJsonResponse({}, 201),
        createJsonResponse(ITEM, 201),
      );

      await expect(client.writeFileByPath(PATH, Uint8Array.of(1), null)).resolves.toMatchObject({
        eTag: '"v1"',
      });

      expect(fetchFn.mock.calls.map(([url, init]) => [init?.method, url])).toEqual([
        ['PUT', CREATE_URL],
        ['POST', 'https://graph.microsoft.com/v1.0/me/drive/root/children'],
        ['POST', 'https://graph.microsoft.com/v1.0/me/drive/root:/Apps:/children'],
        ['PUT', CREATE_URL],
      ]);
    });

    it('sends nothing when the account changed while the token was acquired', async () => {
      const { client, fetchFn } = createClient();
      await expect(
        client.writeFileByPath(PATH, Uint8Array.of(1), null, () => {
          throw new Error('superseded');
        }),
      ).rejects.toThrow('superseded');
      expect(fetchFn).not.toHaveBeenCalled();
    });
  });
});
