export type ThemeId = 'daylight' | 'sepia' | 'slate' | 'oled';

export type SortOption =
  | 'LAST_READ'
  | 'NAME_ASC'
  | 'DATE_ADDED'
  | 'FILE_SIZE'
  | 'PROGRESS';

export type ViewMode = 'GRID' | 'LIST';

export type ReadingDirection = 'LTR' | 'RTL';

export type AppTab = 'LIBRARY' | 'SETTINGS';

export type StorageMode = 'LEGACY_PERMISSION' | 'SCOPED_PICKER';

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
  sortOption: SortOption;
}

export interface FileEntryDescriptor {
  uri: string;
  name: string;
  sizeBytes: number;
  lastModified: number;
  folderName: string;
}

export interface PersistedAppState {
  preferences: ReaderPreferences;
  watchedFolders: WatchedFolder[];
  items: ComicItem[];
  readingStates: Record<string, ReadingState>;
}
