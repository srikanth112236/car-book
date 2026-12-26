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
 * Loaded @expo-google-fonts/manrope font families (Rider app).
 * Android ignores fontWeight when a custom fontFamily is set, so pick the exact weight token.
 */
export const fonts = {
  regular: 'Manrope_400Regular',
  medium: 'Manrope_500Medium',
  semibold: 'Manrope_600SemiBold',
  bold: 'Manrope_700Bold',
  extrabold: 'Manrope_800ExtraBold',
  heading: 'Manrope_700Bold',
  body: 'Manrope_400Regular',
} as const;
