/**
 * Shared text matching primitives for suggestions intelligence (Chunk 1.8).
 *
 * Normalisation is deterministic and Unicode-safe for Latin transliterations;
 * regional-script aliases are compared with `normalizeRawQuery` separately.
 * Typo tolerance uses optimal-string-alignment (Damerau-Levenshtein) distance
 * with a single-edit budget, so transpositions like `mubmai` / `bengalru`
 * count as one typo. A single-edit budget keeps the FAQ/autocomplete path well
 * inside the p95 < 200 ms target even on the 19,586-PIN directory.
 */
export function normalizeLocationText(value: unknown): string {
  return String(value ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Unicode-preserving key used only for regional-script alias matching. */
export function normalizeRawQuery(value: unknown): string {
  return String(value ?? '')
    .normalize('NFC')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

export type SuggestionMatchType = 'exact' | 'alias' | 'prefix' | 'includes' | 'fuzzy';

export interface SuggestionMatch {
  /** Lower is better. 0/0.2 exact name/alias, 1/1.2 prefix, 2/2.2 includes, 3.x fuzzy. */
  score: number;
  matchType: SuggestionMatchType;
  matchedAlias?: string;
  /** Raw source text that matched (for display hints). */
  matchedText: string;
}

/** Single-edit typo budget; short tokens (<3 chars) require exact/prefix matches. */
export function maxTypoDistance(normalizedNeedleLength: number): number {
  return normalizedNeedleLength >= 3 ? 1 : 0;
}

/** Optimal string alignment distance with an early-exit bound. */
export function damerauLevenshtein(a: string, b: string, max = 1): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  if (Math.abs(m - n) > max) return max + 1;
  let prev2: number[] | null = null;
  let prev = Array.from({ length: n + 1 }, (_, i) => i);
  for (let i = 1; i <= m; i += 1) {
    const cur: number[] = new Array(n + 1);
    cur[0] = i;
    let rowMin = i;
    const ai = a.charCodeAt(i - 1);
    for (let j = 1; j <= n; j += 1) {
      const cost = ai === b.charCodeAt(j - 1) ? 0 : 1;
      let value = Math.min(cur[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost);
      if (prev2 && i > 1 && j > 1 && ai === b.charCodeAt(j - 2) && a.charCodeAt(i - 2) === b.charCodeAt(j - 1)) {
        value = Math.min(value, prev2[j - 2] + 1);
      }
      cur[j] = value;
      if (value < rowMin) rowMin = value;
    }
    if (rowMin > max) return max + 1;
    prev2 = prev;
    prev = cur;
  }
  return prev[n];
}

/** Match one primary label plus aliases against a normalised query. */
export function matchTextScore(
  primary: string | undefined,
  aliases: string[] | undefined,
  normalizedNeedle: string,
): SuggestionMatch | null {
  if (!normalizedNeedle) return null;
  const candidates: Array<{ value: string; isAlias: boolean }> = [];
  if (primary) candidates.push({ value: primary, isAlias: false });
  for (const alias of aliases ?? []) {
    if (alias && normalizeLocationText(alias)) candidates.push({ value: alias, isAlias: true });
  }
  let best: SuggestionMatch | null = null;
  const consider = (next: SuggestionMatch) => {
    if (!best || next.score < best.score) best = next;
  };
  const typoBudget = maxTypoDistance(normalizedNeedle.length);
  const fuzzyCandidates: Array<{ value: string; isAlias: boolean; normalized: string }> = [];
  for (const candidate of candidates) {
    const normalized = normalizeLocationText(candidate.value);
    if (!normalized) continue;
    const alias = candidate.isAlias ? candidate.value : undefined;
    if (normalized === normalizedNeedle) {
      consider({
        score: candidate.isAlias ? 0.2 : 0,
        matchType: candidate.isAlias ? 'alias' : 'exact',
        matchedAlias: alias,
        matchedText: candidate.value,
      });
    } else if (normalized.startsWith(normalizedNeedle)) {
      consider({
        score: candidate.isAlias ? 1.2 : 1,
        matchType: 'prefix',
        matchedAlias: alias,
        matchedText: candidate.value,
      });
    } else if (normalized.includes(normalizedNeedle)) {
      consider({
        score: candidate.isAlias ? 2.2 : 2,
        matchType: 'includes',
        matchedAlias: alias,
        matchedText: candidate.value,
      });
    } else if (typoBudget > 0) {
      // Single-token candidates must be within one edit length; multi-word
      // candidates also qualify for token-level fuzzy matching below.
      if (Math.abs(normalized.length - normalizedNeedle.length) <= typoBudget || normalized.includes(' ')) {
        fuzzyCandidates.push({ value: candidate.value, isAlias: candidate.isAlias, normalized });
      }
    }
  }
  if (best) return best;
  for (const candidate of fuzzyCandidates) {
    if (Math.abs(candidate.normalized.length - normalizedNeedle.length) <= typoBudget) {
      const distance = damerauLevenshtein(normalizedNeedle, candidate.normalized, typoBudget);
      if (distance <= typoBudget) {
        consider({
          score: (candidate.isAlias ? 3.2 : 3.1) + distance * 0.1,
          matchType: 'fuzzy',
          matchedAlias: candidate.isAlias ? candidate.value : undefined,
          matchedText: candidate.value,
        });
        continue;
      }
    }
    // Token-level fuzzy fallback for multi-word names: `truk` -> `Truck / lorry`,
    // `inova` -> `Innova Crysta`. Only fuzzy tokens of length >=3 participate.
    if (candidate.normalized.includes(' ')) {
      for (const token of candidate.normalized.split(' ')) {
        if (token.length < 3 || Math.abs(token.length - normalizedNeedle.length) > typoBudget) continue;
        const tokenDistance = damerauLevenshtein(normalizedNeedle, token, typoBudget);
        if (tokenDistance <= typoBudget) {
          consider({
            score: (candidate.isAlias ? 3.2 : 3.1) + tokenDistance * 0.1,
            matchType: 'fuzzy',
            matchedAlias: candidate.isAlias ? candidate.value : undefined,
            matchedText: candidate.value,
          });
          break;
        }
      }
    }
  }
  return best;
}

export interface CandidateFieldMatch extends SuggestionMatch {
  matchedField?: string;
}

/**
 * Fuzzy match a query against a multi-field candidate (vehicle title, make,
 * model, registration) including token-level matching for single-word typos
 * inside multi-word names (e.g. `inova` -> `Innova Crysta`).
 */
export function matchCandidateFields(
  fields: Array<string | undefined>,
  normalizedNeedle: string,
): CandidateFieldMatch | null {
  if (!normalizedNeedle) return null;
  let best: CandidateFieldMatch | null = null;
  const consider = (next: CandidateFieldMatch) => {
    if (!best || next.score < best.score) best = next;
  };
  const queryTokens = normalizedNeedle.split(' ').filter(Boolean);
  for (const field of fields) {
    if (!field) continue;
    const direct = matchTextScore(field, undefined, normalizedNeedle);
    if (direct) consider({ ...direct, matchedField: field });
    if (queryTokens.length > 0) {
      const fieldTokens = normalizeLocationText(field).split(' ').filter(Boolean);
      if (fieldTokens.length > 1 || queryTokens.length > 1) {
        let total = 0;
        let allMatched = true;
        for (const qToken of queryTokens) {
          let tokenBest: number | null = null;
          for (const fToken of fieldTokens) {
            const tokenMatch = matchTextScore(fToken, undefined, qToken);
            if (tokenMatch && (tokenBest === null || tokenMatch.score < tokenBest)) tokenBest = tokenMatch.score;
          }
          if (tokenBest === null) {
            allMatched = false;
            break;
          }
          total += tokenBest;
        }
        if (allMatched && queryTokens.length > 0) {
          const avg = total / queryTokens.length;
          if (avg >= 3) {
            consider({
              score: Math.min(3.95, 3.2 + (avg - 3)),
              matchType: 'fuzzy',
              matchedText: field,
              matchedField: field,
            });
          }
        }
      }
    }
  }
  return best;
}
