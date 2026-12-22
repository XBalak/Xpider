const COVER_PALETTES: Array<[string, string, string]> = [
  ['#E8CFA8', '#C48A5A', '#5E3D2A'],
  ['#E3DDD3', '#8AB4A8', '#33484E'],
  ['#2C2420', '#C26D4A', '#E5A952'],
  ['#D7E1E6', '#6D8D9E', '#2A3A44'],
  ['#E5D8C0', '#968060', '#4A3C2C'],
  ['#C8D7CE', '#5E7C6D', '#26342D'],
  ['#E6D3CE', '#B4796B', '#4B322C'],
];

/**
 * Strictly matches `.cbr` comic archive filenames only (case-insensitive).
 */
export function isCbrFilename(filename?: string | null): boolean {
  if (!filename) {
    return false;
  }
  return filename.trim().toLowerCase().endsWith('.cbr');
}

export function cleanComicTitle(filename: string): string {
  const withoutExt = filename.replace(/\.cbr$/i, '');
  const cleaned = withoutExt
    .replace(/[_]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return cleaned || filename;
}

export function pickCoverPalette(seed: string): [string, string, string] {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  }
  return COVER_PALETTES[Math.abs(hash) % COVER_PALETTES.length];
}

/**
 * Deterministic ID derived from the comic URI (and safe for cache keys).
 */
export function buildComicId(uri: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < uri.length; i++) {
    const ch = uri.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  const part1 = (h1 >>> 0).toString(16).padStart(8, '0');
  const part2 = (h2 >>> 0).toString(16).padStart(8, '0');
  return `cbr-${part1}${part2}`;
}

function createNaturalCollator(): Intl.Collator | null {
  try {
    if (typeof Intl !== 'undefined' && typeof Intl.Collator === 'function') {
      return new Intl.Collator(undefined, {
        numeric: true,
        sensitivity: 'base',
      });
    }
  } catch {
    // Fallback below for stripped JS runtimes
  }
  return null;
}

const NATURAL_COLLATOR = createNaturalCollator();

/**
 * Natural numeric sort so "Issue 2" always precedes "Issue 10".
 */
export function compareNaturalTitles(a: string, b: string): number {
  if (NATURAL_COLLATOR) {
    return NATURAL_COLLATOR.compare(a, b);
  }
  return a.toLowerCase().localeCompare(b.toLowerCase());
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return '—';
  }
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  const kb = bytes / 1024;
  if (kb < 1024) {
    return `${kb.toFixed(0)} KB`;
  }
  const mb = kb / 1024;
  if (mb < 1024) {
    return `${mb.toFixed(mb >= 100 ? 0 : 1)} MB`;
  }
  return `${(mb / 1024).toFixed(2)} GB`;
}

export function formatRelativeTime(timestampMs: number): string {
  const diffMs = Math.max(0, Date.now() - timestampMs);
  const diffMin = Math.floor(diffMs / 60000);
  if (diffMin < 1) {
    return 'Just now';
  }
  if (diffMin < 60) {
    return `${diffMin}m ago`;
  }
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) {
    return `${diffHours}h ago`;
  }
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays === 1) {
    return 'Yesterday';
  }
  if (diffDays < 30) {
    return `${diffDays}d ago`;
  }
  return new Date(timestampMs).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
  });
}
