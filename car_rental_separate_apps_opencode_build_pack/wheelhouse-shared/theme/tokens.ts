/**
 * Kwiqdo Design System Tokens
 * Source: Stitch project `14015550829426937317` (DESIGN.md), rebranded to Kwiqdo.
 * Aesthetic: Emerald Mobility — calm, high-contrast, multi-generational readability.
 */

export const BRAND_NAME = 'Kwiqdo' as const;

export const colors = {
  accent: '#F59E0B',
  success: '#047857',
  warning: '#D97706',
  light: {
    primary: '#005D42',
    onPrimary: '#FFFFFF',
    primaryContainer: '#047857',
    onPrimaryContainer: '#9FFDD3',
    secondary: '#446556',
    onSecondary: '#FFFFFF',
    secondaryContainer: '#C3E8D4',
    onSecondaryContainer: '#486A5A',
    tertiary: '#863933',
    onTertiary: '#FFFFFF',
    tertiaryContainer: '#A45049',
    onTertiaryContainer: '#FFE4E0',
    error: '#BA1A1A',
    onError: '#FFFFFF',
    errorContainer: '#FFDAD6',
    onErrorContainer: '#93000A',
    background: '#F6FBF5',
    onBackground: '#181D1A',
    surface: '#F6FBF5',
    surfaceDim: '#D7DBD6',
    surfaceBright: '#F6FBF5',
    surfaceContainerLowest: '#FFFFFF',
    surfaceContainerLow: '#F0F5F0',
    surfaceContainer: '#EBEFEA',
    surfaceContainerHigh: '#E5E9E4',
    surfaceContainerHighest: '#DFE4DF',
    onSurface: '#181D1A',
    surfaceVariant: '#D9E5DD',
    onSurfaceVariant: '#3E4943',
    outline: '#6E7A73',
    outlineVariant: '#BDC9C1',
    inverseSurface: '#2C322E',
    inverseOnSurface: '#EDF2ED',
    inversePrimary: '#7BD8B1',
    shadow: '#000000',
    scrim: '#000000',
  },
  dark: {
    primary: '#7BD8B1',
    onPrimary: '#003827',
    primaryContainer: '#047857',
    onPrimaryContainer: '#9FFDD3',
    secondary: '#AACFBC',
    onSecondary: '#153629',
    secondaryContainer: '#2F5041',
    onSecondaryContainer: '#9CC0AE',
    tertiary: '#FFB4AC',
    onTertiary: '#5B1916',
    tertiaryContainer: '#A45049',
    onTertiaryContainer: '#FFE4E0',
    error: '#FFB4AB',
    onError: '#690005',
    errorContainer: '#93000A',
    onErrorContainer: '#FFDAD6',
    background: '#101412',
    onBackground: '#DFE4DF',
    surface: '#101412',
    surfaceDim: '#101412',
    surfaceBright: '#353A37',
    surfaceContainerLowest: '#0A0F0D',
    surfaceContainerLow: '#181D1A',
    surfaceContainer: '#1C211E',
    surfaceContainerHigh: '#262B28',
    surfaceContainerHighest: '#313633',
    onSurface: '#DFE4DF',
    surfaceVariant: '#3E4943',
    onSurfaceVariant: '#BDC9C1',
    outline: '#88938C',
    outlineVariant: '#3E4943',
    inverseSurface: '#DFE4DF',
    inverseOnSurface: '#2C322E',
    inversePrimary: '#006C4E',
    shadow: '#000000',
    scrim: '#000000',
  },
} as const;

export const fontFamilies = {
  heading: 'PlusJakartaSans',
  body: 'InstrumentSans',
  mono: 'SplineSansMono',
} as const;

export const typography = {
  displayLg: { fontFamily: fontFamilies.heading, fontSize: 40, fontWeight: '700', lineHeight: 46, letterSpacing: -0.5 },
  displayLgMobile: { fontFamily: fontFamilies.heading, fontSize: 28, fontWeight: '700', lineHeight: 34, letterSpacing: -0.25 },
  headlineLg: { fontFamily: fontFamilies.heading, fontSize: 24, fontWeight: '700', lineHeight: 30, letterSpacing: -0.25 },
  headlineMd: { fontFamily: fontFamilies.heading, fontSize: 20, fontWeight: '600', lineHeight: 26, letterSpacing: -0.15 },
  titleLg: { fontFamily: fontFamilies.heading, fontSize: 18, fontWeight: '600', lineHeight: 24, letterSpacing: 0 },
  titleMd: { fontFamily: fontFamilies.body, fontSize: 16, fontWeight: '600', lineHeight: 22, letterSpacing: 0 },
  bodyLg: { fontFamily: fontFamilies.body, fontSize: 16, fontWeight: '400', lineHeight: 24, letterSpacing: 0 },
  bodyMd: { fontFamily: fontFamilies.body, fontSize: 14, fontWeight: '400', lineHeight: 20, letterSpacing: 0 },
  labelLg: { fontFamily: fontFamilies.body, fontSize: 15, fontWeight: '600', lineHeight: 20, letterSpacing: 0.1 },
  labelMd: { fontFamily: fontFamilies.body, fontSize: 13, fontWeight: '500', lineHeight: 18, letterSpacing: 0.1 },
  labelSm: { fontFamily: fontFamilies.body, fontSize: 12, fontWeight: '500', lineHeight: 16, letterSpacing: 0.2 },
  monoLg: { fontFamily: fontFamilies.mono, fontSize: 20, fontWeight: '600', lineHeight: 24, letterSpacing: 1.5 },
  monoSm: { fontFamily: fontFamilies.mono, fontSize: 13, fontWeight: '500', lineHeight: 18, letterSpacing: 0.5 },
} as const;

export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  section: 24,
  pageMargin: 16,
  minTouchTarget: 48,
} as const;

export const radii = {
  sm: 8,
  default: 12,
  md: 14,
  lg: 18,
  xl: 24,
  full: 9999,
} as const;

export const motion = {
  stateChangeMs: 100,
  surfaceEnterMs: 240,
  surfaceExitMs: 160,
} as const;

export const semantic = {
  success: { bg: '#ECFDF5', border: '#A7F3D0', fg: '#047857' },
  warning: { bg: '#FFFBEB', border: '#FDE68A', fg: '#92400E' },
  danger: { bg: '#FEF2F2', border: '#FECACA', fg: '#B91C1C' },
  info: { bg: '#F0F9FF', border: '#BAE6FD', fg: '#0369A1' },
  neutral: { bg: '#F0F5F0', border: '#DCE4DE', fg: '#3E4943' },
  brand: { bg: '#ECFDF5', border: '#A7F3D0', fg: '#005D42' },
  darkSurface: '#071A14',
  darkSurfaceAlt: '#0B2B22',
  gold: '#FCD34D',
} as const;

export const elevation = {
  floating: {
    shadowColor: '#181D1A',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.08,
    shadowRadius: 24,
    elevation: 4,
  },
} as const;

export type ThemeMode = 'light' | 'dark';
export type ColorPalette = typeof colors.light;

/** Theme-aware palette lookup for the shared dark-mode foundation. */
export function getThemeColors(mode: ThemeMode = 'light'): ColorPalette | typeof colors.dark {
  return mode === 'dark' ? colors.dark : colors.light;
}

export function isDarkMode(mode: ThemeMode = 'light'): boolean {
  return mode === 'dark';
}
