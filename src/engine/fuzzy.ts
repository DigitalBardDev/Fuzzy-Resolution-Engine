import { normalizeOriginator, normalizeText } from './parser.js';
import type { CatalogItem, CatalogStore } from './types.js';

export interface TitleSimilarityResult {
  compatible: boolean;
  score: number;
  lengthRatio: number;
  reason: string;
}

export interface HomonymCheckResult {
  isHomonym: boolean;
  originators: string[];
  items: CatalogItem[];
}

export interface SubstantialTypoResult {
  matched: boolean;
  maxWordDistance: number;
  lengthRatio: number;
}

export interface OriginatorTypoResult {
  matched: boolean;
  distance: number;
}

export interface RankedCatalogCandidate {
  item: CatalogItem;
  similarity: number;
  lengthRatio: number;
}

const PURE_SEQUENCE_SUFFIXES = ['series', 'sequence', 'suite', 'family', 'line', 'track'];

/**
 * Extracts PostgreSQL pg_trgm-style trigrams: each word is padded with
 * two leading spaces and one trailing space.
 */
export function extractTrigrams(normalized: string): Set<string> {
  const trigrams = new Set<string>();
  const words = normalized.split(' ').filter((w) => w.length > 0);
  for (const word of words) {
    const padded = `  ${word} `;
    for (let i = 0; i <= padded.length - 3; i += 1) {
      trigrams.add(padded.slice(i, i + 3));
    }
  }
  return trigrams;
}

/**
 * Computes Jaccard similarity over pg_trgm-style trigram sets in [0, 1].
 */
