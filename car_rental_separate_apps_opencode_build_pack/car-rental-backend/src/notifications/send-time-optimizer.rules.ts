import { isInsideQuietHours, SMART_DEFAULTS } from './smart-engagement.rules';

export interface SendTimeHistogram {
  openCounts: number[];
  bookCounts: number[];
}

export interface StoOptions {
  minSamples?: number;
  defaultPeakHour?: number;
  quietStart?: string;
  quietEnd?: string;
  openWeight?: number;
  bookWeight?: number;
}

export interface StoResult {
  bestHour: number;
  confidence: 'learned' | 'fallback';
  totalSamples: number;
  score: number;
}

export function createEmptyHistogram(): SendTimeHistogram {
  return {
    openCounts: new Array(24).fill(0),
    bookCounts: new Array(24).fill(0),
  };
}

export function recordStoEvent(
  histogram: SendTimeHistogram,
  localHour: number,
  kind: 'open' | 'book',
): SendTimeHistogram {
  const h = ((Math.floor(localHour) % 24) + 24) % 24;
  const openCounts = histogram.openCounts.length === 24 ? [...histogram.openCounts] : new Array(24).fill(0);
  const bookCounts = histogram.bookCounts.length === 24 ? [...histogram.bookCounts] : new Array(24).fill(0);
  if (kind === 'open') openCounts[h] += 1;
  else bookCounts[h] += 1;
  return { openCounts, bookCounts };
}

export function computeBestSendHour(
  histogram: SendTimeHistogram,
  options: StoOptions = {},
): StoResult {
  const minSamples = options.minSamples ?? 5;
  const defaultPeakHour = ((options.defaultPeakHour ?? 18) % 24 + 24) % 24;
  const quietStart = options.quietStart ?? SMART_DEFAULTS.quietStart;
  const quietEnd = options.quietEnd ?? SMART_DEFAULTS.quietEnd;
  const openWeight = options.openWeight ?? 1;
  const bookWeight = options.bookWeight ?? 3;

  const openCounts = histogram.openCounts.length === 24 ? histogram.openCounts : new Array(24).fill(0);
  const bookCounts = histogram.bookCounts.length === 24 ? histogram.bookCounts : new Array(24).fill(0);

  let totalSamples = 0;
  for (let h = 0; h < 24; h++) {
    totalSamples += Math.max(0, openCounts[h] || 0) + Math.max(0, bookCounts[h] || 0);
  }

  if (totalSamples < minSamples) {
    return {
      bestHour: defaultPeakHour,
      confidence: 'fallback',
      totalSamples,
      score: 0,
    };
  }

  let bestHour = defaultPeakHour;
  let bestScore = -1;

  for (let h = 0; h < 24; h++) {
    // Skip hours inside user quiet hours
    if (isInsideQuietHours(h * 60 + 30, quietStart, quietEnd)) continue;
    const score =
      Math.max(0, openCounts[h] || 0) * openWeight +
      Math.max(0, bookCounts[h] || 0) * bookWeight;
    if (score > bestScore) {
      bestScore = score;
      bestHour = h;
    }
  }

  if (bestScore <= 0) {
    return {
      bestHour: defaultPeakHour,
      confidence: 'fallback',
      totalSamples,
      score: 0,
    };
  }

  return {
    bestHour,
    confidence: 'learned',
    totalSamples,
    score: bestScore,
  };
}

export function isWithinStoWindow(
  localMinutesOfDay: number,
  bestHour: number,
  windowMinutes = 20,
): boolean {
  const target = ((Math.floor(bestHour) % 24) + 24) % 24 * 60;
  const diff = Math.abs(localMinutesOfDay - target);
  const circular = Math.min(diff, 1440 - diff);
  return circular <= windowMinutes;
}
