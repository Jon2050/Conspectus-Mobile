// Defines the public Microsoft Graph types and client contract used by app features.
export interface DriveItemBinding {
  readonly driveId: string;
  readonly itemId: string;
  readonly name: string;
  readonly parentPath: string;
}

export interface DriveFolderReference {
  readonly driveId: string;
  readonly itemId: string;
  readonly path: string;
}

export type GraphDriveItemKind = 'file' | 'folder';

export interface GraphDriveItem {
  readonly driveId: string;
  readonly itemId: string;
  readonly name: string;
  readonly parentPath: string;
  readonly kind: GraphDriveItemKind;
}

export interface GraphFileMetadata {
  readonly eTag: string;
  readonly sizeBytes: number;
  readonly lastModifiedDateTime: string;
  readonly downloadUrl?: string;
}

export interface GraphUploadResult {
  readonly eTag: string;
  readonly sizeBytes: number;
  readonly lastModifiedDateTime: string;
}

export interface GraphPathFile {
  readonly eTag: string;
  readonly lastModifiedDateTime: string;
  /** Null when the file exceeds the caller's size limit. */
  readonly bytes: Uint8Array | null;
}

export type GraphErrorCode =
  | 'unauthorized'
  | 'forbidden'
  | 'not_found'
  | 'conflict'
  | 'network_error'
  | 'unknown';

export interface GraphError {
  readonly code: GraphErrorCode;
  readonly message: string;
  readonly status?: number;
  readonly cause?: unknown;
  readonly retryAfterMs?: number;
}

export interface GraphClient {
  listChildren(folder?: DriveFolderReference): Promise<readonly GraphDriveItem[]>;
  resolveFileByPath(binding: DriveItemBinding, signal?: AbortSignal): Promise<DriveItemBinding>;
  getFileMetadata(binding: DriveItemBinding, signal?: AbortSignal): Promise<GraphFileMetadata>;
  getFileDownloadUrl(binding: DriveItemBinding, signal?: AbortSignal): Promise<string>;
  downloadFile(
    downloadUrl: string,
    onProgress?: (loadedBytes: number, totalBytes: number | null) => void,
    signal?: AbortSignal,
  ): Promise<Uint8Array>;
  uploadFile(
    binding: DriveItemBinding,
    bytes: Uint8Array,
    expectedETag: string,
    onProgress?: (loadedBytes: number, totalBytes: number | null) => void,
    assertContext?: () => void,
  ): Promise<GraphUploadResult>;
  /** Reads a small file of the signed-in user's own drive; null when it does not exist. */
  readFileByPath(
    path: string,
    maxBytes: number,
    signal?: AbortSignal,
  ): Promise<GraphPathFile | null>;
  /** Updates exactly the expected version, or creates the file when no version is given. */
  writeFileByPath(
    path: string,
    bytes: Uint8Array,
    expectedETag: string | null,
    assertContext?: () => void,
  ): Promise<GraphUploadResult>;
}

export { createGraphClient } from './graphClient';