export function trigramSimilarity(a: string, b: string): number {
  const normA = normalizeText(a);
  const normB = normalizeText(b);
  if (!normA || !normB) {
    return 0;
  }
  if (normA === normB) {
    return 1;
  }
  const setA = extractTrigrams(normA);
  const setB = extractTrigrams(normB);
  if (setA.size === 0 || setB.size === 0) {
    return 0;
  }
  let intersection = 0;
  for (const tri of setA) {
    if (setB.has(tri)) {
      intersection += 1;
    }
  }
  const union = setA.size + setB.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

/**
 * Computes optimal string alignment Damerau-Levenshtein distance
 * (insertions, deletions, substitutions, and adjacent transpositions cost 1).
 */
export function damerauLevenshtein(a: string, b: string): number {
  const lenA = a.length;
  const lenB = b.length;
  if (lenA === 0) return lenB;
  if (lenB === 0) return lenA;
  if (a === b) return 0;

  const dp: number[][] = Array.from({ length: lenA + 1 }, () =>
    Array.from({ length: lenB + 1 }, () => 0),
  );

  for (let i = 0; i <= lenA; i += 1) {
    const row = dp[i];
    if (row) row[0] = i;
  }
  const firstRow = dp[0];
  if (firstRow) {
    for (let j = 0; j <= lenB; j += 1) {
      firstRow[j] = j;
    }
  }

  for (let i = 1; i <= lenA; i += 1) {
    const row = dp[i]!;
    const prevRow = dp[i - 1]!;
    const prevPrevRow = i > 1 ? dp[i - 2] : undefined;

    for (let j = 1; j <= lenB; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let best = Math.min(
        (prevRow[j] ?? 0) + 1,
        (row[j - 1] ?? 0) + 1,
        (prevRow[j - 1] ?? 0) + cost,
      );

      if (
        i > 1 &&
        j > 1 &&
        prevPrevRow &&
        a[i - 1] === b[j - 2] &&
        a[i - 2] === b[j - 1]
      ) {
        best = Math.min(best, (prevPrevRow[j - 2] ?? 0) + 1);
      }

      row[j] = best;
    }
  }

  return dp[lenA]?.[lenB] ?? Math.max(lenA, lenB);
}

export function checkStrictOriginatorMatch(
  a: string | null | undefined,
  b: string | null | undefined,
): boolean {
  const normA = normalizeOriginator(a);
  const normB = normalizeOriginator(b);
  if (!normA || !normB) {
    return false;
  }
  return normA === normB;
}

/**
 * Pure-sequence bypass: skips top-level sequence grouping headers (e.g., "Apex Core Firmware Series"
 * or a bare sequence container name) while protecting foundational root entities that share
 * their sequence's exact name and cross-originator homonyms.
 */
export function isPureSequenceIdentifier(
  normalizedLabel: string,
  catalog: CatalogStore,
): boolean {
  if (!normalizedLabel) {
    return false;
  }

  // Protect any canonical item (including foundational root entities and homonyms)
  const matchesCanonicalItem = catalog.items.some(
    (item) =>
      item.normalizedLabel === normalizedLabel ||
      item.isFoundationalRoot === true && item.normalizedLabel === normalizedLabel,
  );
  if (matchesCanonicalItem) {
    return false;
  }

  // Check if label matches a known sequence name or "<sequence name> <header suffix>"
  for (const seq of catalog.sequences) {
    if (normalizedLabel === seq.normalizedName) {
      return true;
    }
    for (const suffix of PURE_SEQUENCE_SUFFIXES) {
      if (normalizedLabel === `${seq.normalizedName} ${suffix}`) {
        return true;
      }
    }
  }

  return false;
}

/**
 * Length-aware similarity gate preventing multi-term labels from collapsing into
 * single-word prefix fragments (or vice-versa).
 */
export function checkTitleSimilarity(
  queryNorm: string,
  candidateNorm: string,
): TitleSimilarityResult {
  const q = normalizeText(queryNorm);
  const c = normalizeText(candidateNorm);

  if (!q || !c) {
    return { compatible: false, score: 0, lengthRatio: 0, reason: 'empty_label' };
  }

  const maxLen = Math.max(q.length, c.length);
  const minLen = Math.min(q.length, c.length);
  const lengthRatio = maxLen === 0 ? 0 : minLen / maxLen;

  const qWords = q.split(' ').filter(Boolean);
  const cWords = c.split(' ').filter(Boolean);

  if (q === c) {
    return { compatible: true, score: 1, lengthRatio: 1, reason: 'exact' };
  }

  // Prevent multi-term labels collapsing into single-word fragments
  if ((qWords.length >= 2 && cWords.length === 1) || (cWords.length >= 2 && qWords.length === 1)) {
    return {
      compatible: false,
      score: 0,
      lengthRatio,
      reason: 'single_word_fragment_mismatch',
    };
  }

  if (lengthRatio < 0.55) {
    return {
      compatible: false,
      score: trigramSimilarity(q, c),
      lengthRatio,
      reason: 'length_ratio_below_threshold',
    };
  }

  const triScore = trigramSimilarity(q, c);
  return {
    compatible: triScore >= 0.45,
    score: triScore,
    lengthRatio,
    reason: triScore >= 0.45 ? 'compatible' : 'low_trigram_similarity',
  };
}

/**
 * Strict homonym collision detector: flags normalized labels shared by >= 2
 * distinct originators in the catalog.
 */
export function checkStrictHomonym(
  normalizedLabel: string,
  catalog: CatalogStore,
): HomonymCheckResult {
  const norm = normalizeText(normalizedLabel);
  if (!norm) {
    return { isHomonym: false, originators: [], items: [] };
  }

  const matchingItems = catalog.items.filter((item) => item.normalizedLabel === norm);
  const distinctOriginators = new Map<string, string>();
  for (const item of matchingItems) {
    if (!distinctOriginators.has(item.normalizedOriginator)) {
      distinctOriginators.set(item.normalizedOriginator, item.originator);
    }
  }

  const originators = Array.from(distinctOriginators.values());
  return {
    isHomonym: originators.length >= 2,
    originators,
    items: matchingItems,
  };
}

/**
 * Substantial label typo matching rule:
 * - >= 3 words, >= 12 chars, core length ratio >= 0.72
 * - Word-level edit tolerance: 0 for <=2 chars, <=1 for 3-5 chars, <=2 for 6+ chars.
 */
export function checkSubstantialLabelTypoMatch(
  queryNorm: string,
  candidateNorm: string,
): SubstantialTypoResult {
  const q = normalizeText(queryNorm);
  const c = normalizeText(candidateNorm);

  const qWords = q.split(' ').filter(Boolean);
  const cWords = c.split(' ').filter(Boolean);

  const maxLen = Math.max(q.length, c.length);
  const minLen = Math.min(q.length, c.length);
  const lengthRatio = maxLen === 0 ? 0 : minLen / maxLen;

  if (
    qWords.length < 3 ||
    cWords.length < 3 ||
    q.length < 12 ||
    c.length < 12 ||
    lengthRatio < 0.72 ||
    qWords.length !== cWords.length
  ) {
    return { matched: false, maxWordDistance: Number.POSITIVE_INFINITY, lengthRatio };
  }

  let maxWordDistance = 0;
  let exactWords = 0;

  for (let i = 0; i < qWords.length; i += 1) {
    const qw = qWords[i]!;
    const cw = cWords[i]!;
    const dist = damerauLevenshtein(qw, cw);
    const referenceLen = Math.max(qw.length, cw.length);
    const allowed = referenceLen <= 2 ? 0 : referenceLen <= 5 ? 1 : 2;

    if (dist > allowed) {
      return { matched: false, maxWordDistance: dist, lengthRatio };
    }
    if (dist === 0) {
      exactWords += 1;
    }
    if (dist > maxWordDistance) {
      maxWordDistance = dist;
    }
  }

  // Require at least one exact word anchor when labels are only 3 words long to avoid unrelated triples
  if (exactWords === 0 && qWords.length === 3 && maxWordDistance >= 2) {
    return { matched: false, maxWordDistance, lengthRatio };
  }

  return { matched: true, maxWordDistance, lengthRatio };
}

/**
 * Originator-corroborated typo matching rule:
 * - Originator strictly matches local catalog originator
 * - Full-label Damerau-Levenshtein distance <= 2 (and labels >= 4 chars).
 */
export function checkOriginatorCorroboratedTypoMatch(
  queryNorm: string,
  candidateNorm: string,
  queryOriginator: string | null | undefined,
  candidateOriginator: string,
): OriginatorTypoResult {
  if (!checkStrictOriginatorMatch(queryOriginator, candidateOriginator)) {
    return { matched: false, distance: Number.POSITIVE_INFINITY };
  }

  const q = normalizeText(queryNorm);
  const c = normalizeText(candidateNorm);
  if (q.length < 4 || c.length < 4) {
    return { matched: false, distance: Number.POSITIVE_INFINITY };
  }

  const distance = damerauLevenshtein(q, c);
  return {
    matched: distance <= 2,
    distance,
  };
}

export function isSubstantialLabel(normalizedLabel: string): boolean {
  const norm = normalizeText(normalizedLabel);
  const words = norm.split(' ').filter(Boolean);
  return words.length >= 2 && norm.length >= 10;
}

/**
 * Ranks catalog candidates using pg_trgm-style similarity gated by length-aware compatibility.
 */
export function searchCatalogCandidates(
  queryNorm: string,
  catalog: CatalogStore,
  limit = 10,
): RankedCatalogCandidate[] {
  const q = normalizeText(queryNorm);
  if (!q) {
    return [];
  }

  const ranked: RankedCatalogCandidate[] = [];
  for (const item of catalog.items) {
    const sim = checkTitleSimilarity(q, item.normalizedLabel);
    if (sim.compatible) {
      ranked.push({
        item,
        similarity: sim.score,
        lengthRatio: sim.lengthRatio,
      });
    }
  }

  ranked.sort((a, b) => {
    if (b.similarity !== a.similarity) {
      return b.similarity - a.similarity;
    }
    return b.lengthRatio - a.lengthRatio;
  });

  return ranked.slice(0, limit);
}
