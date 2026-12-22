import {
  ComicItem,
  FileEntryDescriptor,
  WatchedFolder,
} from '../types/models';
import {
  buildComicId,
  cleanComicTitle,
  isCbrFilename,
  pickCoverPalette,
} from './formatUtils';

export const DEVICE_STORAGE_FOLDER_ID = 'device-storage';
export const SINGLE_FILE_FOLDER_ID = 'single-opened';

export interface ScanSummary {
  scannedAt: number;
  totalFilesFound: number;
  errors: string[];
}

export interface ScanSourceIO {
  listEntries(
    treeUri: string,
    recursive: boolean,
  ): Promise<FileEntryDescriptor[]>;
}

/**
 * Converts a single `.cbr` file descriptor (from file picker or ACTION_VIEW)
 * into a ComicItem. Returns null if the file is not a `.cbr` comic.
 */
export function buildComicItem(
  entry: FileEntryDescriptor,
  folderId: string,
  existing?: ComicItem,
  isSingleFile = false,
): ComicItem | null {
  if (!isCbrFilename(entry.name)) {
    return null;
  }
  const id = existing?.id ?? buildComicId(entry.uri);
  const unchanged =
    existing &&
    existing.uri === entry.uri &&
    existing.fileSizeBytes === entry.sizeBytes &&
    existing.lastModified === entry.lastModified;

  return {
    id,
    uri: entry.uri,
    folderId,
    folderName: entry.folderName || 'Comics',
    title: cleanComicTitle(entry.name),
    fileName: entry.name,
    fileSizeBytes: entry.sizeBytes,
    pageCount: unchanged ? existing.pageCount : 0,
    dateAdded: existing?.dateAdded ?? Date.now(),
    lastModified: entry.lastModified || Date.now(),
    coverCachePath: unchanged ? existing.coverCachePath : undefined,
    coverPalette: existing?.coverPalette ?? pickCoverPalette(id),
    isSingleFile,
    sourceType: entry.sourceType ?? existing?.sourceType,
    contentHash: entry.contentHash ?? existing?.contentHash,
    containerType: unchanged ? existing.containerType : undefined,
  };
}

/**
 * Strictly indexes `.cbr` files from Android device storage (API <= 29) and/or
 * user-selected folders (API 30+), preserving progress for existing comics.
 */
export function mergeScannedEntries(
  entries: Array<{ entry: FileEntryDescriptor; folderId: string }>,
  existingItems: ComicItem[],
  preserveSingleFiles: boolean,
): { items: ComicItem[]; totalFound: number } {
  const existingById = new Map<string, ComicItem>();
  for (const item of existingItems) {
    existingById.set(item.id, item);
  }

  const nextById = new Map<string, ComicItem>();
  if (preserveSingleFiles) {
    for (const item of existingItems) {
      if (item.isSingleFile && isCbrFilename(item.fileName)) {
        nextById.set(item.id, item);
      }
    }
  }

  for (const { entry, folderId } of entries) {
    if (!isCbrFilename(entry.name)) {
      continue;
    }
    const id = buildComicId(entry.uri);
    const built = buildComicItem(entry, folderId, existingById.get(id), false);
    if (built) {
      nextById.set(built.id, built);
    }
  }

  const items = Array.from(nextById.values());
  return { items, totalFound: items.length };
}

export async function scanFoldersForCbr(
  folders: WatchedFolder[],
  io: ScanSourceIO,
): Promise<{
  entries: Array<{ entry: FileEntryDescriptor; folderId: string }>;
  updatedFolders: WatchedFolder[];
  errors: string[];
}> {
  const now = Date.now();
  const entries: Array<{ entry: FileEntryDescriptor; folderId: string }> = [];
  const updatedFolders: WatchedFolder[] = [];
  const errors: string[] = [];

  for (const folder of folders) {
    try {
      const raw = await io.listEntries(folder.uri, true);
      const cbrOnly = raw.filter(file => isCbrFilename(file.name));
      for (const entry of cbrOnly) {
        entries.push({ entry, folderId: folder.id });
      }
      updatedFolders.push({
        ...folder,
        lastScannedAt: now,
        fileCount: cbrOnly.length,
      });
    } catch (err) {
      errors.push(
        `Could not read "${folder.displayName}": ${err instanceof Error ? err.message : String(err)}`,
      );
      updatedFolders.push(folder);
    }
  }

  return { entries, updatedFolders, errors };
}
