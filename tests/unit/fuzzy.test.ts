import { describe, expect, it } from 'vitest';
import { ENTERPRISE_CATALOG } from '../../src/data/catalog.js';
import {
  checkOriginatorCorroboratedTypoMatch,
  checkStrictHomonym,
  checkSubstantialLabelTypoMatch,
  checkTitleSimilarity,
  damerauLevenshtein,
  isPureSequenceIdentifier,
  normalizeText,
  trigramSimilarity,
} from '../../src/engine/index.js';

describe('Fuzzy Matching, Homonym Detection & Typo Tolerance', () => {
  it('bypasses pure sequence headers while protecting foundational root entities and homonyms', () => {
    // Arrange
    const pureHeaders = [
      'Chronos Telemetry Suite',
      'Apex Core Firmware Series',
      'Kestrel Telemetry Bus Series',
    ];
    const protectedEntities = [
      'Apex Core Firmware', // Foundational root sharing sequence name
      'Sentinel Bootloader', // Cross-vendor homonym
      'Thermal Watchdog Controller',
    ];

    // Act & Assert
    for (const header of pureHeaders) {
      expect(isPureSequenceIdentifier(normalizeText(header), ENTERPRISE_CATALOG)).toBe(true);
    }

    for (const entity of protectedEntities) {
      expect(isPureSequenceIdentifier(normalizeText(entity), ENTERPRISE_CATALOG)).toBe(false);
    }
  });

  it('prevents multi-term labels from collapsing into single-word prefix fragments', () => {
    // Arrange & Act
    const prefixTrap1 = checkTitleSimilarity('thermal watchdog controller', 'thermal');
    const prefixTrap2 = checkTitleSimilarity('sentinel', 'sentinel bootloader');
    const validMultiTerm = checkTitleSimilarity(
      'therml watchdog controler',
      'thermal watchdog controller',
    );

    // Assert
    expect(prefixTrap1.compatible).toBe(false);
    expect(prefixTrap1.reason).toBe('single_word_fragment_mismatch');
    expect(prefixTrap2.compatible).toBe(false);
    expect(prefixTrap2.reason).toBe('single_word_fragment_mismatch');

    expect(validMultiTerm.compatible).toBe(true);
    expect(validMultiTerm.score).toBeGreaterThan(0.5);
  });

  it('detects strict cross-vendor homonyms (>= 2 distinct originators) and ignores unique labels', () => {
    // Arrange & Act
    const sentinel = checkStrictHomonym('sentinel bootloader', ENTERPRISE_CATALOG);
    const pulse = checkStrictHomonym('pulse diagnostics kernel', ENTERPRISE_CATALOG);
    const unique = checkStrictHomonym('thermal watchdog controller', ENTERPRISE_CATALOG);

    // Assert
    expect(sentinel.isHomonym).toBe(true);
    expect(sentinel.originators).toEqual(
      expect.arrayContaining(['Helios Systems', 'Aegis Embedded']),
    );
    expect(pulse.isHomonym).toBe(true);
    expect(pulse.originators).toHaveLength(2);

    expect(unique.isHomonym).toBe(false);
    expect(unique.originators).toHaveLength(1);
  });

  it('computes Damerau-Levenshtein distance including adjacent transpositions', () => {
    // Arrange & Act & Assert
    expect(damerauLevenshtein('packet', 'pakcet')).toBe(1);
    expect(damerauLevenshtein('watchdog', 'watchdg')).toBe(1);
    expect(damerauLevenshtein('controller', 'controler')).toBe(1);
    expect(damerauLevenshtein('kernel', 'kernel')).toBe(0);
    expect(trigramSimilarity('thermal watchdog controller', 'thermal watchdog controller')).toBe(1);
  });

  it('enforces substantial label typo matching rules (>=3 words, >=12 chars, ratio >=0.72, word tolerances)', () => {
    // Arrange & Act
    const validSubstantial = checkSubstantialLabelTypoMatch(
      'thrmal watchdg controler',
      'thermal watchdog controller',
    );
    const shortWordTooManyEdits = checkSubstantialLabelTypoMatch(
      'apex cre firmware', // 'cre' vs 'core' dist 1 (3-5 chars ok) -> check dist 2 fails below
      'apex core firmware',
    );
    const shortWordExceedsOneEdit = checkSubstantialLabelTypoMatch(
      'apex zzre firmware', // 'zzre' vs 'core' dist 2 (> 1 allowed for 4-char word)
      'apex core firmware',
    );
    const tooFewWords = checkSubstantialLabelTypoMatch('sentnel bootloder', 'sentinel bootloader');
    const longWordExceedsTwoEdits = checkSubstantialLabelTypoMatch(
      'thermal watchdog contrxxxx', // dist 4 (> 2 allowed for 6+ char word)
      'thermal watchdog controller',
    );

    // Assert
    expect(validSubstantial.matched).toBe(true);
    expect(validSubstantial.lengthRatio).toBeGreaterThanOrEqual(0.72);
    expect(shortWordTooManyEdits.matched).toBe(true);
    expect(shortWordExceedsOneEdit.matched).toBe(false);
    expect(tooFewWords.matched).toBe(false);
    expect(longWordExceedsTwoEdits.matched).toBe(false);
  });

  it('enforces originator-corroborated typo matching (strict originator + edit distance <= 2)', () => {
    // Arrange & Act
    const validDist1 = checkOriginatorCorroboratedTypoMatch(
      'aegis keystre daemon',
      'aegis keystore daemon',
      'Aegis Embedded',
      'Aegis Embedded',
    );
    const validDist2 = checkOriginatorCorroboratedTypoMatch(
      'vanguard crossbr ini',
      'vanguard crossbar init',
      'Vanguard Silicon',
      'Vanguard Silicon',
    );
    const invalidDist3 = checkOriginatorCorroboratedTypoMatch(
      'vanguard crssbr in',
      'vanguard crossbar init',
      'Vanguard Silicon',
      'Vanguard Silicon',
    );
    const invalidOriginator = checkOriginatorCorroboratedTypoMatch(
      'aegis keystre daemon',
      'aegis keystore daemon',
      'Helios Systems',
      'Aegis Embedded',
    );

    // Assert
    expect(validDist1.matched).toBe(true);
    expect(validDist1.distance).toBe(1);
    expect(validDist2.matched).toBe(true);
    expect(validDist2.distance).toBe(2);
    expect(invalidDist3.matched).toBe(false);
    expect(invalidOriginator.matched).toBe(false);
  });
});
