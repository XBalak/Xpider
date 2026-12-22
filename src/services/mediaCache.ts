import { ArchiveEngine } from '../native';
import { ArchiveEngineModule } from '../native/types';
import {
  ArchiveContainerType,
  ArchiveErrorCode,
  ComicItem,
  ReadingDirection,
} from '../types/models';

const inFlightPages = new Map<string, Promise<RenderedPageResult>>();
const inFlightMetadata = new Map<string, Promise<ComicMetadataResult | null>>();

export interface ComicMetadataResult {
  pageCount: number;
  coverCachePath?: string;
  containerType?: ArchiveContainerType;
}

export type PageRenderStatus = 'READY' | 'UNAVAILABLE' | 'ERROR';

export interface RenderedPageResult {
  status: PageRenderStatus;
  uri?: string;
  errorCode?: ArchiveErrorCode;
  errorMessage?: string;
}

const KNOWN_ERROR_CODES = new Set<ArchiveErrorCode>([
  'SOURCE_EXPIRED',
  'SOURCE_MISSING',
  'INSUFFICIENT_STORAGE',
  'UNSUPPORTED_FORMAT',
  'CORRUPT_ARCHIVE',
  'EMPTY_ARCHIVE',
  'PAGE_OUT_OF_RANGE',
  'OUT_OF_MEMORY',
  'UNAVAILABLE',
  'UNKNOWN',
]);

function mapNativeError(err: unknown): {
  errorCode: ArchiveErrorCode;
  errorMessage: string;
} {
  const rawCode =
    err && typeof err === 'object' && 'code' in err
      ? String((err as { code?: unknown }).code ?? '')
      : '';
  const rawMessage = err instanceof Error ? err.message : '';
  const lowerMsg = rawMessage.toLowerCase();

  let errorCode: ArchiveErrorCode = 'UNKNOWN';
  if (KNOWN_ERROR_CODES.has(rawCode as ArchiveErrorCode)) {
    errorCode = rawCode as ArchiveErrorCode;
  } else if (
    lowerMsg.includes('no content provider') ||
    lowerMsg.includes('permission') ||
    lowerMsg.includes('expired')
  ) {
    errorCode = 'SOURCE_EXPIRED';
  } else if (
    lowerMsg.includes('not found') ||
    lowerMsg.includes('enoent') ||
    lowerMsg.includes('moved or deleted')
  ) {
    errorCode = 'SOURCE_MISSING';
  } else if (
    lowerMsg.includes('enospc') ||
    lowerMsg.includes('no space') ||
    lowerMsg.includes('storage space')
  ) {
    errorCode = 'INSUFFICIENT_STORAGE';
  }

  switch (errorCode) {
    case 'SOURCE_EXPIRED':
      return {
        errorCode,
        errorMessage:
          'Access to this comic file has expired. Re-locate the file on your device to keep reading from this page.',
      };
    case 'SOURCE_MISSING':
      return {
        errorCode,
        errorMessage:
          'This comic file was moved or deleted. Re-locate it to continue reading from this page.',
      };
    case 'INSUFFICIENT_STORAGE':
      return {
        errorCode,
        errorMessage:
          'Not enough storage space to open this comic page. Free up some space and try again.',
      };
    case 'UNSUPPORTED_FORMAT':
      return {
        errorCode,
        errorMessage:
          rawMessage ||
          'This .cbr file uses an unsupported compression format inside.',
      };
    case 'CORRUPT_ARCHIVE':
      return {
        errorCode,
        errorMessage:
          rawMessage || 'This comic archive appears damaged or unreadable.',
      };
    case 'EMPTY_ARCHIVE':
      return {
        errorCode,
        errorMessage: 'No comic page images were found in this .cbr file.',
      };
    case 'PAGE_OUT_OF_RANGE':
      return {
        errorCode,
        errorMessage: rawMessage || 'This page number is outside the comic.',
      };
    case 'OUT_OF_MEMORY':
      return {
        errorCode,
        errorMessage:
          rawMessage || 'Not enough memory to render this comic page.',
      };
    case 'UNAVAILABLE':
      return {
        errorCode,
        errorMessage:
          rawMessage || 'Native CBR decoder is not available in this build.',
      };
    case 'UNKNOWN':
    default:
      return {
        errorCode: 'UNKNOWN',
        errorMessage: rawMessage || 'Unable to open this .cbr comic page.',
      };
  }
}

export function normalizeFileUri(pathOrUri: string): string {
  if (!pathOrUri) {
    return pathOrUri;
  }
  if (
    pathOrUri.startsWith('file://') ||
    pathOrUri.startsWith('content://') ||
    pathOrUri.startsWith('data:')
  ) {
    return pathOrUri;
  }
  return `file://${pathOrUri}`;
}

export function buildCoverCacheKey(item: Pick<ComicItem, 'id' | 'fileSizeBytes' | 'lastModified'>): string {
  return `cover_${item.id}_${item.fileSizeBytes}_${item.lastModified}`;
}

