export type ThemeId = 'daylight' | 'sepia' | 'slate' | 'oled';

export type SortOption =
  | 'NAME_ASC'
  | 'DATE_ADDED'
  | 'FILE_SIZE'
  | 'PROGRESS';

export type ViewMode = 'GRID' | 'LIST';

export type ReadingDirection = 'LTR' | 'RTL';

export type ZoomFitMode = 'FIT_PAGE' | 'FIT_WIDTH' | 'FIT_HEIGHT';

export type AppTab = 'LIBRARY' | 'SETTINGS';

export type StorageMode =
  | 'LEGACY_PERMISSION'
  | 'ALL_FILES_ACCESS'
  | 'SCOPED_PICKER';

export type ComicSourceType =
  | 'MANAGED_LOCAL'
  | 'SAF_PERSISTABLE'
  | 'LEGACY_FILE'
  | 'TEMP_SESSION';

export type ArchiveContainerType = 'RAR' | 'ZIP';

export type ArchiveErrorCode =
  | 'SOURCE_EXPIRED'
  | 'SOURCE_MISSING'
  | 'INSUFFICIENT_STORAGE'
  | 'UNSUPPORTED_FORMAT'
  | 'CORRUPT_ARCHIVE'
  | 'EMPTY_ARCHIVE'
  | 'PAGE_OUT_OF_RANGE'
  | 'OUT_OF_MEMORY'
  | 'UNAVAILABLE'
  | 'UNKNOWN';

export interface WatchedFolder {
  id: string;
  uri: string;
  displayName: string;
  lastScannedAt: number;
  fileCount: number;
}

export interface ComicItem {
  id: string;
  uri: string;
  folderId: string;
  folderName: string;
  title: string;
  fileName: string;
  fileSizeBytes: number;
  pageCount: number;
  dateAdded: number;
  lastModified: number;
  coverCachePath?: string;
  coverPalette: [string, string, string];
  isSingleFile?: boolean;
  sourceType?: ComicSourceType;
  contentHash?: string;
  containerType?: ArchiveContainerType;
}

export interface ReadingState {
  itemId: string;
  currentPage: number; // 1-indexed
  scrollProgress: number; // 0.0 - 1.0
  stopperPage: number | null;
  lastReadAt: number;
  isCompleted: boolean;
}

export interface ReaderPreferences {
  themeId: ThemeId;
  followSystemDark: boolean;
  warmthLevel: number; // 0.0 - 0.40 amber blue-light filter
  dimnessLevel: number; // 0.0 - 0.65 sub-minimum bedtime dimness
  readingDirection: ReadingDirection;
  viewMode: ViewMode;
  hasSeenStoragePrompt?: boolean;
  zoomFitMode?: ZoomFitMode;
  keepZoomLevel?: boolean;
  doubleTapZoomScale?: number;
}

export interface FileEntryDescriptor {
  uri: string;
  name: string;
  sizeBytes: number;
  lastModified: number;
  folderName: string;
  sourceType?: ComicSourceType;
  contentHash?: string;
}

export interface PersistedAppState {
  preferences: ReaderPreferences;
  watchedFolders: WatchedFolder[];
  items: ComicItem[];
  readingStates: Record<string, ReadingState>;
}
