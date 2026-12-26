// Implements the typed Microsoft Graph client used for OneDrive browse, read, and upload flows.
import { GRAPH_ONEDRIVE_FILE_SCOPES, type AuthClient } from '@auth';
import { withRequestDeadline } from '@shared';

import type {
  DriveItemBinding,
  DriveFolderReference,
  GraphClient,
  GraphDriveItem,
  GraphErrorCode,
  GraphFileMetadata,
  GraphPathFile,
  GraphUploadResult,
} from './index';

const GRAPH_API_BASE_URL = 'https://graph.microsoft.com/v1.0';
const CHILDREN_FIELDS = 'id,name,parentReference,file,folder';
const FILE_BINDING_FIELDS = 'id,name,parentReference,file,folder';
const METADATA_FIELDS = 'eTag,size,lastModifiedDateTime,@microsoft.graph.downloadUrl';
const DOWNLOAD_URL_FIELDS = 'id,@microsoft.graph.downloadUrl';

type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;

interface GraphParentReferencePayload {
  readonly driveId?: unknown;
  readonly path?: unknown;
}

interface GraphItemPayload {
  readonly id?: unknown;
  readonly name?: unknown;
  readonly parentReference?: unknown;
  readonly file?: unknown;
  readonly folder?: unknown;
  readonly eTag?: unknown;
  readonly size?: unknown;
  readonly lastModifiedDateTime?: unknown;
  readonly '@microsoft.graph.downloadUrl'?: unknown;
  readonly '@content.downloadUrl'?: unknown;
}

interface GraphChildrenPayload {
  readonly value?: unknown;
  readonly '@odata.nextLink'?: unknown;
}

interface GraphErrorPayload {
  readonly error?: {
    readonly code?: unknown;
    readonly message?: unknown;
  };
}

interface CreateGraphClientOptions {
  readonly authClient: AuthClient;
  readonly fetchFn?: FetchFn;
  readonly createXhrFn?: () => XMLHttpRequest;
  readonly readTimeoutMs?: number;
  readonly downloadTimeoutMs?: number;
  readonly uploadTimeoutMs?: number;
}

class GraphClientError extends Error {
  readonly code: GraphErrorCode;
  readonly status?: number;
  readonly cause?: unknown;
  retryAfterMs?: number;

