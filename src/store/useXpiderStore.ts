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
  searchOpen: boolean;
  searchQuery: string;
  sortOption: SortOption;
  watchedFolders: WatchedFolder[];
  items: ComicItem[];
  readingStates: Record<string, ReadingState>;

  hydrate: () => Promise<void>;
  checkPendingExternalFile: () => Promise<void>;
  handleExternalFile: (entry: FileEntryDescriptor) => void;
  clearNotice: () => void;

  setTheme: (themeId: ThemeId) => void;
  setFollowSystemDark: (enabled: boolean) => void;
  setWarmthLevel: (level: number) => void;
  setDimnessLevel: (level: number) => void;
  setReadingDirection: (dir: ReadingDirection) => void;
  setViewMode: (mode: ViewMode) => void;
  setSortOption: (option: SortOption) => void;
  setActiveTab: (tab: AppTab) => void;
  setSearchOpen: (open: boolean) => void;
  setSearchQuery: (query: string) => void;

  openReader: (itemId: string, overridePage?: number) => void;
  closeReader: () => void;
  updateProgress: (itemId: string, page: number) => void;
  toggleStopper: (itemId: string, page: number) => void;

  requestLegacyPermissionAndScan: () => Promise<void>;
  addWatchedFolder: () => Promise<void>;
  removeWatchedFolder: (folderId: string) => Promise<void>;
  pickAndOpenCbrFile: () => Promise<void>;
  runScan: () => Promise<void>;
  updateItemMetadata: (itemId: string, metadata: ComicMetadataResult) => void;
  recoverMissingCover: (itemId: string) => void;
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
  searchOpen: false,
  searchQuery: '',
  sortOption: 'NAME_ASC',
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
      if (storageMode === 'LEGACY_PERMISSION') {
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

    await get().checkPendingExternalFile();

    // Auto-scan quietly on launch if already granted or folders are saved
    const state = get();
    if (
      StorageSource.isNativeAvailable &&
      !state.activeReaderItemId &&
      ((storageMode === 'LEGACY_PERMISSION' && hasPermission) ||
        state.watchedFolders.length > 0)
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
    } catch {
      // Ignore malformed external intents safely
    }
  },

  handleExternalFile: entry => {
    const currentItems = get().items;
    const existing = currentItems.find(i => i.uri === entry.uri);
    const built = buildComicItem(
      entry,
      existing?.folderId ?? SINGLE_FILE_FOLDER_ID,
      existing,
      existing ? Boolean(existing.isSingleFile) : true,
    );
    if (!built) {
      set({ noticeMessage: 'Only .cbr comic files are supported.' });
      return;
    }
    const now = Date.now();
    set(state => {
      const nextItems = existing
        ? state.items.map(i => (i.id === built.id ? built : i))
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
      const next: XpiderState = {
        ...state,
        noticeMessage: null,
        items: nextItems,
        readingStates: nextReadingStates,
        activeReaderItemId: built.id,
      };
      persistSnapshot(next);
      return {
        noticeMessage: null,
        items: nextItems,
        readingStates: nextReadingStates,
        activeReaderItemId: built.id,
      };
    });
  },

  clearNotice: () => set({ noticeMessage: null }),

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

  setSortOption: sortOption => set({ sortOption }),

  setActiveTab: activeTab => set({ activeTab }),
  setSearchOpen: searchOpen => set({ searchOpen }),
  setSearchQuery: searchQuery => set({ searchQuery }),

  openReader: (itemId, overridePage) =>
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
        readingStates,
      };
    }),

  closeReader: () => set({ activeReaderItemId: null }),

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

  requestLegacyPermissionAndScan: async () => {
    if (!StorageSource.isNativeAvailable) {
      return;
    }
    set({ noticeMessage: null });
    try {
      const granted = await StorageSource.requestStoragePermission();
      if (!granted) {
        set({
          storagePermissionGranted: false,
          noticeMessage:
            'Storage permission was denied. You can also tap "Open .cbr File" or "Choose Comics Folder".',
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

  runScan: async () => {
    if (!StorageSource.isNativeAvailable) {
      return;
    }
    const { storageMode, watchedFolders, items: existingItems } = get();
    const hasLegacy =
      storageMode === 'LEGACY_PERMISSION'
        ? await StorageSource.hasStoragePermission().catch(() => false)
        : false;

    if (!hasLegacy && watchedFolders.length === 0) {
      set({
        isScanning: false,
        storagePermissionGranted: hasLegacy,
      });
      return;
    }

    set({ isScanning: true, storagePermissionGranted: hasLegacy, noticeMessage: null });

    try {
      const collected: Array<{ entry: FileEntryDescriptor; folderId: string }> = [];
      const errors: string[] = [];

      if (hasLegacy) {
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
      retriedCoverIds.clear();
      const summary: ScanSummary = {
        scannedAt: Date.now(),
        totalFilesFound: merged.totalFound,
        errors,
      };

      set(state => {
        persistSnapshot({
          ...state,
          watchedFolders: updatedFolders,
          items: merged.items,
        });
        return {
          isScanning: false,
          watchedFolders: updatedFolders,
          items: merged.items,
          lastScanSummary: summary,
          noticeMessage: errors.length > 0 ? errors[0] : null,
        };
      });

      if (merged.items.length > 0 && !isHydratingCovers) {
        isHydratingCovers = true;
        hydrateComicsMetadata(merged.items, (itemId, metadata) => {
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
      if (
        nextPageCount === target.pageCount &&
        nextCoverPath === target.coverCachePath
      ) {
        return state;
      }

      const items = state.items.map(item =>
        item.id === itemId
          ? {
              ...item,
              pageCount: nextPageCount,
              coverCachePath: nextCoverPath,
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
      return { items };
    });
    return freed;
  },
}));
