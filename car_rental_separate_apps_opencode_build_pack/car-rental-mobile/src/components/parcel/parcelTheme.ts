import type { ViewStyle } from 'react-native';

/**
 * Parcel visual design tokens matching the obsidian + warm white + vibrant orange
 * parcel UI system (Home, Send Parcel, Track Order, Live Map, QR Scan, Confirmed).
 */
export const PARCEL_COLORS = {
  // Core surfaces
  obsidian: '#0D0C0B',
  obsidianSoft: '#191715',
  obsidianElevated: '#23201D',
  white: '#FFFFFF',
  surface: '#F6F5F3',
  surfaceMuted: '#EFECE8',
  border: '#E7E3DD',
  borderDark: 'rgba(255,255,255,0.12)',

  // Text
  textPrimary: '#11100E',
  textSecondary: '#6A655E',
  textTertiary: '#9A948C',
  textOnDark: '#FFFFFF',
  textOnDarkMuted: 'rgba(255,255,255,0.68)',

  // Brand accent
  accent: '#FF5A1F',
  accentDark: '#E04812',
  accentSoft: '#FFF0EA',
  accentGlow: 'rgba(255,90,31,0.28)',

  // Status
  success: '#16A34A',
  successSoft: '#ECFDF3',
  warning: '#F59E0B',
  warningSoft: '#FFFBEB',
  danger: '#DC2626',
  dangerSoft: '#FEF2F2',

  // Map
  routeDash: '#FF5A1F',
  mapPinDark: '#11100E',
} as const;

export const PARCEL_RADIUS = {
  xs: 8,
  sm: 12,
  md: 16,
  lg: 20,
  xl: 28,
  heroBottom: 32,
  pill: 999,
} as const;

export const PARCEL_SPACING = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 28,
} as const;

export const PARCEL_SHADOWS: Record<'card' | 'floating' | 'accentFab', ViewStyle> = {
  card: {
    shadowColor: '#0D0C0B',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.06,
    shadowRadius: 16,
    elevation: 3,
  },
  floating: {
    shadowColor: '#0D0C0B',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.14,
    shadowRadius: 24,
    elevation: 8,
  },
  accentFab: {
    shadowColor: '#FF5A1F',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.36,
    shadowRadius: 18,
    elevation: 10,
  },
};

export const PARCEL_ASSETS = {
  boxStack: require('../../../assets/parcel/box-stack-3d.jpg'),
  boxPin: require('../../../assets/parcel/box-pin-3d.jpg'),
  confirmedMascot: require('../../../assets/parcel/confirmed-mascot-3d.jpg'),
  emptyParcel: require('../../../assets/parcel/empty-parcel-3d.jpg'),
} as const;
