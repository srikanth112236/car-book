/**
 * Pure time-zone and climate atmosphere resolver for Kwiqdo Splash screens.
 * Zero network calls, zero native deps — runs synchronously on frame 0.
 */

export type TimePhase = 'dawn' | 'day' | 'dusk' | 'night';
export type ClimateMode = 'clear' | 'rain' | 'fog' | 'wind' | 'storm' | 'heat';

export type SplashAtmospherePalette = {
  phase: TimePhase;
  label: string;
  bg: string;
  accent: string;
  accentSoft: string;
  emblemBg: string;
  emblemBorder: string;
  routeStroke: string;
  routeSubStroke: string;
  waypointFill: string;
  greeting: string;
};

export type CachedWeather = {
  tempC: number;
  climate: ClimateMode;
  wmoCode?: number;
  updatedAt: number;
};

const PALETTES: Record<TimePhase, SplashAtmospherePalette> = {
  dawn: {
    phase: 'dawn',
    label: 'Dawn',
    bg: '#0C1A1D',
    accent: '#FDBA74',
    accentSoft: 'rgba(253, 186, 116, 0.2)',
    emblemBg: '#123836',
    emblemBorder: 'rgba(253, 186, 116, 0.42)',
    routeStroke: 'rgba(253, 186, 116, 0.28)',
    routeSubStroke: 'rgba(253, 186, 116, 0.1)',
    waypointFill: '#FDBA74',
    greeting: 'Good morning · Early roads are clear',
  },
  day: {
    phase: 'day',
    label: 'Day',
    bg: '#06291E',
    accent: '#9FFDD3',
    accentSoft: 'rgba(159, 253, 211, 0.18)',
    emblemBg: '#005D42',
    emblemBorder: 'rgba(159, 253, 211, 0.44)',
    routeStroke: 'rgba(159, 253, 211, 0.26)',
    routeSubStroke: 'rgba(159, 253, 211, 0.1)',
    waypointFill: '#FCD34D',
    greeting: 'Ready when you are',
  },
  dusk: {
    phase: 'dusk',
    label: 'Dusk',
    bg: '#18151C',
    accent: '#FCD34D',
    accentSoft: 'rgba(252, 211, 77, 0.18)',
    emblemBg: '#1F3B33',
    emblemBorder: 'rgba(252, 211, 77, 0.4)',
    routeStroke: 'rgba(252, 211, 77, 0.24)',
    routeSubStroke: 'rgba(252, 211, 77, 0.09)',
    waypointFill: '#FCD34D',
    greeting: 'Good evening · Heading home?',
  },
  night: {
    phase: 'night',
    label: 'Night',
    bg: '#05120E',
    accent: '#7BD8B1',
    accentSoft: 'rgba(123, 216, 177, 0.16)',
    emblemBg: '#004B35',
    emblemBorder: 'rgba(123, 216, 177, 0.36)',
    routeStroke: 'rgba(123, 216, 177, 0.22)',
    routeSubStroke: 'rgba(123, 216, 177, 0.08)',
    waypointFill: '#FCD34D',
    greeting: 'Safe night rides, live tracked',
  },
};

export function resolveTimePhase(hour: number): TimePhase {
  if (hour >= 5 && hour < 8) return 'dawn';
  if (hour >= 8 && hour < 17) return 'day';
  if (hour >= 17 && hour < 20) return 'dusk';
  return 'night';
}

export function getSplashPalette(phase: TimePhase): SplashAtmospherePalette {
  return PALETTES[phase];
}

export function mapWmoCodeToClimate(wmoCode: number, tempC?: number): ClimateMode {
  if (wmoCode >= 95) return 'storm';
  if ((wmoCode >= 51 && wmoCode <= 67) || (wmoCode >= 80 && wmoCode <= 82)) return 'rain';
  if (wmoCode === 45 || wmoCode === 48) return 'fog';
  if (typeof tempC === 'number' && tempC >= 34) return 'heat';
  return 'clear';
}

export function climateLabel(climate: ClimateMode): string {
  switch (climate) {
    case 'rain':
      return 'Rain';
    case 'fog':
      return 'Mist';
    case 'wind':
      return 'Breeze';
    case 'storm':
      return 'Storm';
    case 'heat':
      return 'Hot';
    default:
      return 'Clear';
  }
}

export function climateGreeting(climate: ClimateMode, fallback: string): string {
  switch (climate) {
    case 'rain':
      return 'Rain outside · Cabs & autos ready';
    case 'storm':
      return 'Storm alert · Safer rides indoors';
    case 'fog':
      return 'Low visibility · Live GPS tracking';
    case 'wind':
      return 'Breezy ride · Smooth city flow';
    case 'heat':
      return 'Beat the heat · AC cabs nearby';
    default:
      return fallback;
  }
}

export function phaseTimeWindow(phase: TimePhase): string {
  switch (phase) {
    case 'dawn':
      return '05:00 – 07:59';
    case 'day':
      return '08:00 – 16:59';
    case 'dusk':
      return '17:00 – 19:59';
    case 'night':
      return '20:00 – 04:59';
  }
}

export function getShortTimeZone(date: Date = new Date()): string {
  try {
    const parts = new Intl.DateTimeFormat(undefined, { timeZoneName: 'short' }).formatToParts(date);
    return parts.find((part) => part.type === 'timeZoneName')?.value ?? '';
  } catch {
    return '';
  }
}

export function resolveCurrentSplashAtmosphere(date: Date = new Date()): SplashAtmospherePalette {
  return getSplashPalette(resolveTimePhase(date.getHours()));
}
