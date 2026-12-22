import {
  buildCoverCacheKey,
  buildPageCacheKey,
  fetchComicMetadata,
  prefetchAdjacentPages,
  resetMediaCacheInFlight,
  resolveComicPage,
} from '../src/services/mediaCache';
import { ArchiveEngineModule } from '../src/native/types';
import { ComicItem } from '../src/types/models';

const sampleComic: ComicItem = {
  id: 'cbr-1234',
  uri: 'content://comics/sample.cbr',
  folderId: 'f1',
  folderName: 'Comics',
  title: 'Sample',
  fileName: 'Sample.cbr',
  fileSizeBytes: 2048,
  pageCount: 10,
  dateAdded: 100,
  lastModified: 200,
  coverPalette: ['#E8CFA8', '#C48A5A', '#5E3D2A'],
};

function makeEngine(
  overrides: Partial<ArchiveEngineModule> = {},
): ArchiveEngineModule {
  return {
    isNativeAvailable: true,
    getArchiveInfo: jest.fn(async () => ({
      pageCount: 12,
      containerType: 'RAR' as const,
    })),
    extractCoverToCache: jest.fn(async () => '/cache/cover.jpg'),
    extractPageToCache: jest.fn(
      async (_uri, pageIdx) => `/cache/page_${pageIdx}.jpg`,
    ),
    clearCache: jest.fn(async () => 1024),
    ...overrides,
  };
}

describe('mediaCache (.cbr)', () => {
  beforeEach(() => {
    resetMediaCacheInFlight();
  });

  it('builds cache keys scoped by id, size, and modified time', () => {
    expect(buildCoverCacheKey(sampleComic)).toBe('cover_cbr-1234_2048_200');
    expect(buildPageCacheKey(sampleComic, 3)).toBe('page_cbr-1234_2048_200_2');
  });

  it('fetches page count and cover thumbnail path', async () => {
    const engine = makeEngine();
    const meta = await fetchComicMetadata(sampleComic, engine);
    expect(meta).toEqual({
      pageCount: 12,
      coverCachePath: 'file:///cache/cover.jpg',
    });
  });

  it('deduplicates concurrent requests for the same page', async () => {
    const engine = makeEngine();
    const [a, b] = await Promise.all([
      resolveComicPage(sampleComic, 2, engine),
      resolveComicPage(sampleComic, 2, engine),
    ]);
    expect(a.status).toBe('READY');
    expect(a.uri).toBe('file:///cache/page_1.jpg');
    expect(b).toEqual(a);
    expect(engine.extractPageToCache).toHaveBeenCalledTimes(1);
  });

  it('prefetches adjacent pages respecting reading direction', async () => {
    const engine = makeEngine();
    prefetchAdjacentPages(sampleComic, 5, 10, 'LTR', engine);
    await Promise.resolve();
    expect(engine.extractPageToCache).toHaveBeenCalledWith(
      sampleComic.uri,
      5,
      expect.any(String),
    );
    expect(engine.extractPageToCache).toHaveBeenCalledWith(
      sampleComic.uri,
      6,
      expect.any(String),
    );
    expect(engine.extractPageToCache).toHaveBeenCalledWith(
      sampleComic.uri,
      3,
      expect.any(String),
    );
  });

  it('returns error state gracefully when extraction throws', async () => {
    const engine = makeEngine({
      extractPageToCache: jest.fn(async () => {
        throw new Error('This RAR archive is password-protected.');
      }),
    });
    const res = await resolveComicPage(sampleComic, 1, engine);
    expect(res.status).toBe('ERROR');
    expect(res.errorMessage).toContain('password-protected');
  });
});
