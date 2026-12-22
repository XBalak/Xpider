import { NativePrefs } from '../native';
import { PersistedAppState, ReaderPreferences } from '../types/models';

const STATE_KEY = 'xpider_cbr_state_v1';

export const DEFAULT_PREFERENCES: ReaderPreferences = {
  themeId: 'sepia',
  followSystemDark: false,
  warmthLevel: 0.04,
  dimnessLevel: 0,
  readingDirection: 'LTR',
  viewMode: 'GRID',
  hasSeenStoragePrompt: false,
  zoomFitMode: 'FIT_PAGE',
  keepZoomLevel: false,
  doubleTapZoomScale: 2.5,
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
    const savedPrefs =
      parsed.preferences && typeof parsed.preferences === 'object'
        ? { ...parsed.preferences }
        : {};
    // Strip legacy persisted sortOption so filters always stay session-only.
    delete (savedPrefs as { sortOption?: unknown }).sortOption;
    return {
      preferences: {
        ...DEFAULT_PREFERENCES,
        ...savedPrefs,
      },
      watchedFolders: Array.isArray(parsed.watchedFolders)
        ? parsed.watchedFolders
        : [],
      items: Array.isArray(parsed.items)
        ? parsed.items.filter(item =>
            typeof item?.fileName === 'string' &&
            item.sourceType !== 'TEMP_SESSION'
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
    // Never persist ephemeral third-party session URIs into the saved library.
    const tempIds = new Set<string>();
    const items = state.items.filter(item => {
      if (item.sourceType === 'TEMP_SESSION') {
        tempIds.add(item.id);
        return false;
      }
      return true;
    });
    let readingStates = state.readingStates;
    if (tempIds.size > 0) {
      readingStates = { ...state.readingStates };
      for (const id of tempIds) {
        delete readingStates[id];
      }
    }
    const payload: PersistedAppState = {
      ...state,
      items,
      readingStates,
    };
    NativePrefs.setString(STATE_KEY, JSON.stringify(payload)).catch(() => {});
  } catch {
    // Never crash UI on persistence errors
  }
}
