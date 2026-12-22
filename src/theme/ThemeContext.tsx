import React, { createContext, useContext, useMemo } from 'react';
import { useColorScheme } from 'react-native';
import { useXpiderStore } from '../store/useXpiderStore';
import { EyeComfortPalette, THEMES } from './tokens';
import { ThemeId } from '../types/models';

interface ThemeContextValue {
  theme: EyeComfortPalette;
  effectiveThemeId: ThemeId;
  warmthLevel: number;
  dimnessLevel: number;
}

const ThemeContext = createContext<ThemeContextValue>({
  theme: THEMES.daylight,
  effectiveThemeId: 'daylight',
  warmthLevel: 0.06,
  dimnessLevel: 0,
});

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const systemScheme = useColorScheme();
  const themeId = useXpiderStore(state => state.preferences.themeId);
  const followSystemDark = useXpiderStore(
    state => state.preferences.followSystemDark,
  );
  const warmthLevel = useXpiderStore(state => state.preferences.warmthLevel);
  const dimnessLevel = useXpiderStore(state => state.preferences.dimnessLevel);

  const value = useMemo<ThemeContextValue>(() => {
    let effectiveThemeId: ThemeId = themeId;
    if (followSystemDark) {
      if (systemScheme === 'dark' && !THEMES[themeId].isDark) {
        effectiveThemeId = 'slate';
      } else if (systemScheme === 'light' && THEMES[themeId].isDark) {
        effectiveThemeId = 'daylight';
      }
    }
    return {
      theme: THEMES[effectiveThemeId],
      effectiveThemeId,
      warmthLevel,
      dimnessLevel,
    };
  }, [themeId, followSystemDark, systemScheme, warmthLevel, dimnessLevel]);

  return (
    <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
  );
}

export function useTheme(): ThemeContextValue {
  return useContext(ThemeContext);
}
