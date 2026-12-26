export {
  BRAND_NAME,
  colors,
  semantic,
  getThemeColors,
  isDarkMode,
  fontFamilies,
  typography,
  spacing,
  radii,
  motion,
  elevation,
  type ThemeMode,
  type ColorPalette,
} from '../../../wheelhouse-shared/theme/tokens';

/**
 * Loaded @expo-google-fonts/manrope font families (Captain app).
 * Android ignores fontWeight when a custom fontFamily is set, so pick the exact weight token.
 */
export const fonts = {
  regular: 'Manrope_400Regular',
  medium: 'Manrope_500Medium',
  semibold: 'Manrope_600SemiBold',
  bold: 'Manrope_700Bold',
  extrabold: 'Manrope_800ExtraBold',
  heading: 'Manrope_700Bold',
  body: 'Manrope_500Medium',
} as const;

/**
 * Unified Obsidian-Emerald cockpit palette for Captain screens.
 * Single source of truth so Home, Earnings, Profile, Radar, Heatmap, and Tab Dock never drift.
 */
export const captainTheme = {
  obsidian: '#071A14',
  obsidianSurface: '#0F2921',
  obsidianBorder: 'rgba(167, 243, 208, 0.22)',
  obsidianBorderSubtle: 'rgba(167, 243, 208, 0.14)',
  goldAccent: '#FCD34D',
  emeraldMist: '#A7F3D0',
  emeraldLive: '#34D399',
  emeraldGlow: '#10B981',
  borderHairline: '#DDE6DF',
  dividerLight: '#EEF2EF',
  surfaceMuted: '#F3F7F4',
  segmentTrack: '#E8EEEA',
} as const;
