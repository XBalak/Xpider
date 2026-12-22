import { Alert } from 'react-native';
import { create } from 'zustand';
import {
  AppTab,
  ComicItem,
  FileEntryDescriptor,
  ReaderPreferences,
  ReadingDirection,
  ReadingState,
  SortOption,
  StorageMode,
  ThemeId,
  ViewMode,
  WatchedFolder,
  ZoomFitMode,
} from '../types/models';
import { ArchiveEngine, StorageSource } from '../native';
import {
  DEFAULT_PREFERENCES,
  loadPersistedState,
  savePersistedState,
} from '../storage/preferences';
import {
  buildComicItem,
  DEVICE_STORAGE_FOLDER_ID,
  mergeScannedEntries,
  scanFoldersForCbr,
  ScanSummary,
  SINGLE_FILE_FOLDER_ID,
} from '../services/libraryScanner';
import {
  ComicMetadataResult,
  fetchComicMetadata,
  hydrateComicsMetadata,
} from '../services/mediaCache';

interface XpiderState {
  isHydrated: boolean;
  storageMode: StorageMode;
  storagePermissionGranted: boolean;
  isScanning: boolean;
  noticeMessage: string | null;
  lastScanSummary: ScanSummary | null;
  preferences: ReaderPreferences;
  activeTab: AppTab;
  activeReaderItemId: string | null;
  missingFileItemId: string | null;
  searchOpen: boolean;
  searchQuery: string;
  sortOption: SortOption | null;
  cacheUsageBytes: number;
  watchedFolders: WatchedFolder[];
  items: ComicItem[];
  readingStates: Record<string, ReadingState>;

  hydrate: () => Promise<void>;
  checkPendingExternalFile: () => Promise<void>;
  handleExternalFile: (entry: FileEntryDescriptor) => void;
  setNoticeMessage: (message: string | null) => void;
  clearNotice: () => void;
  dismissStoragePrompt: () => void;

  setTheme: (themeId: ThemeId) => void;
  setFollowSystemDark: (enabled: boolean) => void;
  setWarmthLevel: (level: number) => void;
  setDimnessLevel: (level: number) => void;
  setReadingDirection: (dir: ReadingDirection) => void;
  setViewMode: (mode: ViewMode) => void;
  setZoomFitMode: (mode: ZoomFitMode) => void;
  setKeepZoomLevel: (enabled: boolean) => void;
  setDoubleTapZoomScale: (scale: number) => void;
  setSortOption: (option: SortOption | null) => void;
  setActiveTab: (tab: AppTab) => void;
  setSearchOpen: (open: boolean) => void;
  setSearchQuery: (query: string) => void;

  openReader: (itemId: string, overridePage?: number) => Promise<void>;
  dismissMissingFilePrompt: () => void;
  rescanAfterMissingFile: (itemId?: string) => Promise<void>;
  closeReader: () => void;
  updateProgress: (itemId: string, page: number) => void;
  toggleStopper: (itemId: string, page: number) => void;

