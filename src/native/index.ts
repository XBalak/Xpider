import { NativeModules } from 'react-native';
import {
  ArchiveEngineModule,
  PrefsModule,
  StorageSourceModule,
} from './types';

function createUnavailableStorageStub(): StorageSourceModule {
  return {
    isNativeAvailable: false,
    async getStorageMode() {
      return 'SCOPED_PICKER';
    },
    async hasStoragePermission() {
      return false;
    },
    async requestStoragePermission() {
      return false;
    },
    async scanDeviceStorage() {
      return [];
    },
    async pickFolder() {
      return null;
    },
    async pickCbrFile() {
      return null;
    },
    async listEntries() {
      return [];
    },
    async releaseFolderPermission() {
      return;
    },
    async resolveCanonicalUri() {
      return null;
    },
    async fileExists() {
      return true;
    },
    async deleteManagedFile() {
      return false;
    },
    async getInitialOpenedFile() {
      return null;
    },
  };
}

function createUnavailablePrefsStub(): PrefsModule {
  const memory = new Map<string, string>();
  return {
    isNativeAvailable: false,
    async getString(key) {
      return memory.get(key) ?? null;
    },
    async setString(key, value) {
      memory.set(key, value);
    },
    async remove(key) {
      memory.delete(key);
    },
  };
}

function createUnavailableArchiveStub(): ArchiveEngineModule {
  return {
    isNativeAvailable: false,
    async getArchiveInfo() {
      throw new Error('Native CBR decoder is not linked in this environment.');
    },
    async extractCoverToCache() {
      throw new Error('Native CBR decoder is not linked in this environment.');
    },
    async extractPageToCache() {
      throw new Error('Native CBR decoder is not linked in this environment.');
    },
    async getCacheUsageBytes() {
      return 0;
    },
    async clearCache() {
      return 0;
    },
  };
}

const rawStorage = NativeModules.XpiderStorage as
  | Omit<StorageSourceModule, 'isNativeAvailable'>
  | undefined;

export const StorageSource: StorageSourceModule = rawStorage
  ? {
      isNativeAvailable: true,
      getStorageMode: () => rawStorage.getStorageMode(),
      hasStoragePermission: () => rawStorage.hasStoragePermission(),
      requestStoragePermission: () => rawStorage.requestStoragePermission(),
      scanDeviceStorage: () => rawStorage.scanDeviceStorage(),
      pickFolder: () => rawStorage.pickFolder(),
      pickCbrFile: () => rawStorage.pickCbrFile(),
      listEntries: (uri, recursive) => rawStorage.listEntries(uri, recursive),
      releaseFolderPermission: uri => rawStorage.releaseFolderPermission(uri),
      resolveCanonicalUri: uri => rawStorage.resolveCanonicalUri(uri),
      fileExists: uri => rawStorage.fileExists(uri),
      deleteManagedFile: uri => rawStorage.deleteManagedFile(uri),
      getInitialOpenedFile: () => rawStorage.getInitialOpenedFile(),
    }
  : createUnavailableStorageStub();

const rawPrefs = NativeModules.XpiderPrefs as
  | Omit<PrefsModule, 'isNativeAvailable'>
  | undefined;

export const NativePrefs: PrefsModule = rawPrefs
  ? {
      isNativeAvailable: true,
      getString: key => rawPrefs.getString(key),
      setString: (key, value) => rawPrefs.setString(key, value),
      remove: key => rawPrefs.remove(key),
    }
  : createUnavailablePrefsStub();

const rawArchive = NativeModules.XpiderArchive as
  | Omit<ArchiveEngineModule, 'isNativeAvailable'>
  | undefined;

export const ArchiveEngine: ArchiveEngineModule = rawArchive
  ? {
      isNativeAvailable: true,
      getArchiveInfo: uri => rawArchive.getArchiveInfo(uri),
      extractCoverToCache: (uri, key) =>
        rawArchive.extractCoverToCache(uri, key),
      extractPageToCache: (uri, pageIndex, key) =>
        rawArchive.extractPageToCache(uri, pageIndex, key),
      getCacheUsageBytes: () => rawArchive.getCacheUsageBytes(),
      clearCache: () => rawArchive.clearCache(),
    }
  : createUnavailableArchiveStub();

export const EXTERNAL_FILE_EVENT = 'XpiderExternalFileOpened';
export const EXTERNAL_FILE_ERROR_EVENT = 'XpiderExternalFileError';