  constructor(code: GraphErrorCode, message: string, status?: number, cause?: unknown) {
    super(message);
    this.name = 'GraphClientError';
    this.code = code;
    if (status !== undefined) {
      this.status = status;
    }
    if (cause !== undefined) {
      this.cause = cause;
    }
  }
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

const isNonEmptyString = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0;

const isGraphItemPayload = (value: unknown): value is GraphItemPayload => isObject(value);

const isGraphChildrenPayload = (value: unknown): value is GraphChildrenPayload => isObject(value);

const isGraphErrorPayload = (value: unknown): value is GraphErrorPayload => isObject(value);

const getGraphErrorMessage = (payload: unknown): string | null => {
  if (!isGraphErrorPayload(payload) || !isObject(payload.error)) {
    return null;
  }

  return typeof payload.error.message === 'string' ? payload.error.message : null;
};

const getErrorCode = (error: unknown): string | null => {
  if (!isObject(error) || typeof error.code !== 'string') {
    return null;
  }

  return error.code;
};

const getErrorMessage = (error: unknown): string | null => {
  if (!isObject(error) || typeof error.message !== 'string') {
    return null;
  }

  const message = error.message.trim();
  return message.length > 0 ? message : null;
};

const buildDriveItemUrl = (binding: DriveItemBinding, suffix = ''): string => {
  const driveId = encodeURIComponent(binding.driveId);
  const itemId = encodeURIComponent(binding.itemId);
  return `${GRAPH_API_BASE_URL}/drives/${driveId}/items/${itemId}${suffix}`;
};

const buildFolderChildrenUrl = (folder?: DriveFolderReference): string => {
  if (folder === undefined) {
    return `${GRAPH_API_BASE_URL}/me/drive/root/children`;
  }

  const driveId = encodeURIComponent(folder.driveId);
  const itemId = encodeURIComponent(folder.itemId);
  return `${GRAPH_API_BASE_URL}/drives/${driveId}/items/${itemId}/children`;
};

const encodeDrivePath = (parentPath: string, name: string): string =>
  [...parentPath.split('/').filter((segment) => segment.length > 0), name]
    .map((segment) => encodeURIComponent(segment))
    .join('/');

const buildDriveItemPathUrl = (binding: DriveItemBinding): string => {
  const driveId = encodeURIComponent(binding.driveId);
  const itemPath = encodeDrivePath(binding.parentPath, binding.name);
  return `${GRAPH_API_BASE_URL}/drives/${driveId}/root:/${itemPath}`;
};

const splitDrivePath = (path: string): string[] =>
  path.split('/').filter((segment) => segment.length > 0);

/** Addresses an item of the signed-in user's own drive; no segments address its root folder. */
const buildOwnDrivePathUrl = (segments: readonly string[], suffix = ''): string => {
  const root = `${GRAPH_API_BASE_URL}/me/drive/root`;
  return segments.length === 0
    ? `${root}${suffix}`
    : `${root}:/${segments.map(encodeURIComponent).join('/')}${suffix && `:${suffix}`}`;
};

const normalizeParentPath = (value: string): string => {
  const trimmedValue = value.trim();
  const delimiterIndex = trimmedValue.indexOf(':');
  const graphPath = delimiterIndex >= 0 ? trimmedValue.slice(delimiterIndex + 1) : trimmedValue;
  let decodedPath = graphPath;

  try {
    decodedPath = decodeURIComponent(graphPath);
  } catch (error) {
    if (!(error instanceof URIError)) {
      throw error;
    }
  }

  const normalizedPath = decodedPath.length > 0 ? decodedPath : '/';
  const withLeadingSlash = normalizedPath.startsWith('/') ? normalizedPath : `/${normalizedPath}`;
  const withoutTrailingSlash = withLeadingSlash.replace(/\/+$/g, '');
  return withoutTrailingSlash.length > 0 ? withoutTrailingSlash : '/';
};

const createAuthorizedHeaders = (accessToken: string, headers?: HeadersInit): Headers => {
  const authorizedHeaders = new Headers(headers);
  authorizedHeaders.set('Authorization', `Bearer ${accessToken}`);
  return authorizedHeaders;
};

const mapStatusToErrorCode = (status: number): GraphErrorCode => {
  if (status === 401) {
    return 'unauthorized';
  }

  if (status === 403) {
    return 'forbidden';
  }

  if (status === 404) {
    return 'not_found';
  }

  if (status === 409 || status === 412) {
    return 'conflict';
  }

  if (status === 408 || status === 429 || status >= 500) {
    return 'network_error';
  }

  return 'unknown';
};

const getDefaultErrorMessage = (code: GraphErrorCode): string => {
  switch (code) {
    case 'unauthorized':
      return 'Authentication is required to access the selected OneDrive file.';
    case 'forbidden':
      return 'The app does not have permission to access the selected OneDrive file.';
    case 'not_found':
      return 'The selected OneDrive file could not be found.';
    case 'conflict':
      return 'The selected OneDrive file changed on OneDrive. Refresh and try again.';
    case 'network_error':
      return 'The request to OneDrive failed because of a temporary network or service problem. Try again.';
    case 'unknown':
      return 'Microsoft Graph request failed.';
  }
};

const normalizeAuthError = (error: unknown): GraphClientError => {
  const code = getErrorCode(error);

  if (
    code === 'interaction_required' ||
    code === 'no_active_account' ||
    code === 'not_initialized'
  ) {
    return new GraphClientError(
      'unauthorized',
      getDefaultErrorMessage('unauthorized'),
      undefined,
      error,
    );
  }

  if (code === 'network_error') {
    return new GraphClientError(
      'network_error',
      getDefaultErrorMessage('network_error'),
      undefined,
      error,
    );
  }

  return new GraphClientError(
    'unknown',
    getErrorMessage(error) ?? getDefaultErrorMessage('unknown'),
    undefined,
    error,
  );
};

const normalizeNetworkError = (error: unknown): GraphClientError =>
  new GraphClientError('network_error', getDefaultErrorMessage('network_error'), undefined, error);

const isSyntaxError = (error: unknown): boolean =>
  error instanceof SyntaxError ||
  (isObject(error) && (error as { name?: unknown }).name === 'SyntaxError');

const normalizeHttpError = async (response: Response): Promise<GraphClientError> => {
  let payload: unknown = null;

  try {
    const bodyText = await response.text();
    if (bodyText.trim().length > 0) {
      payload = JSON.parse(bodyText);
    }
  } catch {
    payload = null;
  }

  const code = mapStatusToErrorCode(response.status);
  const message =
    code === 'unknown'
      ? (getGraphErrorMessage(payload) ?? getDefaultErrorMessage(code))
      : getDefaultErrorMessage(code);

  const error = new GraphClientError(code, message, response.status, payload);
  const retryAfter = response.headers.get('Retry-After');
  if (retryAfter !== null) {
    const seconds = Number(retryAfter);
    const delay = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(retryAfter) - Date.now();
    if (Number.isFinite(delay)) error.retryAfterMs = Math.min(60_000, Math.max(0, delay));
  }
  return error;
};

const normalizeXhrError = (xhr: XMLHttpRequest): GraphClientError => {
  let payload: unknown = null;

  try {
    if (xhr.responseText.trim().length > 0) {
      payload = JSON.parse(xhr.responseText);
    }
  } catch {
    payload = null;
  }

  const code = mapStatusToErrorCode(xhr.status);
  const message =
    code === 'unknown'
      ? (getGraphErrorMessage(payload) ?? getDefaultErrorMessage(code))
      : getDefaultErrorMessage(code);

  return new GraphClientError(code, message, xhr.status, payload);
};

const readJsonPayload = async (
  response: Response,
  invalidResponseMessage: string,
): Promise<unknown> => {
  try {
    return await response.json();
  } catch (error) {
    if (isSyntaxError(error)) {
      throw new GraphClientError('unknown', invalidResponseMessage, response.status, error);
    }

    throw normalizeNetworkError(error);
  }
};

const normalizeDriveItem = (
  payload: unknown,
  invalidResponseMessage: string,
): GraphDriveItem | null => {
  if (!isGraphItemPayload(payload)) {
    throw new GraphClientError('unknown', invalidResponseMessage, undefined, payload);
  }

  if (
    typeof payload.id !== 'string' ||
    typeof payload.name !== 'string' ||
    !isObject(payload.parentReference) ||
    typeof (payload.parentReference as GraphParentReferencePayload).driveId !== 'string' ||
    typeof (payload.parentReference as GraphParentReferencePayload).path !== 'string'
  ) {
    throw new GraphClientError('unknown', invalidResponseMessage, undefined, payload);
  }

  const kind = isObject(payload.folder) ? 'folder' : isObject(payload.file) ? 'file' : null;

  if (kind === null) {
    return null;
  }

  return {
    driveId: (payload.parentReference as GraphParentReferencePayload).driveId as string,
    itemId: payload.id,
    name: payload.name,
    parentPath: normalizeParentPath(
      (payload.parentReference as GraphParentReferencePayload).path as string,
    ),
    kind,
  };
};

const normalizeGraphItemBase = (
  payload: unknown,
  invalidResponseMessage: string,
): GraphFileMetadata => {
  if (!isGraphItemPayload(payload)) {
    throw new GraphClientError('unknown', invalidResponseMessage, undefined, payload);
  }

  if (
    !isNonEmptyString(payload.eTag) ||
    typeof payload.size !== 'number' ||
    !Number.isFinite(payload.size) ||
    payload.size < 0 ||
    !isNonEmptyString(payload.lastModifiedDateTime)
  ) {
    throw new GraphClientError('unknown', invalidResponseMessage, undefined, payload);
  }

  return {
    eTag: payload.eTag,
    sizeBytes: payload.size,
    lastModifiedDateTime: payload.lastModifiedDateTime,
    ...(isNonEmptyString(payload['@microsoft.graph.downloadUrl'])
      ? { downloadUrl: payload['@microsoft.graph.downloadUrl'] }
      : {}),
  };
};

const normalizeDownloadUrl = (payload: unknown, invalidResponseMessage: string): string => {
  if (!isGraphItemPayload(payload)) {
    throw new GraphClientError('unknown', invalidResponseMessage, undefined, payload);
  }

  const downloadUrl = isNonEmptyString(payload['@microsoft.graph.downloadUrl'])
    ? payload['@microsoft.graph.downloadUrl']
    : isNonEmptyString(payload['@content.downloadUrl'])
      ? payload['@content.downloadUrl']
      : null;

  if (downloadUrl === null) {
    throw new GraphClientError('unknown', invalidResponseMessage, undefined, payload);
  }

  return downloadUrl;
};

const normalizeUploadResult = (
  payload: unknown,
  invalidResponseMessage: string,
): GraphUploadResult => normalizeGraphItemBase(payload, invalidResponseMessage);

const normalizeChildrenPayload = (
  payload: unknown,
  invalidResponseMessage: string,
): {
  readonly items: readonly GraphDriveItem[];
  readonly nextLink: string | null;
} => {
  if (!isGraphChildrenPayload(payload) || !Array.isArray(payload.value)) {
    throw new GraphClientError('unknown', invalidResponseMessage, undefined, payload);
  }

  const nextLink =
    payload['@odata.nextLink'] === undefined
      ? null
      : typeof payload['@odata.nextLink'] === 'string'
        ? payload['@odata.nextLink']
        : (() => {
            throw new GraphClientError('unknown', invalidResponseMessage, undefined, payload);
          })();

  return {
    items: payload.value
      .map((childPayload) => normalizeDriveItem(childPayload, invalidResponseMessage))
      .filter((child): child is GraphDriveItem => child !== null),
    nextLink,
  };
};

export const createGraphClient = (options: CreateGraphClientOptions): GraphClient => {
  const fetchFn = options.fetchFn ?? fetch;
  const boundedRead = async <T>(
    operation: (signal: AbortSignal) => Promise<T>,
    timeoutMs: number,
    signal?: AbortSignal,
  ): Promise<T> => {
    try {
      return await withRequestDeadline(operation, timeoutMs, signal);
    } catch (error) {
      signal?.throwIfAborted();
      if (error instanceof GraphClientError) throw error;
      throw normalizeNetworkError(error);
    }
  };
  const createXhrFn = options.createXhrFn ?? (() => new XMLHttpRequest());
  const toRequestBody = (bytes: Uint8Array): Blob =>
    new Blob([Uint8Array.from(bytes).buffer], { type: 'application/octet-stream' });

  const executeRequest = async (
    url: string,
    init?: RequestInit,
    assertContext?: () => void,
  ): Promise<Response> => {
    let accessToken: string;

    try {
      accessToken = await options.authClient.getAccessToken(GRAPH_ONEDRIVE_FILE_SCOPES);
    } catch (error) {
      throw normalizeAuthError(error);
    }

    assertContext?.();
    init?.signal?.throwIfAborted();
    const requestInit: RequestInit = {
      ...init,
      headers: createAuthorizedHeaders(accessToken, init?.headers),
    };

    let response: Response;

    try {
      response = await fetchFn(url, requestInit);
    } catch (error) {
      throw normalizeNetworkError(error);
    }

    if (!response.ok) {
      throw await normalizeHttpError(response);
    }

    return response;
  };

  // Without a known version the request creates the file and fails when it already exists.
  const putContent = async (
    url: string,
    bytes: Uint8Array,
    expectedETag: string | null,
    assertContext?: () => void,
  ): Promise<GraphUploadResult> => {
    let acceptedStatus: number | undefined;
    try {
      return await withRequestDeadline(async (signal) => {
        const response = await executeRequest(
          url,
          {
            method: 'PUT',
            signal,
            body: toRequestBody(bytes),
            headers: {
              'Content-Type': 'application/octet-stream',
              ...(expectedETag === null ? {} : { 'If-Match': expectedETag }),
            },
          },
          assertContext,
        );
        acceptedStatus = response.status;
        try {
          const payload = await readJsonPayload(
            response,
            'Microsoft Graph upload response did not include the required file fields.',
          );
          return normalizeUploadResult(
            payload,
            'Microsoft Graph upload response did not include the required file fields.',
          );
        } catch (error) {
          // The successful HTTP status already confirms remote acceptance, even if
          // reading or validating the response fails. Callers must reconcile, not PUT again.
          throw new GraphClientError(
            'unknown',
            'Microsoft Graph upload response did not include the required file fields.',
            response.status,
            error,
          );
        }
      }, options.uploadTimeoutMs ?? 120_000);
    } catch (error) {
      if (error instanceof GraphClientError) throw error;
      if (acceptedStatus !== undefined && acceptedStatus >= 200 && acceptedStatus < 300) {
        throw new GraphClientError(
          'unknown',
          'Microsoft Graph accepted the upload but its response could not be read.',
          acceptedStatus,
          error,
        );
      }
      if (error instanceof DOMException && error.name === 'TimeoutError') {
        throw normalizeNetworkError(error);
      }
      throw error;
    }
  };

  const createMissingFolders = async (
    folders: readonly string[],
    assertContext?: () => void,
  ): Promise<void> => {
    for (const [index, name] of folders.entries()) {
      try {
        await boundedRead(
          (signal) =>
            executeRequest(
              buildOwnDrivePathUrl(folders.slice(0, index), '/children'),
              {
                method: 'POST',
                signal,
                body: JSON.stringify({
                  name,
                  folder: {},
                  '@microsoft.graph.conflictBehavior': 'fail',
                }),
                headers: { 'Content-Type': 'application/json' },
              },
              assertContext,
            ),
          options.readTimeoutMs ?? 30_000,
        );
      } catch (error) {
        // An existing folder is exactly what the upload needs.
        if (getErrorCode(error) !== 'conflict') throw error;
      }
    }
  };

  return {
    async listChildren(folder): Promise<readonly GraphDriveItem[]> {
      return boundedRead(async (requestSignal) => {
        const invalidChildrenResponseMessage =
          'Microsoft Graph children response did not include the required file fields.';
        const items: GraphDriveItem[] = [];
        let nextUrl: string | null =
          `${buildFolderChildrenUrl(folder)}?$select=${encodeURIComponent(CHILDREN_FIELDS)}`;

        while (nextUrl !== null) {
          const response = await executeRequest(nextUrl, { signal: requestSignal });
          const payload = await readJsonPayload(response, invalidChildrenResponseMessage);
          const page = normalizeChildrenPayload(payload, invalidChildrenResponseMessage);
          items.push(...page.items);
          nextUrl = page.nextLink;
        }

        return items.sort((left, right) => {
          if (left.kind !== right.kind) {
            return left.kind === 'folder' ? -1 : 1;
          }

          return left.name.localeCompare(right.name, undefined, { sensitivity: 'base' });
        });
      }, options.readTimeoutMs ?? 30_000);
    },

    async resolveFileByPath(binding, signal?: AbortSignal): Promise<DriveItemBinding> {
      return boundedRead(
        async (requestSignal) => {
          const pathUrl = `${buildDriveItemPathUrl(binding)}?$select=${encodeURIComponent(FILE_BINDING_FIELDS)}`;
          const response = await executeRequest(pathUrl, { signal: requestSignal });
          const invalidResponseMessage =
            'Microsoft Graph path lookup response did not include the required file fields.';
          const payload = await readJsonPayload(response, invalidResponseMessage);
          const item = normalizeDriveItem(payload, invalidResponseMessage);

          if (item?.kind === 'folder') {
            throw new GraphClientError(
              'not_found',
              getDefaultErrorMessage('not_found'),
              undefined,
              payload,
            );
          }

          if (item === null) {
            throw new GraphClientError('unknown', invalidResponseMessage, response.status, payload);
          }

          return {
            driveId: item.driveId,
            itemId: item.itemId,
            name: item.name,
            parentPath: item.parentPath,
          };
        },
        options.readTimeoutMs ?? 30_000,
        signal,
      );
    },

    async getFileMetadata(binding, signal?: AbortSignal): Promise<GraphFileMetadata> {
      return boundedRead(
        async (requestSignal) => {
          const metadataUrl = `${buildDriveItemUrl(binding)}?$select=${encodeURIComponent(METADATA_FIELDS)}`;
          const response = await executeRequest(metadataUrl, { signal: requestSignal });
          const payload = await readJsonPayload(
            response,
            'Microsoft Graph metadata response did not include the required file fields.',
          );

          return normalizeGraphItemBase(
            payload,
            'Microsoft Graph metadata response did not include the required file fields.',
          );
        },
        options.readTimeoutMs ?? 30_000,
        signal,
      );
    },

    async getFileDownloadUrl(binding, signal?: AbortSignal): Promise<string> {
      return boundedRead(
        async (requestSignal) => {
          const downloadUrlRequest = `${buildDriveItemUrl(binding)}?select=${encodeURIComponent(DOWNLOAD_URL_FIELDS)}`;
          const response = await executeRequest(downloadUrlRequest, { signal: requestSignal });
          const invalidResponseMessage =
            'Microsoft Graph response did not include a download URL for the selected file.';
          const payload = await readJsonPayload(response, invalidResponseMessage);

          return normalizeDownloadUrl(payload, invalidResponseMessage);
        },
        options.readTimeoutMs ?? 30_000,
        signal,
      );
    },

    async downloadFile(
      downloadUrl,
      onProgress?: (loadedBytes: number, totalBytes: number | null) => void,
      signal?: AbortSignal,
    ): Promise<Uint8Array> {
      return boundedRead(
        async (requestSignal) => {
          let response: Response;

          try {
            response = await fetchFn(downloadUrl, { signal: requestSignal });
          } catch (error) {
            throw normalizeNetworkError(error);
          }

          if (!response.ok) {
            throw await normalizeHttpError(response);
          }

          try {
            const contentLength = response.headers.get('Content-Length');
            const totalBytes = contentLength !== null ? parseInt(contentLength, 10) : null;

            if (onProgress && response.body !== null) {
              const reader = response.body.getReader();
              let loadedBytes = 0;
              const chunks: Uint8Array[] = [];

              while (true) {
                const { done, value } = await reader.read();
                if (done) {
                  break;
                }
                if (value) {
                  chunks.push(value);
                  loadedBytes += value.length;
                  onProgress(loadedBytes, totalBytes);
                }
              }

              const arrayBuffer = new Uint8Array(loadedBytes);
              let offset = 0;
              for (const chunk of chunks) {
                arrayBuffer.set(chunk, offset);
                offset += chunk.length;
              }
              return arrayBuffer;
            }

            const arrayBuffer = await response.arrayBuffer();
            if (onProgress) {
              onProgress(arrayBuffer.byteLength, totalBytes);
            }
            return new Uint8Array(arrayBuffer);
          } catch (error) {
            throw normalizeNetworkError(error);
          }
        },
        options.downloadTimeoutMs ?? 120_000,
        signal,
      );
    },

    async uploadFile(
      binding,
      bytes,
      expectedETag,
      onProgress?: (loadedBytes: number, totalBytes: number | null) => void,
      assertContext?: () => void,
    ): Promise<GraphUploadResult> {
      const url = buildDriveItemUrl(binding, '/content');

      if (onProgress) {
        let accessToken: string;
        try {
          accessToken = await options.authClient.getAccessToken(GRAPH_ONEDRIVE_FILE_SCOPES);
        } catch (error) {
          throw normalizeAuthError(error);
        }

        assertContext?.();
        return new Promise((resolve, reject) => {
          const xhr = createXhrFn();
          xhr.open('PUT', url, true);
          xhr.setRequestHeader('Authorization', `Bearer ${accessToken}`);
          xhr.setRequestHeader('Content-Type', 'application/octet-stream');
          xhr.setRequestHeader('If-Match', expectedETag);
          xhr.timeout = options.uploadTimeoutMs ?? 120_000;

          xhr.upload.onprogress = (event) => {
            if (event.lengthComputable) {
              onProgress(event.loaded, event.total);
            } else {
              onProgress(event.loaded, null);
            }
          };

          xhr.onload = () => {
            if (xhr.status >= 200 && xhr.status < 300) {
              let payload: unknown = null;
              try {
                if (xhr.responseText.trim().length > 0) {
                  payload = JSON.parse(xhr.responseText);
                }
              } catch {
                // ignore
              }
              try {
                resolve(
                  normalizeUploadResult(
                    payload,
                    'Microsoft Graph upload response did not include the required file fields.',
                  ),
                );
              } catch (error) {
                reject(
                  new GraphClientError(
                    'unknown',
                    'Microsoft Graph upload response did not include the required file fields.',
                    xhr.status,
                    error,
                  ),
                );
              }
            } else {
              reject(normalizeXhrError(xhr));
            }
          };

          xhr.onerror = () => {
            reject(
              new GraphClientError(
                'network_error',
                getDefaultErrorMessage('network_error'),
                undefined,
                null,
              ),
            );
          };

          xhr.ontimeout = () => {
            reject(
              new GraphClientError(
                'network_error',
                getDefaultErrorMessage('network_error'),
                undefined,
                null,
              ),
            );
          };
          xhr.onabort = xhr.onerror;

          xhr.send(toRequestBody(bytes));
        });
      }

      return putContent(url, bytes, expectedETag, assertContext);
    },

    async readFileByPath(path, maxBytes, signal): Promise<GraphPathFile | null> {
      return boundedRead(
        async (requestSignal) => {
          let response: Response;
          try {
            response = await executeRequest(buildOwnDrivePathUrl(splitDrivePath(path)), {
              signal: requestSignal,
              cache: 'no-store',
            });
          } catch (error) {
            if (getErrorCode(error) === 'not_found') return null;
            throw error;
          }

          const invalidResponseMessage =
            'Microsoft Graph path response did not include the required file fields.';
          const payload = await readJsonPayload(response, invalidResponseMessage);
          const { eTag, sizeBytes, lastModifiedDateTime } = normalizeGraphItemBase(
            payload,
            invalidResponseMessage,
          );
          if (sizeBytes > maxBytes) return { eTag, lastModifiedDateTime, bytes: null };

          const download = await fetchFn(normalizeDownloadUrl(payload, invalidResponseMessage), {
            signal: requestSignal,
            cache: 'no-store',
          });
          if (!download.ok) throw await normalizeHttpError(download);
          const bytes = new Uint8Array(await download.arrayBuffer());
          return {
            eTag,
            lastModifiedDateTime,
            bytes: bytes.byteLength > maxBytes ? null : bytes,
          };
        },
        options.readTimeoutMs ?? 30_000,
        signal,
      );
    },

    async writeFileByPath(path, bytes, expectedETag, assertContext): Promise<GraphUploadResult> {
      const segments = splitDrivePath(path);
      const url = buildOwnDrivePathUrl(segments, '/content');
      if (expectedETag !== null) return putContent(url, bytes, expectedETag, assertContext);

      const create = () =>
        putContent(
          `${url}?@microsoft.graph.conflictBehavior=fail`,
          bytes,
          expectedETag,
          assertContext,
        );
      try {
        return await create();
      } catch (error) {
        // Graph does not document whether an upload creates missing parent folders.
        if (getErrorCode(error) !== 'not_found') throw error;
        await createMissingFolders(segments.slice(0, -1), assertContext);
        return create();
      }
    },
  };
};
