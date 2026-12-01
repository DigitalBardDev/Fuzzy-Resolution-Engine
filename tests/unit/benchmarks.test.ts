import { describe, expect, it } from 'vitest';
import {
  ADVERSARIAL_PAYLOAD,
  BENCHMARK_300_PAYLOAD,
  createDeterministicMockProviders,
  createEnterpriseCatalog,
} from '../../src/data/index.js';
import { runResolutionPipeline } from '../../src/engine/index.js';

describe('Synthetic Benchmark (300-Item) & Hardened Adversarial Payloads', () => {
  it('resolves 100% of the 300-item benchmark payload with ~99% Stage 1 hit rate and zero manual review fallout', async () => {
    // Arrange
    const catalog = createEnterpriseCatalog();
    const providers = createDeterministicMockProviders();
    const phasesSeen: number[] = [];

    // Act
    const result = await runResolutionPipeline(BENCHMARK_300_PAYLOAD, catalog, providers, {
      includeFractional: true,
      onProgress: (evt) => phasesSeen.push(evt.phaseIndex),
    });

    // Assert
    expect(result.status).toBe('completed');
    expect(result.telemetry.totalInputLines).toBe(300);
    expect(result.telemetry.stage1Hits).toBe(297);
    expect(result.telemetry.stage1HitRate).toBeCloseTo(0.99, 2);
    expect(result.telemetry.stage2Lookups).toBe(3);
    expect(result.telemetry.stage3Dispatches).toBe(0);
    expect(result.manualReviewItems).toHaveLength(0);
    expect(result.resolvedItems).toHaveLength(300);

    // Gap report spans complete chains, gapped chains, standalones, and backfilled siblings
    expect(result.gapReport.completeSequences.length).toBeGreaterThanOrEqual(10);
    expect(result.gapReport.sequencesWithGaps.length).toBeGreaterThanOrEqual(10);
    expect(result.gapReport.standaloneAssets.length).toBe(10);
    expect(result.telemetry.backfilledSiblingsCount).toBe(3);
    expect(phasesSeen).toEqual(expect.arrayContaining([0, 1, 2, 3, 4]));
  });

  it('produces non-uniform gap shapes in the 300-item benchmark (middle gaps, missing #1, varied owned ratios)', async () => {
    // Arrange
    const catalog = createEnterpriseCatalog();
    const providers = createDeterministicMockProviders();

    // Act
    const result = await runResolutionPipeline(BENCHMARK_300_PAYLOAD, catalog, providers, {
      includeFractional: true,
    });
    const gapped = result.gapReport.sequencesWithGaps;

    const hasMiddleGap = gapped.some((entry) => {
      const ownedOrds = entry.ownedItems
        .map((i) => i.ordinal)
        .filter((o): o is number => o !== null);
      const minOwned = Math.min(...ownedOrds);
      const maxOwned = Math.max(...ownedOrds);
      return entry.missingItems.some(
        (m) => m.ordinal !== null && m.ordinal > minOwned && m.ordinal < maxOwned,
      );
    });

    const hasMissingInitialRelease = gapped.some((entry) =>
      entry.missingItems.some((m) => m.ordinal === 1),
    );

    const hasSingleItemOwnership = gapped.some((entry) => entry.ownedItems.length === 1);

    const distinctOwnedRatios = new Set(
      gapped.map((entry) => `${entry.ownedItems.length}/${entry.totalCanonical}`),
    );

    // Assert
    expect(hasMiddleGap).toBe(true);
    expect(hasMissingInitialRelease).toBe(true);
    expect(hasSingleItemOwnership).toBe(true);
    expect(distinctOwnedRatios.size).toBeGreaterThanOrEqual(3);
  });

  it('handles the hardened adversarial payload safely with zero corrupted insertions and full edge-case coverage', async () => {
    // Arrange
    const catalog = createEnterpriseCatalog();
    const providers = createDeterministicMockProviders();
    const singleWordFragments = new Set(['sentinel', 'thermal', 'kernel', 'chronos', 'matrix']);

    // Act
    const result = await runResolutionPipeline(ADVERSARIAL_PAYLOAD, catalog, providers, {
      includeFractional: true,
      resolveClarifications: async (requests) =>
        requests.map((req) => ({
          requestId: req.id,
          action: 'select_originator' as const,
          selectedOriginator: req.candidateOriginators[0],
        })),
    });

    // Assert: pipeline completes cleanly with all mechanisms exercised
    expect(result.status).toBe('completed');
    expect(result.telemetry.totalInputLines).toBeGreaterThanOrEqual(90);
    expect(result.telemetry.skippedPureSequences).toBe(4);
    expect(result.clarificationRequests.length).toBeGreaterThanOrEqual(4);
    expect(result.telemetry.stage2mConsensusCatalog).toBe(2);
    expect(result.telemetry.stage2mConsensusIngested).toBe(1);
    expect(result.telemetry.stage2mAmbiguous).toBe(1);
    expect(result.telemetry.aliasAutoResolutions).toBe(1);
    expect(result.telemetry.backfilledSiblingsCount).toBe(3);

    // Assert: foundational root entity was preserved and resolved
    expect(result.resolvedItems.some((item) => item.isFoundationalRoot === true)).toBe(true);

    // Assert: zero single-word fragments or corrupted binary strings were inserted into working catalog
    for (const item of result.workingCatalog.items) {
      expect(singleWordFragments.has(item.normalizedLabel)).toBe(false);
      expect(item.label).not.toMatch(/0xDEADBEEF|NULL_SEGMENT|CORRUPT_HDR|OVERFLOW_GARBAGE/i);
    }

    // Assert: corrupted noise, single-word fragments, overlong garbage, and divergent 23505 went to manual_review
    expect(result.manualReviewItems.length).toBeGreaterThanOrEqual(11);
    expect(
      result.manualReviewItems.some((m) => m.reason.includes('postgres_23505_divergent_collision')),
    ).toBe(true);
  });
});
