import { NativePrefs } from '../native';
import { PersistedAppState, ReaderPreferences } from '../types/models';

const STATE_KEY = 'xpider_cbr_state_v1';

export const DEFAULT_PREFERENCES: ReaderPreferences = {
  themeId: 'daylight',
  followSystemDark: true,
  warmthLevel: 0.04,
  dimnessLevel: 0,
  readingDirection: 'LTR',
  viewMode: 'GRID',
  sortOption: 'LAST_READ',
};

export const DEFAULT_PERSISTED_STATE: PersistedAppState = {
  preferences: { ...DEFAULT_PREFERENCES },
  watchedFolders: [],
  items: [],
  readingStates: {},
};

export async function loadPersistedState(): Promise<PersistedAppState> {
  if (!NativePrefs.isNativeAvailable) {
    return {
      preferences: { ...DEFAULT_PREFERENCES },
      watchedFolders: [],
      items: [],
      readingStates: {},
    };
  }
  try {
    const raw = await NativePrefs.getString(STATE_KEY);
    if (!raw) {
      return {
        preferences: { ...DEFAULT_PREFERENCES },
        watchedFolders: [],
        items: [],
        readingStates: {},
      };
    }
    const parsed = JSON.parse(raw) as Partial<PersistedAppState>;
    return {
      preferences: {
        ...DEFAULT_PREFERENCES,
        ...(parsed.preferences ?? {}),
      },
      watchedFolders: Array.isArray(parsed.watchedFolders)
        ? parsed.watchedFolders
        : [],
      items: Array.isArray(parsed.items)
        ? parsed.items.filter(item =>
            typeof item?.fileName === 'string'
              ? item.fileName.toLowerCase().endsWith('.cbr')
              : false,
          )
        : [],
      readingStates:
        parsed.readingStates && typeof parsed.readingStates === 'object'
          ? parsed.readingStates
          : {},
    };
  } catch {
    return {
      preferences: { ...DEFAULT_PREFERENCES },
      watchedFolders: [],
      items: [],
      readingStates: {},
    };
  }
}

export function savePersistedState(state: PersistedAppState): void {
  if (!NativePrefs.isNativeAvailable) {
    return;
  }
  try {
    NativePrefs.setString(STATE_KEY, JSON.stringify(state)).catch(() => {});
  } catch {
    // Never crash UI on persistence errors
  }
}
