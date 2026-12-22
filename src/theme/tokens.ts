import { ThemeId } from '../types/models';

export interface EyeComfortPalette {
  id: ThemeId;
  name: string;
  description: string;
  isDark: boolean;
  background: string;
  surface: string;
  surfaceElevated: string;
  border: string;
  textPrimary: string;
  textSecondary: string;
  accent: string;
  accentSoft: string;
  stopper: string;
  overlayPill: string;
  overlayPillBorder: string;
  highlights: { AMBER: string };
  highlightsFill: { AMBER: string };
  scrim: string;
}

export const THEMES: Record<ThemeId, EyeComfortPalette> = {
  daylight: {
    id: 'daylight',
    name: 'Daylight Paper',
    description: 'Soft warm paper tint optimized for ambient daylight reading.',
    isDark: false,
    background: '#FBF8F1',
    surface: '#F4EFE4',
    surfaceElevated: '#EFE8D8',
    border: 'rgba(36, 33, 29, 0.10)',
    textPrimary: '#24211D',
    textSecondary: '#686458',
    accent: '#C26D4A',
    accentSoft: 'rgba(194, 109, 74, 0.14)',
    stopper: '#B8543C',
    overlayPill: 'rgba(251, 248, 241, 0.92)',
    overlayPillBorder: 'rgba(36, 33, 29, 0.12)',
    highlights: { AMBER: '#E5A952' },
    highlightsFill: { AMBER: 'rgba(229, 169, 82, 0.36)' },
    scrim: 'rgba(36, 33, 29, 0.32)',
  },
  sepia: {
    id: 'sepia',
    name: 'Warm Sepia',
    description: 'Low-contrast vintage tone for extended, low-strain sessions.',
    isDark: false,
    background: '#F3E9D2',
    surface: '#E8DEC1',
    surfaceElevated: '#E1D4B4',
    border: 'rgba(59, 49, 38, 0.13)',
    textPrimary: '#3B3126',
    textSecondary: '#6E5F4E',
    accent: '#A66E38',
    accentSoft: 'rgba(166, 110, 56, 0.16)',
    stopper: '#A84E36',
    overlayPill: 'rgba(243, 233, 210, 0.93)',
    overlayPillBorder: 'rgba(59, 49, 38, 0.14)',
    highlights: { AMBER: '#D9A44E' },
    highlightsFill: { AMBER: 'rgba(217, 164, 78, 0.38)' },
    scrim: 'rgba(42, 33, 24, 0.38)',
  },
  slate: {
    id: 'slate',
    name: 'Soft Slate Night',
    description: 'Muted charcoal slate engineered for calm low-light reading.',
    isDark: true,
    background: '#1A1E24',
    surface: '#222830',
    surfaceElevated: '#2A313C',
    border: 'rgba(214, 219, 227, 0.10)',
    textPrimary: '#D6DBE3',
    textSecondary: '#8E96A1',
    accent: '#E09F6B',
    accentSoft: 'rgba(224, 159, 107, 0.18)',
    stopper: '#CF7458',
    overlayPill: 'rgba(34, 40, 48, 0.92)',
    overlayPillBorder: 'rgba(214, 219, 227, 0.14)',
    highlights: { AMBER: '#B88B44' },
    highlightsFill: { AMBER: 'rgba(184, 139, 68, 0.32)' },
    scrim: 'rgba(10, 12, 16, 0.56)',
  },
  oled: {
    id: 'oled',
    name: 'OLED Midnight',
    description: 'Near-black energy-saving canvas with gentle eye-safe chalk ink.',
    isDark: true,
    background: '#0A0C10',
    surface: '#12161B',
    surfaceElevated: '#1A2027',
    border: 'rgba(194, 199, 207, 0.11)',
    textPrimary: '#C2C7CF',
    textSecondary: '#7A818B',
    accent: '#8AB4A8',
    accentSoft: 'rgba(138, 180, 168, 0.16)',
    stopper: '#C27462',
    overlayPill: 'rgba(18, 22, 27, 0.94)',
    overlayPillBorder: 'rgba(194, 199, 207, 0.14)',
    highlights: { AMBER: '#9E7A3E' },
    highlightsFill: { AMBER: 'rgba(158, 122, 62, 0.32)' },
    scrim: 'rgba(0, 0, 0, 0.68)',
  },
};

export const THEME_ORDER: ThemeId[] = ['daylight', 'sepia', 'slate', 'oled'];

export const SPACING = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 24,
  xxxl: 32,
} as const;

export const RADII = {
  sm: 8,
  md: 12,
  lg: 16,
  xl: 22,
  pill: 999,
} as const;

export const TYPOGRAPHY = {
  serifFamily: 'Georgia',
  uiWeightRegular: '400' as const,
  uiWeightMedium: '500' as const,
  uiWeightSemiBold: '600' as const,
  uiWeightBold: '700' as const,
};
