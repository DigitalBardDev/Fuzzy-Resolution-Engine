import { describe, expect, it } from 'vitest';
import { createDeterministicMockProviders, createEnterpriseCatalog } from '../../src/data/index.js';
import {
  buildGapReport,
  createQuotaState,
  evaluateQuotaCircuitBreaker,
  evaluateStage1Item,
  handleUniqueConstraintCollision,
  parseInputLine,
  runResolutionPipeline,
} from '../../src/engine/index.js';

describe('4-Stage Resolution Pipeline, Stage 2M Consensus, Fault Tolerance & Backfill', () => {
  it('routes Stage 1 records cleanly across exact, typo, Stage 2M, clarification, pure-sequence, and Stage 2', () => {
    // Arrange
    const catalog = createEnterpriseCatalog();

    // Act
    const pureSeq = evaluateStage1Item(parseInputLine('Chronos Telemetry Suite', 1), catalog);
    const exactRoot = evaluateStage1Item(
      parseInputLine('Apex Core Firmware by Helios Systems', 2),
      catalog,
    );
    const homonymNoOrig = evaluateStage1Item(parseInputLine('Sentinel Bootloader', 3), catalog);
    const typoMatch = evaluateStage1Item(
      parseInputLine('Thrmal Watchdg Controler', 4),
      catalog,
    );
    const discrepantOrig = evaluateStage1Item(
      parseInputLine('Thermal Watchdog Controller by Northstar Telemetry', 5),
      catalog,
    );
    const unknownEntity = evaluateStage1Item(
      parseInputLine('Helios Quantum Clock Governor by Helios Systems', 6),
      catalog,
    );

    // Assert
    expect(pureSeq.action).toBe('skip_pure_sequence');
    expect(exactRoot.action).toBe('exact_match');
    expect(exactRoot.matchedItem?.isFoundationalRoot).toBe(true);
    expect(homonymNoOrig.action).toBe('queue_clarification');
    expect(homonymNoOrig.candidates).toHaveLength(2);
    expect(typoMatch.action).toBe('typo_match');
    expect(typoMatch.matchedItem?.label).toBe('Thermal Watchdog Controller');
    expect(discrepantOrig.action).toBe('queue_stage_2m');
    expect(unknownEntity.action).toBe('queue_stage_2');
  });

  it('executes all 3 Stage 2M 2-source consensus branches accurately', async () => {
    // Arrange
    const catalog = createEnterpriseCatalog();
    const providers = createDeterministicMockProviders();
    const payload = [
      // Branch 1: External registry corroborates catalog originator (Helios Systems) -> instant link
      'Thermal Watchdog Controller by Northstar Telemetry',
      // Branch 2: External registry corroborates ingested originator (Cobalt Photonics) -> Stage 3 Waterfall
      'Meridian Actuator Telemetry Core by Cobalt Photonics',
      // Branch 3: Uncorroborated / ambiguous -> Clarification Modal
      'Stratos Beacon Transponder by Vanguard Silicon',
    ].join('\n');

    // Act
    const result = await runResolutionPipeline(payload, catalog, providers, {
      resolveClarifications: async (requests) =>
        requests.map((req) => ({
          requestId: req.id,
          action: 'select_originator' as const,
          selectedOriginator: 'Stratos Avionics',
        })),
    });

    // Assert
    expect(result.status).toBe('completed');
    expect(result.telemetry.stage2mConsensusCatalog).toBe(1);
    expect(result.telemetry.stage2mConsensusIngested).toBe(1);
    expect(result.telemetry.stage2mAmbiguous).toBe(1);
    expect(result.telemetry.stage3Dispatches).toBe(1);
    expect(result.clarificationRequests).toHaveLength(1);
    expect(result.clarificationRequests[0]?.reason).toBe('uncorroborated_consensus');
    expect(result.resolvedItems.map((i) => i.originator)).toEqual(
      expect.arrayContaining(['Helios Systems', 'Cobalt Photonics', 'Stratos Avionics']),
    );
  });

  it('triggers self-healing direct webhook fallback when simulated webhook delay exceeds 4500ms', async () => {
    // Arrange
    const catalog = createEnterpriseCatalog();
    const providers = createDeterministicMockProviders();
    const payload = [
      'Helios Quantum Clock Governor by Helios Systems',
      'Kestrel Edge Telemetry Probe by Kestrel Dynamics',
    ].join('\n');

    // Act
    const normalRun = await runResolutionPipeline(payload, catalog, providers, {
      simulation: { simulatedWebhookDelayMs: 400 },
    });
    const delayedRun = await runResolutionPipeline(payload, catalog, providers, {
      simulation: { simulatedWebhookDelayMs: 5200 },
    });

    // Assert
    expect(normalRun.telemetry.webhookVerifiedCount).toBe(2);
    expect(normalRun.telemetry.webhookFallbackCount).toBe(0);
    expect(normalRun.resolvedItems).toHaveLength(2);

    expect(delayedRun.telemetry.webhookVerifiedCount).toBe(0);
    expect(delayedRun.telemetry.webhookFallbackCount).toBe(2);
    expect(delayedRun.resolvedItems).toHaveLength(2);
  });

  it('handles Postgres 23505 collisions: auto-resolves similar alias (>= 0.65) and flags divergent label for manual_review', async () => {
    // Arrange
    const catalog = createEnterpriseCatalog();
    const providers = createDeterministicMockProviders();
    const thermalItem = catalog.items.find((i) => i.label === 'Thermal Watchdog Controller')!;

    // Direct unit check
    const similar = handleUniqueConstraintCollision(thermalItem, 'Thermal Watchdog Controller Gen2');
    const divergent = handleUniqueConstraintCollision(thermalItem, 'Quantum Flux Capacitor Array');

    expect(similar.action).toBe('alias_resolved');
    expect(similar.similarity).toBeGreaterThanOrEqual(0.65);
    expect(divergent.action).toBe('manual_review');
    expect(divergent.similarity).toBeLessThan(0.65);

    // End-to-end Stage 3 pipeline check
    const payload = [
      'Helios TWC-300 Subsystem Alias by Helios Systems',
      'Quantum Flux Capacitor Array by Helios Systems',
    ].join('\n');

    // Act
    const result = await runResolutionPipeline(payload, catalog, providers);

    // Assert
    expect(result.telemetry.aliasAutoResolutions).toBe(1);
    expect(result.resolvedItems.some((item) => item.id === thermalItem.id)).toBe(true);
    expect(result.manualReviewItems).toHaveLength(1);
    expect(result.manualReviewItems[0]?.reason).toContain('postgres_23505_divergent_collision');
  });

  it('trips Maintenance Mode automatically at 95% daily quota (>=4750/5000 LLM or >=950/1000 REST)', async () => {
    // Arrange
    const catalog = createEnterpriseCatalog();
    const providers = createDeterministicMockProviders();

    // Direct boundary assertions
    const belowBoth = evaluateQuotaCircuitBreaker(
      createQuotaState({ llmRequestsToday: 4749, restRequestsToday: 949 }),
    );
    const llmTripped = evaluateQuotaCircuitBreaker(createQuotaState({ llmRequestsToday: 4750 }));
    const restTripped = evaluateQuotaCircuitBreaker(createQuotaState({ restRequestsToday: 950 }));

    expect(belowBoth.tripped).toBe(false);
    expect(llmTripped.tripped).toBe(true);
    expect(llmTripped.maintenanceMode).toBe(true);
    expect(restTripped.tripped).toBe(true);
    expect(restTripped.maintenanceMode).toBe(true);

    // Act: pipeline run under tripped quota
    const maintenanceRun = await runResolutionPipeline(
      'Thermal Watchdog Controller by Helios Systems',
      catalog,
      providers,
      {
        simulation: {
          quotaState: { restRequestsToday: 950 },
        },
      },
    );

    // Assert
    expect(maintenanceRun.status).toBe('maintenance_mode');
    expect(maintenanceRun.telemetry.maintenanceModeTripped).toBe(true);
    expect(maintenanceRun.maintenanceReason).toContain('Maintenance Mode');
  });

  it('supports Clarification Modal bypass-to-admin, fractional release toggling, and Auto-Heal Sibling Backfill', async () => {
    // Arrange
    const catalog = createEnterpriseCatalog();
    const providers = createDeterministicMockProviders();
    const payload = [
      // Missing originator homonym -> will bypass to admin
      'Sentinel Bootloader',
      // Apex Core Firmware integer items only (missing fractional #0.5)
      'Apex Core Firmware by Helios Systems',
      'Sentinel Bootloader by Helios Systems',
      'Thermal Watchdog Controller by Helios Systems',
      'Apex Fault Isolation Daemon by Helios Systems',
      // Vanguard Silicon Fabric has intentional catalog gap at #2 -> triggers Auto-Heal Sibling Backfill
      'Vanguard Crossbar Init by Vanguard Silicon',
      'Vanguard Cache Coherency Mesh by Vanguard Silicon',
    ].join('\n');

    // Act
    const result = await runResolutionPipeline(payload, catalog, providers, {
      includeFractional: true,
      resolveClarifications: async (requests) =>
        requests.map((req) => ({
          requestId: req.id,
          action: 'bypass_to_admin' as const,
        })),
    });

    // Assert: bypass routed to manual review
    expect(result.manualReviewItems).toHaveLength(1);
    expect(result.manualReviewItems[0]?.stage).toBe('clarification_bypass');

    // Assert: Auto-Heal Sibling Backfill populated Vanguard Lane Arbitrator (#2)
    expect(result.telemetry.backfilledSiblingsCount).toBeGreaterThanOrEqual(1);
    expect(
      result.workingCatalog.items.some(
        (i) => i.sequenceId === 'seq-04' && i.ordinal === 2 && i.label === 'Vanguard Lane Arbitrator',
      ),
    ).toBe(true);

    const vanguardGap = result.gapReport.sequencesWithGaps.find(
      (entry) => entry.sequence.id === 'seq-04',
    );
    expect(vanguardGap?.backfilledCount).toBe(1);
    expect(vanguardGap?.missingItems.some((i) => i.label === 'Vanguard Lane Arbitrator')).toBe(true);

    // Assert: Fractional toggle flips Apex Core Firmware from gapped (missing #0.5) to complete
    const apexWithFractional = result.gapReport.sequencesWithGaps.find(
      (entry) => entry.sequence.id === 'seq-01',
    );
    expect(apexWithFractional).toBeDefined();
    expect(apexWithFractional?.missingItems.map((i) => i.ordinal)).toEqual([0.5]);

    const reportWithoutFractional = buildGapReport(
      result.resolvedItems,
      result.manualReviewItems,
      result.workingCatalog,
      {
        includeFractional: false,
        totalBackfilledSiblings: result.telemetry.backfilledSiblingsCount,
      },
    );
    const apexComplete = reportWithoutFractional.completeSequences.find(
      (entry) => entry.sequence.id === 'seq-01',
    );
    expect(apexComplete).toBeDefined();
    expect(apexComplete?.missingItems).toHaveLength(0);
  });

  it('excludes human clarification modal wait time from active engine latency telemetry', async () => {
    // Arrange: deterministic clock that advances 1ms per active tick and 150ms during user modal wait
    const catalog = createEnterpriseCatalog();
    const providers = createDeterministicMockProviders();
    let virtualNow = 1000;
    const simulatedModalWaitMs = 150;
    const clock = (): number => {
      virtualNow += 1;
      return virtualNow;
    };

    // Act: homonym payload triggers the async clarification callback
    const result = await runResolutionPipeline('Sentinel Bootloader', catalog, providers, {
      now: clock,
      resolveClarifications: async (requests) => {
        await Promise.resolve();
        virtualNow += simulatedModalWaitMs;
        return requests.map((req) => ({
          requestId: req.id,
          action: 'select_originator' as const,
          selectedOriginator: 'Helios Systems',
        }));
      },
    });

    // Assert: clarificationWaitMs captures the 150ms user wait, while totalDurationMs excludes it
    expect(result.status).toBe('completed');
    expect(result.resolvedItems).toHaveLength(1);
    expect(result.telemetry.clarificationWaitMs).toBeGreaterThanOrEqual(simulatedModalWaitMs);
    expect(result.telemetry.totalDurationMs).toBeLessThan(simulatedModalWaitMs);
    expect(result.telemetry.totalDurationMs).toBeGreaterThanOrEqual(0);
  });
});