  requestStoragePermissionAndScan: () => Promise<void>;
  recheckStoragePermissionAndScan: () => Promise<void>;
  addWatchedFolder: () => Promise<void>;
  removeWatchedFolder: (folderId: string) => Promise<void>;
  pickAndOpenCbrFile: () => Promise<void>;
  relinkComicFile: (itemId: string) => Promise<{ ok: boolean; error?: string }>;
  removeComicItem: (itemId: string) => Promise<void>;
  runScan: () => Promise<void>;
  updateItemMetadata: (itemId: string, metadata: ComicMetadataResult) => void;
  recoverMissingCover: (itemId: string) => void;
  refreshCacheUsage: () => Promise<void>;
  clearCache: () => Promise<number>;
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function persistSnapshot(state: XpiderState): void {
  savePersistedState({
    preferences: state.preferences,
    watchedFolders: state.watchedFolders,
    items: state.items,
    readingStates: state.readingStates,
  });
}

let isHydratingCovers = false;
let isRecoveringCovers = false;
const retriedCoverIds = new Set<string>();
const pendingCoverRecoveryIds: string[] = [];

export const useXpiderStore = create<XpiderState>((set, get) => ({
  isHydrated: false,
  storageMode: 'SCOPED_PICKER',
  storagePermissionGranted: false,
  isScanning: false,
  noticeMessage: null,
  lastScanSummary: null,
  preferences: { ...DEFAULT_PREFERENCES },
  activeTab: 'LIBRARY',
  activeReaderItemId: null,
  missingFileItemId: null,
  searchOpen: false,
  searchQuery: '',
  sortOption: null,
  cacheUsageBytes: 0,
  watchedFolders: [],
  items: [],
  readingStates: {},

  hydrate: async () => {
    const persisted = await loadPersistedState();
    let storageMode: StorageMode = 'SCOPED_PICKER';
    let hasPermission = false;

    if (StorageSource.isNativeAvailable) {
      storageMode = await StorageSource.getStorageMode().catch(
        () => 'SCOPED_PICKER' as StorageMode,
      );
      if (
        storageMode === 'LEGACY_PERMISSION' ||
        storageMode === 'ALL_FILES_ACCESS'
      ) {
        hasPermission = await StorageSource.hasStoragePermission().catch(
          () => false,
        );
      }
    }

    set({
      isHydrated: true,
      storageMode,
      storagePermissionGranted: hasPermission,
      preferences: persisted.preferences,
      watchedFolders: persisted.watchedFolders,
      items: persisted.items,
      readingStates: persisted.readingStates,
    });

    get().refreshCacheUsage().catch(() => {});
    await get().checkPendingExternalFile();

    // Auto-scan quietly on launch if already granted or folders are saved
    const state = get();
    if (
      StorageSource.isNativeAvailable &&
      !state.activeReaderItemId &&
      (hasPermission || state.watchedFolders.length > 0)
    ) {
      state.runScan().catch(() => {});
    } else if (state.items.length > 0 && !isHydratingCovers) {
      isHydratingCovers = true;
      hydrateComicsMetadata(state.items, (itemId, metadata) => {
        get().updateItemMetadata(itemId, metadata);
      })
        .catch(() => {})
        .finally(() => {
          isHydratingCovers = false;
        });
    }
  },

  checkPendingExternalFile: async () => {
    if (!StorageSource.isNativeAvailable) {
      return;
    }
    try {
      const pending = await StorageSource.getInitialOpenedFile();
      if (pending) {
        get().handleExternalFile(pending);
      }
    } catch (err) {
      const msg =
        err instanceof Error && err.message
          ? err.message
          : 'Unsupported file format. Xpider only supports .cbr comic files.';
      set({ noticeMessage: msg });
      Alert.alert('Unsupported File', msg);
    }
  },

  handleExternalFile: entry => {
    const currentItems = get().items;
    const currentReadingStates = get().readingStates;

    // Tier 1 (exact O(1)-style canonical URI match): if already in All Comics,
    // open the existing card directly — keeps progress/stopper and moves it to Recent.
    const exactMatch = currentItems.find(i => i.uri === entry.uri);
    if (exactMatch && exactMatch.sourceType !== 'TEMP_SESSION') {
      get().openReader(exactMatch.id);
      return;
    }

    // Tier 2 (ReadEra-style fallback when Android hides the real path behind content://):
    // match by fileName + fileSizeBytes so picking an already-listed comic never duplicates it.
    if (entry.uri.startsWith('content://') && entry.sizeBytes > 0) {
      const targetName = entry.name.trim().toLowerCase();
      const candidates = currentItems.filter(
        i =>
          i.sourceType !== 'TEMP_SESSION' &&
          i.fileName.trim().toLowerCase() === targetName &&
          i.fileSizeBytes === entry.sizeBytes,
      );
      if (candidates.length > 0) {
        candidates.sort(
          (a, b) =>
            (currentReadingStates[b.id]?.lastReadAt ?? 0) -
            (currentReadingStates[a.id]?.lastReadAt ?? 0),
        );
        get().openReader(candidates[0].id);
        return;
      }
    }

    const existing = exactMatch;
    const built = buildComicItem(
      entry,
      existing?.folderId ?? SINGLE_FILE_FOLDER_ID,
      existing,
      existing ? Boolean(existing.isSingleFile) : true,
    );
    if (!built) {
      const msg =
        'Unsupported file format. Xpider only supports .cbr comic files.';
      set({ noticeMessage: msg });
      Alert.alert('Unsupported File', msg);
      return;
    }

    const now = Date.now();
    set(state => {
      const nextItems = existing
        ? state.items.map(i => (i.id === existing.id ? built : i))
        : [built, ...state.items];
      const existingReading = state.readingStates[built.id];
      const nextReadingStates: Record<string, ReadingState> = {
        ...state.readingStates,
        [built.id]: existingReading
          ? { ...existingReading, lastReadAt: now }
          : {
              itemId: built.id,
              currentPage: 1,
              scrollProgress: 0,
              stopperPage: null,
              lastReadAt: now,
              isCompleted: false,
            },
      };
      persistSnapshot({
        ...state,
        items: nextItems,
        readingStates: nextReadingStates,
      });
      return {
        noticeMessage: null,
        items: nextItems,
        readingStates: nextReadingStates,
        activeReaderItemId: built.id,
      };
    });
  },

  setNoticeMessage: message => set({ noticeMessage: message }),

  clearNotice: () => set({ noticeMessage: null }),

  dismissStoragePrompt: () =>
    set(state => {
      const preferences = { ...state.preferences, hasSeenStoragePrompt: true };
      persistSnapshot({ ...state, preferences });
      return { preferences };
    }),

  setTheme: themeId =>
    set(state => {
      const preferences = {
        ...state.preferences,
        themeId,
        followSystemDark: false,
      };
      persistSnapshot({ ...state, preferences });
      return { preferences };
    }),

  setFollowSystemDark: followSystemDark =>
    set(state => {
      const preferences = { ...state.preferences, followSystemDark };
      persistSnapshot({ ...state, preferences });
      return { preferences };
    }),

  setWarmthLevel: level =>
    set(state => {
      const preferences = {
        ...state.preferences,
        warmthLevel: Math.round(clamp(level, 0, 0.4) * 1000) / 1000,
      };
      persistSnapshot({ ...state, preferences });
      return { preferences };
    }),

  setDimnessLevel: level =>
    set(state => {
      const preferences = {
        ...state.preferences,
        dimnessLevel: clamp(level, 0, 0.65),
      };
      persistSnapshot({ ...state, preferences });
      return { preferences };
    }),

  setReadingDirection: readingDirection =>
    set(state => {
      const preferences = { ...state.preferences, readingDirection };
      persistSnapshot({ ...state, preferences });
      return { preferences };
    }),

  setViewMode: viewMode =>
    set(state => {
      const preferences = { ...state.preferences, viewMode };
      persistSnapshot({ ...state, preferences });
      return { preferences };
    }),

  setZoomFitMode: zoomFitMode =>
    set(state => {
      const preferences = { ...state.preferences, zoomFitMode };
      persistSnapshot({ ...state, preferences });
      return { preferences };
    }),

  setKeepZoomLevel: keepZoomLevel =>
    set(state => {
      const preferences = { ...state.preferences, keepZoomLevel };
      persistSnapshot({ ...state, preferences });
      return { preferences };
    }),

  setDoubleTapZoomScale: scale =>
    set(state => {
      const preferences = {
        ...state.preferences,
        doubleTapZoomScale: clamp(scale, 1.5, 5.0),
      };
      persistSnapshot({ ...state, preferences });
      return { preferences };
    }),

  setSortOption: sortOption => set({ sortOption }),

  setActiveTab: activeTab => set({ activeTab }),
  setSearchOpen: searchOpen => set({ searchOpen }),
  setSearchQuery: searchQuery => set({ searchQuery }),

  openReader: async (itemId, overridePage) => {
    const initial = get().items.find(i => i.id === itemId);
    if (!initial) {
      return;
    }
    if (
      StorageSource.isNativeAvailable &&
      initial.sourceType !== 'TEMP_SESSION'
    ) {
      const exists = await StorageSource.fileExists(initial.uri).catch(
        () => false,
      );
      if (!exists) {
        set({ missingFileItemId: itemId });
        return;
      }
    }

    set(state => {
      const item = state.items.find(i => i.id === itemId);
      if (!item) {
        return state;
      }
      const existing = state.readingStates[itemId];
      const maxPage = Math.max(1, item.pageCount || 1);
      const nextPage = clamp(overridePage ?? existing?.currentPage ?? 1, 1, maxPage);
      const progress = item.pageCount > 0 ? clamp(nextPage / item.pageCount, 0, 1) : 0;
      const readingStates: Record<string, ReadingState> = {
        ...state.readingStates,
        [itemId]: {
          itemId,
          currentPage: nextPage,
          scrollProgress: progress,
          stopperPage: existing?.stopperPage ?? null,
          lastReadAt: Date.now(),
          isCompleted: item.pageCount > 0 && nextPage >= item.pageCount,
        },
      };
      persistSnapshot({ ...state, readingStates });
      return {
        activeReaderItemId: itemId,
        missingFileItemId: null,
        readingStates,
      };
    });
  },

  dismissMissingFilePrompt: () => set({ missingFileItemId: null }),

  rescanAfterMissingFile: async itemId => {
    const targetId = itemId ?? get().missingFileItemId ?? undefined;
    set(state => ({
      missingFileItemId: null,
      activeReaderItemId:
        targetId && state.activeReaderItemId === targetId
          ? null
          : state.activeReaderItemId,
    }));

    await get().runScan();

    if (targetId && StorageSource.isNativeAvailable) {
      const remaining = get().items.find(i => i.id === targetId);
      if (remaining && remaining.sourceType !== 'TEMP_SESSION') {
        const stillExists = await StorageSource.fileExists(remaining.uri).catch(
          () => false,
        );
        if (!stillExists) {
          await get().removeComicItem(targetId);
        }
      }
    }
  },

  closeReader: () => {
    set(state => {
      const activeItem = state.activeReaderItemId
        ? state.items.find(i => i.id === state.activeReaderItemId)
        : null;
      if (activeItem?.sourceType === 'TEMP_SESSION') {
        const nextItems = state.items.filter(i => i.id !== activeItem.id);
        const nextReadingStates = { ...state.readingStates };
        delete nextReadingStates[activeItem.id];
        return {
          activeReaderItemId: null,
          items: nextItems,
          readingStates: nextReadingStates,
        };
      }
      return { activeReaderItemId: null };
    });
    get().refreshCacheUsage().catch(() => {});
  },

  updateProgress: (itemId, page) =>
    set(state => {
      const item = state.items.find(i => i.id === itemId);
      if (!item) {
        return state;
      }
      const existing = state.readingStates[itemId];
      const maxPage = Math.max(1, item.pageCount || page || 1);
      const nextPage = clamp(Math.round(page), 1, maxPage);
      const progress = item.pageCount > 0 ? clamp(nextPage / item.pageCount, 0, 1) : 0;
      const readingStates: Record<string, ReadingState> = {
        ...state.readingStates,
        [itemId]: {
          itemId,
          currentPage: nextPage,
          scrollProgress: progress,
          stopperPage: existing?.stopperPage ?? null,
          lastReadAt: Date.now(),
          isCompleted: item.pageCount > 0 && nextPage >= item.pageCount,
        },
      };
      persistSnapshot({ ...state, readingStates });
      return { readingStates };
    }),

  toggleStopper: (itemId, page) =>
    set(state => {
      const existing = state.readingStates[itemId];
      if (!existing) {
        return state;
      }
      const nextStopper = existing.stopperPage === page ? null : page;
      const readingStates: Record<string, ReadingState> = {
        ...state.readingStates,
        [itemId]: {
          ...existing,
          stopperPage: nextStopper,
        },
      };
      persistSnapshot({ ...state, readingStates });
      return { readingStates };
    }),

  requestStoragePermissionAndScan: async () => {
    if (!StorageSource.isNativeAvailable) {
      return;
    }
    set(state => {
      const preferences = { ...state.preferences, hasSeenStoragePrompt: true };
      persistSnapshot({ ...state, preferences });
      return { noticeMessage: null, preferences };
    });
    try {
      const granted = await StorageSource.requestStoragePermission();
      if (get().storageMode === 'ALL_FILES_ACCESS' && !granted) {
        // Android 11+ opens the System Settings toggle; recheckStoragePermissionAndScan
        // triggers automatically when the user returns to Xpider.
        return;
      }
      if (!granted) {
        set({
          storagePermissionGranted: false,
          noticeMessage:
            'Storage permission was denied. You can also choose a folder or open a .cbr file manually.',
        });
        return;
      }
      set({ storagePermissionGranted: true });
      await get().runScan();
    } catch (err) {
      set({
        noticeMessage:
          err instanceof Error
            ? err.message
            : 'Unable to request storage permission.',
      });
    }
  },

  recheckStoragePermissionAndScan: async () => {
    if (!StorageSource.isNativeAvailable) {
      return;
    }
    const { storageMode, storagePermissionGranted } = get();
    if (
      storageMode !== 'LEGACY_PERMISSION' &&
      storageMode !== 'ALL_FILES_ACCESS'
    ) {
      return;
    }
    const nowGranted = await StorageSource.hasStoragePermission().catch(
      () => false,
    );
    if (nowGranted && !storagePermissionGranted) {
      set(state => {
        const preferences = { ...state.preferences, hasSeenStoragePrompt: true };
        persistSnapshot({ ...state, preferences });
        return { storagePermissionGranted: true, preferences };
      });
      await get().runScan();
    } else if (!nowGranted && storagePermissionGranted) {
      set({ storagePermissionGranted: false });
    }
  },

  addWatchedFolder: async () => {
    if (!StorageSource.isNativeAvailable) {
      return;
    }
    set({ noticeMessage: null });
    try {
      const picked = await StorageSource.pickFolder();
      if (!picked) {
        return;
      }
      set(state => {
        const watchedFolders = [
          ...state.watchedFolders.filter(f => f.uri !== picked.uri),
          picked,
        ];
        persistSnapshot({ ...state, watchedFolders });
        return { watchedFolders, activeTab: 'LIBRARY' };
      });
      await get().runScan();
    } catch (err) {
      set({
        noticeMessage:
          err instanceof Error ? err.message : 'Unable to open folder picker.',
      });
    }
  },

  removeWatchedFolder: async folderId => {
    const folder = get().watchedFolders.find(f => f.id === folderId);
    if (folder && StorageSource.isNativeAvailable) {
      await StorageSource.releaseFolderPermission(folder.uri).catch(() => {});
    }
    set(state => {
      const watchedFolders = state.watchedFolders.filter(f => f.id !== folderId);
      const items = state.items.filter(i => i.folderId !== folderId);
      persistSnapshot({ ...state, watchedFolders, items });
      return { watchedFolders, items };
    });
  },

  pickAndOpenCbrFile: async () => {
    if (!StorageSource.isNativeAvailable) {
      return;
    }
    set({ noticeMessage: null });
    try {
      const file = await StorageSource.pickCbrFile();
      if (!file) {
        return;
      }
      get().handleExternalFile(file);
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Please select a .cbr comic file.';
      set({ noticeMessage: msg });
    }
  },

  relinkComicFile: async itemId => {
    if (!StorageSource.isNativeAvailable) {
      return { ok: false, error: 'File picker is not available in this build.' };
    }
    const current = get().items.find(i => i.id === itemId);
    if (!current) {
      return { ok: false };
    }
    try {
      const picked = await StorageSource.pickCbrFile();
      if (!picked) {
        return { ok: false };
      }
      if (picked.sourceType === 'TEMP_SESSION') {
        return {
          ok: false,
          error:
            'This file provider only allows temporary access. Please select the .cbr file directly from phone storage (Downloads or Comics).',
        };
      }
      const rebuilt = buildComicItem(
        picked,
        current.folderId,
        current,
        Boolean(current.isSingleFile),
      );
      if (!rebuilt) {
        return { ok: false, error: 'Please select a .cbr comic file.' };
      }

      let staleManagedUriToDelete: string | null = null;
      set(state => {
        const duplicate = state.items.find(
          i =>
            i.id !== itemId &&
            (i.uri === picked.uri ||
              (Boolean(picked.contentHash) &&
                i.contentHash === picked.contentHash)),
        );
        const currentReading = state.readingStates[itemId];

        if (duplicate) {
          const dupReading = state.readingStates[duplicate.id];
          const now = Date.now();
          const mergedPage = Math.max(
            currentReading?.currentPage ?? 1,
            dupReading?.currentPage ?? 1,
          );
          const mergedMaxPage = Math.max(
            duplicate.pageCount || 0,
            current.pageCount || 0,
          );
          const clampedPage =
            mergedMaxPage > 0 ? clamp(mergedPage, 1, mergedMaxPage) : mergedPage;
          const nextItems = state.items.filter(i => i.id !== itemId);
          const nextReadingStates: Record<string, ReadingState> = {
            ...state.readingStates,
            [duplicate.id]: {
              itemId: duplicate.id,
              currentPage: clampedPage,
              scrollProgress:
                mergedMaxPage > 0 ? clamp(clampedPage / mergedMaxPage, 0, 1) : 0,
              stopperPage:
                currentReading?.stopperPage ?? dupReading?.stopperPage ?? null,
              lastReadAt: now,
              isCompleted: mergedMaxPage > 0 && clampedPage >= mergedMaxPage,
            },
          };
          delete nextReadingStates[itemId];

          if (
            current.sourceType === 'MANAGED_LOCAL' &&
            current.uri !== duplicate.uri &&
            !nextItems.some(i => i.uri === current.uri)
          ) {
            staleManagedUriToDelete = current.uri;
          }

          persistSnapshot({
            ...state,
            items: nextItems,
            readingStates: nextReadingStates,
          });
          return {
            items: nextItems,
            readingStates: nextReadingStates,
            activeReaderItemId:
              state.activeReaderItemId === itemId
                ? duplicate.id
                : state.activeReaderItemId,
            noticeMessage: null,
          };
        }

        const updatedItem: ComicItem = {
          ...rebuilt,
          id: itemId,
          dateAdded: current.dateAdded,
          coverPalette: current.coverPalette,
          pageCount:
            rebuilt.fileSizeBytes === current.fileSizeBytes
              ? current.pageCount
              : 0,
          coverCachePath: undefined,
          containerType: undefined,
        };
        const nextItems = state.items.map(i =>
          i.id === itemId ? updatedItem : i,
        );
        if (
          current.sourceType === 'MANAGED_LOCAL' &&
          current.uri !== updatedItem.uri &&
          !nextItems.some(i => i.uri === current.uri)
        ) {
          staleManagedUriToDelete = current.uri;
        }
        persistSnapshot({ ...state, items: nextItems });
        return {
          items: nextItems,
          noticeMessage: null,
        };
      });

      if (staleManagedUriToDelete) {
        StorageSource.deleteManagedFile(staleManagedUriToDelete).catch(
          () => {},
        );
      }
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        error:
          err instanceof Error && err.message
            ? err.message
            : 'Unable to re-link this .cbr comic file.',
      };
    }
  },

  removeComicItem: async itemId => {
    const target = get().items.find(i => i.id === itemId);
    if (!target) {
      return;
    }
    let managedUriToDelete: string | null = null;
    set(state => {
      const nextItems = state.items.filter(i => i.id !== itemId);
      const nextReadingStates = { ...state.readingStates };
      delete nextReadingStates[itemId];
      if (
        target.sourceType === 'MANAGED_LOCAL' &&
        !nextItems.some(i => i.uri === target.uri)
      ) {
        managedUriToDelete = target.uri;
      }
      persistSnapshot({
        ...state,
        items: nextItems,
        readingStates: nextReadingStates,
      });
      return {
        items: nextItems,
        readingStates: nextReadingStates,
        activeReaderItemId:
          state.activeReaderItemId === itemId ? null : state.activeReaderItemId,
      };
    });
    if (managedUriToDelete && StorageSource.isNativeAvailable) {
      await StorageSource.deleteManagedFile(managedUriToDelete).catch(() => {});
    }
  },

  runScan: async () => {
    if (!StorageSource.isNativeAvailable) {
      return;
    }
    const { storageMode, watchedFolders, items: existingItems } = get();
    const canScanDevice =
      storageMode === 'LEGACY_PERMISSION' || storageMode === 'ALL_FILES_ACCESS'
        ? await StorageSource.hasStoragePermission().catch(() => false)
        : false;

    if (!canScanDevice && watchedFolders.length === 0) {
      set({
        isScanning: false,
        storagePermissionGranted: canScanDevice,
      });
      return;
    }

    set({
      isScanning: true,
      storagePermissionGranted: canScanDevice,
      noticeMessage: null,
    });

    try {
      const collected: Array<{ entry: FileEntryDescriptor; folderId: string }> = [];
      const errors: string[] = [];

      if (canScanDevice) {
        try {
          const deviceFiles = await StorageSource.scanDeviceStorage();
          for (const entry of deviceFiles) {
            collected.push({ entry, folderId: DEVICE_STORAGE_FOLDER_ID });
          }
        } catch (err) {
          errors.push(
            err instanceof Error
              ? err.message
              : 'Could not scan device storage.',
          );
        }
      }

      let updatedFolders = watchedFolders;
      if (watchedFolders.length > 0) {
        const folderScan = await scanFoldersForCbr(watchedFolders, StorageSource);
        collected.push(...folderScan.entries);
        updatedFolders = folderScan.updatedFolders;
        errors.push(...folderScan.errors);
      }

      const merged = mergeScannedEntries(collected, existingItems, true);

      // Reconcile any legacy content:// single-file duplicates against scanned file:// items
      // (Tier 1: canonical path match; Tier 2: fileName + fileSizeBytes fallback), preserving
      // the furthest/most recent reading progress on the surviving file:// card.
      const fileItemsByUri = new Map<string, ComicItem>();
      const fileItemsByNameSize = new Map<string, ComicItem>();
      for (const item of merged.items) {
        if (item.uri.startsWith('file://')) {
          fileItemsByUri.set(item.uri, item);
          if (item.fileSizeBytes > 0) {
            const nsKey = `${item.fileName.trim().toLowerCase()}:${item.fileSizeBytes}`;
            if (!fileItemsByNameSize.has(nsKey)) {
              fileItemsByNameSize.set(nsKey, item);
            }
          }
        }
      }

      const duplicateRemaps = new Map<string, string>();
      if (fileItemsByUri.size > 0) {
        for (const item of merged.items) {
          if (
            !item.uri.startsWith('content://') ||
            item.sourceType === 'TEMP_SESSION'
          ) {
            continue;
          }
          const resolvedUri = await StorageSource.resolveCanonicalUri(
            item.uri,
          ).catch(() => null);
          let canonicalTarget = resolvedUri
            ? fileItemsByUri.get(resolvedUri)
            : undefined;
          if (!canonicalTarget && item.fileSizeBytes > 0) {
            const nsKey = `${item.fileName.trim().toLowerCase()}:${item.fileSizeBytes}`;
            canonicalTarget = fileItemsByNameSize.get(nsKey);
          }
          if (canonicalTarget && canonicalTarget.id !== item.id) {
            duplicateRemaps.set(item.id, canonicalTarget.id);
          }
        }
      }

      retriedCoverIds.clear();

      set(state => {
        let nextItems = merged.items;
        let nextReadingStates = state.readingStates;
        let nextActiveReaderId = state.activeReaderItemId;

        if (duplicateRemaps.size > 0) {
          const itemUpdates = new Map<string, ComicItem>();
          const byId = new Map<string, ComicItem>();
          for (const it of nextItems) {
            byId.set(it.id, it);
          }
          nextReadingStates = { ...state.readingStates };

          for (const [dupId, targetId] of duplicateRemaps.entries()) {
            const dupItem = byId.get(dupId);
            const targetItem = itemUpdates.get(targetId) ?? byId.get(targetId);
            if (!targetItem) {
              continue;
            }
            const nextPageCount =
              targetItem.pageCount > 0
                ? targetItem.pageCount
                : dupItem?.pageCount ?? 0;
            const nextCoverPath =
              targetItem.coverCachePath ?? dupItem?.coverCachePath;
            itemUpdates.set(targetId, {
              ...targetItem,
              pageCount: nextPageCount,
              coverCachePath: nextCoverPath,
            });

            const dupReading = nextReadingStates[dupId];
            const targetReading = nextReadingStates[targetId];
            if (dupReading) {
              const mergedPage = Math.max(
                dupReading.currentPage,
                targetReading?.currentPage ?? 1,
              );
              const clampedPage =
                nextPageCount > 0
                  ? clamp(mergedPage, 1, nextPageCount)
                  : mergedPage;
              nextReadingStates[targetId] = {
                itemId: targetId,
                currentPage: clampedPage,
                scrollProgress:
                  nextPageCount > 0
                    ? clamp(clampedPage / nextPageCount, 0, 1)
                    : Math.max(
                        dupReading.scrollProgress,
                        targetReading?.scrollProgress ?? 0,
                      ),
                stopperPage:
                  targetReading?.stopperPage ?? dupReading.stopperPage ?? null,
                lastReadAt: Math.max(
                  dupReading.lastReadAt,
                  targetReading?.lastReadAt ?? 0,
                ),
                isCompleted:
                  nextPageCount > 0
                    ? clampedPage >= nextPageCount
                    : Boolean(
                        targetReading?.isCompleted || dupReading.isCompleted,
                      ),
              };
              delete nextReadingStates[dupId];
            }
            if (nextActiveReaderId === dupId) {
              nextActiveReaderId = targetId;
            }
          }

          nextItems = nextItems
            .filter(it => !duplicateRemaps.has(it.id))
            .map(it => itemUpdates.get(it.id) ?? it);
        }

        const summary: ScanSummary = {
          scannedAt: Date.now(),
          totalFilesFound: nextItems.length,
          errors,
        };

        persistSnapshot({
          ...state,
          watchedFolders: updatedFolders,
          items: nextItems,
          readingStates: nextReadingStates,
        });
        return {
          isScanning: false,
          watchedFolders: updatedFolders,
          items: nextItems,
          readingStates: nextReadingStates,
          activeReaderItemId: nextActiveReaderId,
          lastScanSummary: summary,
          noticeMessage: errors.length > 0 ? errors[0] : null,
        };
      });

      const finalItems = get().items;
      if (finalItems.length > 0 && !isHydratingCovers) {
        isHydratingCovers = true;
        hydrateComicsMetadata(finalItems, (itemId, metadata) => {
          get().updateItemMetadata(itemId, metadata);
        })
          .catch(() => {})
          .finally(() => {
            isHydratingCovers = false;
          });
      }
    } catch (err) {
      set({
        isScanning: false,
        noticeMessage:
          err instanceof Error ? err.message : 'Unable to scan for .cbr files.',
      });
    }
  },

  updateItemMetadata: (itemId, metadata) =>
    set(state => {
      const target = state.items.find(i => i.id === itemId);
      if (!target) {
        return state;
      }
      const nextPageCount = metadata.pageCount > 0 ? metadata.pageCount : target.pageCount;
      const nextCoverPath = metadata.coverCachePath ?? target.coverCachePath;
      const nextContainerType = metadata.containerType ?? target.containerType;
      if (
        nextPageCount === target.pageCount &&
        nextCoverPath === target.coverCachePath &&
        nextContainerType === target.containerType
      ) {
        return state;
      }

      const items = state.items.map(item =>
        item.id === itemId
          ? {
              ...item,
              pageCount: nextPageCount,
              coverCachePath: nextCoverPath,
              containerType: nextContainerType,
            }
          : item,
      );

      let readingStates = state.readingStates;
      const existingReading = state.readingStates[itemId];
      if (existingReading && nextPageCount > 0) {
        const clampedPage = clamp(existingReading.currentPage, 1, nextPageCount);
        const progress = clamp(clampedPage / nextPageCount, 0, 1);
        readingStates = {
          ...state.readingStates,
          [itemId]: {
            ...existingReading,
            currentPage: clampedPage,
            scrollProgress: progress,
            isCompleted: clampedPage >= nextPageCount,
          },
        };
      }

      persistSnapshot({ ...state, items, readingStates });
      return { items, readingStates };
    }),

  recoverMissingCover: itemId => {
    if (!ArchiveEngine.isNativeAvailable || retriedCoverIds.has(itemId)) {
      return;
    }
    const target = get().items.find(i => i.id === itemId);
    if (!target || !target.coverCachePath) {
      return;
    }
    retriedCoverIds.add(itemId);
    // Clear stale cache path so BookCoverArt resets its failed state and retries once re-extracted.
    set(state => {
      const items = state.items.map(item =>
        item.id === itemId ? { ...item, coverCachePath: undefined } : item,
      );
      persistSnapshot({ ...state, items });
      return { items };
    });

    if (!pendingCoverRecoveryIds.includes(itemId)) {
      pendingCoverRecoveryIds.push(itemId);
    }
    if (isRecoveringCovers) {
      return;
    }
    isRecoveringCovers = true;
    (async () => {
      try {
        while (pendingCoverRecoveryIds.length > 0) {
          const nextId = pendingCoverRecoveryIds.shift();
          if (!nextId) {
            continue;
          }
          const currentItem = get().items.find(i => i.id === nextId);
          if (!currentItem || currentItem.coverCachePath) {
            continue;
          }
          const metadata = await fetchComicMetadata(currentItem);
          if (metadata) {
            get().updateItemMetadata(nextId, metadata);
          }
        }
      } finally {
        isRecoveringCovers = false;
      }
    })().catch(() => {});
  },

  refreshCacheUsage: async () => {
    if (!ArchiveEngine.isNativeAvailable) {
      return;
    }
    const bytes = await ArchiveEngine.getCacheUsageBytes().catch(() => 0);
    set({ cacheUsageBytes: Math.max(0, bytes) });
  },

  clearCache: async () => {
    const freed = ArchiveEngine.isNativeAvailable
      ? await ArchiveEngine.clearCache().catch(() => 0)
      : 0;
    set(state => {
      const items = state.items.map(item => ({
        ...item,
        coverCachePath: undefined,
      }));
      persistSnapshot({ ...state, items });
      return { items, cacheUsageBytes: 0 };
    });
    return freed;
  },
}));
