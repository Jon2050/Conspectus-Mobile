// Defines the cache module contract and exports the Dexie-backed cache store entry points.
export interface CachedFileBinding {
  readonly driveId: string;
  readonly itemId: string;
  readonly name: string;
  readonly parentPath: string;
}

export interface CachedSyncMetadata {
  readonly eTag: string;
  readonly lastSyncAtIso: string;
  readonly sha256?: string;
}

export interface CachedDatabaseSnapshot {
  readonly binding: CachedFileBinding;
  readonly metadata: CachedSyncMetadata;
  readonly dbBytes: Uint8Array;
}

export interface CacheStore {
  readMetadata?(binding: CachedFileBinding): Promise<CachedSyncMetadata | null>;
  readSnapshot(binding: CachedFileBinding): Promise<CachedDatabaseSnapshot | null>;
  writeSnapshot(snapshot: CachedDatabaseSnapshot): Promise<void>;
  clearSnapshot(binding: CachedFileBinding): Promise<void>;
  clearAll(): Promise<void>;
}

export {
  appCacheStore,
  closeAppCacheStoreConnections,
  createDexieCacheStore,
} from './dexieCacheStore';
