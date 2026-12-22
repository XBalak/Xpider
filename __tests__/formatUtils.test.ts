import {
  buildComicId,
  cleanComicTitle,
  compareNaturalTitles,
  formatFileSize,
  isCbrFilename,
} from '../src/services/formatUtils';

describe('formatUtils (.cbr only)', () => {
  it('accepts strictly .cbr filenames (case-insensitive)', () => {
    expect(isCbrFilename('batman_01.cbr')).toBe(true);
    expect(isCbrFilename('MANGA.CBR')).toBe(true);
    expect(isCbrFilename('comic.vol.2.Cbr')).toBe(true);
    expect(isCbrFilename('book.pdf')).toBe(false);
    expect(isCbrFilename('comic.cbz')).toBe(false);
    expect(isCbrFilename('archive.rar')).toBe(false);
    expect(isCbrFilename('novel.epub')).toBe(false);
    expect(isCbrFilename('archive.cb7')).toBe(false);
    expect(isCbrFilename(null)).toBe(false);
  });

  it('cleans comic titles and generates deterministic IDs', () => {
    expect(cleanComicTitle('Paper_Dunes__01.cbr')).toBe('Paper Dunes 01');
    expect(cleanComicTitle('MANGA.CBR')).toBe('MANGA');
    expect(buildComicId('content://a/1.cbr')).toBe(
      buildComicId('content://a/1.cbr'),
    );
    expect(buildComicId('content://a/1.cbr')).not.toBe(
      buildComicId('content://a/2.cbr'),
    );
  });

  it('sorts issue numbers naturally', () => {
    const names = ['Issue 10', 'Issue 2', 'Issue 1'];
    names.sort(compareNaturalTitles);
    expect(names).toEqual(['Issue 1', 'Issue 2', 'Issue 10']);
  });

  it('formats file sizes cleanly', () => {
    expect(formatFileSize(0)).toBe('—');
    expect(formatFileSize(512)).toBe('512 B');
    expect(formatFileSize(1536)).toBe('2 KB');
    expect(formatFileSize(15 * 1024 * 1024)).toBe('15.0 MB');
  });
});