export function buildPageCacheKey(
  item: Pick<ComicItem, 'id' | 'fileSizeBytes' | 'lastModified'>,
  pageNumber1Indexed: number,
): string {
  const pageIdx = Math.max(0, Math.round(pageNumber1Indexed) - 1);
  return `page_${item.id}_${item.fileSizeBytes}_${item.lastModified}_${pageIdx}`;
}

/**
 * Fetches total page count and extracts a downscaled cover thumbnail for a `.cbr` comic.
 */
export async function fetchComicMetadata(
  item: ComicItem,
  engine: ArchiveEngineModule = ArchiveEngine,
): Promise<ComicMetadataResult | null> {
  if (!engine.isNativeAvailable) {
    return null;
  }
  const dedupeKey = `${item.id}:${item.fileSizeBytes}:${item.lastModified}`;
  const existing = inFlightMetadata.get(dedupeKey);
  if (existing) {
    return existing;
  }

  const task = (async (): Promise<ComicMetadataResult | null> => {
    try {
      const info = await engine.getArchiveInfo(item.uri);
      let coverCachePath: string | undefined;
      if (info.pageCount > 0) {
        try {
          const coverKey = buildCoverCacheKey(item);
          const rawCover = await engine.extractCoverToCache(item.uri, coverKey);
          coverCachePath = normalizeFileUri(rawCover);
        } catch {
          // Keep geometric fallback cover if thumbnail decode fails
        }
      }
      return {
        pageCount: Math.max(0, info.pageCount),
        coverCachePath,
        containerType: info.containerType,
      };
    } catch {
      return null;
    } finally {
      inFlightMetadata.delete(dedupeKey);
    }
  })();

  inFlightMetadata.set(dedupeKey, task);
  return task;
}

/**
 * Extracts and caches a single 1-indexed comic page from a `.cbr` archive.
 * Concurrent calls for the same page share one native request.
 */
export async function resolveComicPage(
  item: ComicItem,
  pageNumber1Indexed: number,
  engine: ArchiveEngineModule = ArchiveEngine,
): Promise<RenderedPageResult> {
  if (!engine.isNativeAvailable) {
    return {
      status: 'UNAVAILABLE',
      errorCode: 'UNAVAILABLE',
      errorMessage: 'Native CBR decoder is not available in this build.',
    };
  }

  const pageIndex0 = Math.max(0, Math.round(pageNumber1Indexed) - 1);
  const cacheKey = buildPageCacheKey(item, pageNumber1Indexed);
  const existing = inFlightPages.get(cacheKey);
  if (existing) {
    return existing;
  }

  const task = (async (): Promise<RenderedPageResult> => {
    try {
      const uri = await engine.extractPageToCache(
        item.uri,
        pageIndex0,
        cacheKey,
      );
      return {
        status: 'READY',
        uri: normalizeFileUri(uri),
      };
    } catch (err) {
      const mapped = mapNativeError(err);
      return {
        status: 'ERROR',
        errorCode: mapped.errorCode,
        errorMessage: mapped.errorMessage,
      };
    } finally {
      inFlightPages.delete(cacheKey);
    }
  })();

  inFlightPages.set(cacheKey, task);
  return task;
}

/**
 * Quietly extracts adjacent pages in the background for smooth page turning.
 */
export function prefetchAdjacentPages(
  item: ComicItem,
  currentPage1Indexed: number,
  totalPages: number,
  readingDirection: ReadingDirection,
  engine: ArchiveEngineModule = ArchiveEngine,
): void {
  if (totalPages <= 1 || !engine.isNativeAvailable) {
    return;
  }
  const forward = readingDirection === 'RTL' ? -1 : 1;
  const targets = [
    currentPage1Indexed + forward,
    currentPage1Indexed + forward * 2,
    currentPage1Indexed - forward,
  ].filter(p => p >= 1 && p <= totalPages && p !== currentPage1Indexed);

  for (const page of targets) {
    resolveComicPage(item, page, engine).catch(() => {});
  }
}

/**
 * Hydrates page counts and cover thumbnails one comic at a time so the
 * single-threaded UnRAR engine stays smooth and responsive.
 */
export async function hydrateComicsMetadata(
  items: ComicItem[],
  onItemUpdated: (itemId: string, metadata: ComicMetadataResult) => void,
  engine: ArchiveEngineModule = ArchiveEngine,
): Promise<void> {
  if (!engine.isNativeAvailable) {
    return;
  }
  const queue = items.filter(item => item.pageCount <= 0 || !item.coverCachePath);
  for (const item of queue) {
    const metadata = await fetchComicMetadata(item, engine);
    if (metadata) {
      onItemUpdated(item.id, metadata);
    }
  }
}

export function resetMediaCacheInFlight(): void {
  inFlightPages.clear();
  inFlightMetadata.clear();
}
