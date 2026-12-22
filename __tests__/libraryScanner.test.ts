import {
  buildComicItem,
  mergeScannedEntries,
  scanFoldersForCbr,
} from '../src/services/libraryScanner';
import { FileEntryDescriptor, WatchedFolder } from '../src/types/models';

const makeEntry = (
  name: string,
  uri = `content://comics/${name}`,
  sizeBytes = 1024,
  lastModified = 1000,
): FileEntryDescriptor => ({
  uri,
  name,
  sizeBytes,
  lastModified,
  folderName: 'Comics',
});

describe('libraryScanner (.cbr only)', () => {
  it('ignores non-.cbr files in buildComicItem', () => {
    expect(buildComicItem(makeEntry('notes.pdf'), 'f1')).toBeNull();
    expect(buildComicItem(makeEntry('issue.cbz'), 'f1')).toBeNull();
    expect(buildComicItem(makeEntry('archive.rar'), 'f1')).toBeNull();
    expect(buildComicItem(makeEntry('book.epub'), 'f1')).toBeNull();

    const comic = buildComicItem(makeEntry('Hero_01.CBR'), 'f1');
    expect(comic).not.toBeNull();
    expect(comic?.title).toBe('Hero 01');
  });

  it('filters folder scans strictly to .cbr files', async () => {
    const folder: WatchedFolder = {
      id: 'folder-1',
      uri: 'content://tree/comics',
      displayName: 'Comics',
      lastScannedAt: 0,
      fileCount: 0,
    };
    const result = await scanFoldersForCbr([folder], {
      listEntries: async () => [
        makeEntry('One.cbr'),
        makeEntry('Skip.pdf'),
        makeEntry('Skip.cbz'),
        makeEntry('Two.CBR'),
      ],
    });

    expect(result.entries.map(e => e.entry.name)).toEqual([
      'One.cbr',
      'Two.CBR',
    ]);
    expect(result.updatedFolders[0].fileCount).toBe(2);
    expect(result.errors).toEqual([]);
  });

  it('preserves cover and page count for unchanged comics on rescan', () => {
    const first = buildComicItem(makeEntry('One.cbr', 'file:///One.cbr', 5000, 99), 'f1')!;
    const hydrated = {
      ...first,
      pageCount: 28,
      coverCachePath: 'file:///cache/cover.jpg',
    };
    const merged = mergeScannedEntries(
      [{ entry: makeEntry('One.cbr', 'file:///One.cbr', 5000, 99), folderId: 'f1' }],
      [hydrated],
      true,
    );
    expect(merged.items).toHaveLength(1);
    expect(merged.items[0].pageCount).toBe(28);
    expect(merged.items[0].coverCachePath).toBe('file:///cache/cover.jpg');
  });

  it('preserves single opened .cbr files during folder rescans', () => {
    const single = buildComicItem(
      makeEntry('Opened.cbr', 'content://single/Opened.cbr'),
      'single-opened',
      undefined,
      true,
    )!;
    const merged = mergeScannedEntries(
      [{ entry: makeEntry('Folder.cbr'), folderId: 'f1' }],
      [single],
      true,
    );
    expect(merged.items.map(i => i.fileName).sort()).toEqual([
      'Folder.cbr',
      'Opened.cbr',
    ]);
  });
});
