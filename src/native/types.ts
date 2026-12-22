import {
  ArchiveContainerType,
  FileEntryDescriptor,
  StorageMode,
  WatchedFolder,
} from '../types/models';

export interface PrefsModule {
  readonly isNativeAvailable: boolean;
  getString(key: string): Promise<string | null>;
  setString(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
}

export interface StorageSourceModule {
  readonly isNativeAvailable: boolean;
  getStorageMode(): Promise<StorageMode>;
  hasStoragePermission(): Promise<boolean>;
  requestStoragePermission(): Promise<boolean>;
  scanDeviceStorage(): Promise<FileEntryDescriptor[]>;
  pickFolder(): Promise<WatchedFolder | null>;
  pickCbrFile(): Promise<FileEntryDescriptor | null>;
  listEntries(
    treeUri: string,
    recursive: boolean,
  ): Promise<FileEntryDescriptor[]>;
  releaseFolderPermission(treeUri: string): Promise<void>;
  resolveCanonicalUri(uri: string): Promise<string | null>;
  fileExists(uri: string): Promise<boolean>;
  deleteManagedFile(uri: string): Promise<boolean>;
  getInitialOpenedFile(): Promise<FileEntryDescriptor | null>;
}

export interface ArchiveEngineModule {
  readonly isNativeAvailable: boolean;
  getArchiveInfo(
    uri: string,
  ): Promise<{ pageCount: number; containerType: ArchiveContainerType }>;
  extractCoverToCache(uri: string, cacheKey: string): Promise<string>;
  extractPageToCache(
    uri: string,
    pageIndex: number,
    cacheKey: string,
  ): Promise<string>;
  getCacheUsageBytes(): Promise<number>;
  clearCache(): Promise<number>;
}
