/**
 * Shared weighted candidate scoring math (Phase 2.1).
 * Extracted from delivery rider-matching-score so rides scoring uses identical
 * normalized 0..100 weighted-average + penalty math.
 */
export function roundFixed(value: number, digits = 2): number {
  if (!Number.isFinite(value)) return 0;
  const factor = 10 ** digits;
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

export function clampScore(value: number, min = 0, max = 100): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

export interface WeightedScoreResult {
  weightTotal: number;
  weightedContributions: Record<string, number>;
  weightedRaw: number;
  rawScore: number;
}

/**
 * Weighted average percentage:
 *   weightTotal = sum(weights) || 1
 *   contribution(key) = components[key] * weights[key] * 100 / weightTotal
 *   weightedRaw = sum(components[key] * weights[key]) / weightTotal * 100
 *   rawScore = round(clamp(weightedRaw, 0, 100), 2)
 */
export function computeWeightedScore(
  components: Record<string, number>,
  weights: Record<string, number>,
  options: { contributionDigits?: number; scoreDigits?: number } = {},
): WeightedScoreResult {
  const keys = Object.keys(weights);
  const weightTotal = keys.reduce((sum, key) => sum + Number(weights[key] || 0), 0) || 1;
  const contributionDigits = options.contributionDigits ?? 4;
  const weightedContributions: Record<string, number> = {};
  for (const key of keys) {
    weightedContributions[key] = roundFixed(
      (Number(components[key] || 0) * Number(weights[key] || 0) * 100) / weightTotal,
      contributionDigits,
    );
  }
  const weightedRaw =
    (keys.reduce((sum, key) => sum + Number(components[key] || 0) * Number(weights[key] || 0), 0) / weightTotal) * 100;
  return {
    weightTotal,
    weightedContributions,
    weightedRaw,
    rawScore: roundFixed(clampScore(weightedRaw, 0, 100), options.scoreDigits ?? 2),
  };
}

export function applyScorePenalty(rawScore: number, penaltyTotal: number, digits = 2): number {
  const penalty = Number.isFinite(penaltyTotal) && penaltyTotal > 0 ? penaltyTotal : 0;
  return roundFixed(clampScore(rawScore - penalty, 0, 100), digits);
}

/** Deterministic generic score comparator: score desc, then optional tie-break fields desc/asc. */
export function compareScoredCandidates<T extends { score: number }>(
  a: T,
  b: T,
  tieBreakers: Array<(a: T, b: T) => number> = [],
): number {
  if (b.score !== a.score) return b.score - a.score;
  for (const breaker of tieBreakers) {
    const diff = breaker(a, b);
    if (diff !== 0) return diff;
  }
  return 0;
}
