import {
  checkOriginatorCorroboratedTypoMatch,
  checkStrictHomonym,
  checkStrictOriginatorMatch,
  checkSubstantialLabelTypoMatch,
  checkTitleSimilarity,
  isPureSequenceIdentifier,
  isSubstantialLabel,
  searchCatalogCandidates,
  trigramSimilarity,
} from './fuzzy.js';
import { normalizeOriginator, normalizeText, parsePayload } from './parser.js';
import {
  ALIAS_SIMILARITY_THRESHOLD,
  DEFAULT_LLM_DAILY_LIMIT,
  DEFAULT_REST_DAILY_LIMIT,
  PIPELINE_PHASES,
  QUOTA_CIRCUIT_BREAKER_RATIO,
  WEBHOOK_TIMEOUT_THRESHOLD_MS,
  type CatalogItem,
  type CatalogSequence,
  type CatalogStore,
  type ClarificationDecision,
  type ClarificationRequest,
  type CollisionResolution,
  type ExternalProviders,
  type GapReport,
  type ManualReviewItem,
  type ParsedInputLine,
  type PipelineOptions,
  type PipelineResult,
  type QuotaCheckResult,
  type QuotaState,
  type SequenceGapEntry,
  type Stage1Outcome,
  type Stage3SimulationOptions,
  type TelemetryMetrics,
  type WaterfallTier,
} from './types.js';

export function cloneCatalog(catalog: CatalogStore): CatalogStore {
  return {
    sequences: catalog.sequences.map((seq) => ({ ...seq })),
    items: catalog.items.map((item) => ({
      ...item,
      aliases: item.aliases ? [...item.aliases] : undefined,
    })),
  };
}

export function createQuotaState(overrides?: Partial<QuotaState>): QuotaState {
  return {
    llmRequestsToday: overrides?.llmRequestsToday ?? 0,
    llmDailyLimit: overrides?.llmDailyLimit ?? DEFAULT_LLM_DAILY_LIMIT,
    restRequestsToday: overrides?.restRequestsToday ?? 0,
    restDailyLimit: overrides?.restDailyLimit ?? DEFAULT_REST_DAILY_LIMIT,
    maintenanceMode: overrides?.maintenanceMode ?? false,
    maintenanceReason: overrides?.maintenanceReason,
  };
}

/**
 * Evaluates the 95% daily quota circuit breaker (>= 4750/5000 LLM or >= 950/1000 REST).
 */
export function evaluateQuotaCircuitBreaker(quota: QuotaState): QuotaCheckResult {
  const llmRatio = quota.llmDailyLimit > 0 ? quota.llmRequestsToday / quota.llmDailyLimit : 1;
  const restRatio = quota.restDailyLimit > 0 ? quota.restRequestsToday / quota.restDailyLimit : 1;

  if (llmRatio >= QUOTA_CIRCUIT_BREAKER_RATIO) {
    const reason = `LLM daily quota reached ${(llmRatio * 100).toFixed(1)}% (${quota.llmRequestsToday}/${quota.llmDailyLimit}). Automatic Maintenance Mode engaged.`;
    quota.maintenanceMode = true;
    quota.maintenanceReason = reason;
    return { tripped: true, maintenanceMode: true, llmRatio, restRatio, reason };
  }

  if (restRatio >= QUOTA_CIRCUIT_BREAKER_RATIO) {
    const reason = `Primary REST daily quota reached ${(restRatio * 100).toFixed(1)}% (${quota.restRequestsToday}/${quota.restDailyLimit}). Automatic Maintenance Mode engaged.`;
    quota.maintenanceMode = true;
    quota.maintenanceReason = reason;
    return { tripped: true, maintenanceMode: true, llmRatio, restRatio, reason };
  }

  return {
    tripped: false,
    maintenanceMode: quota.maintenanceMode,
    llmRatio,
    restRatio,
    reason: quota.maintenanceReason,
  };
}

/**
 * Postgres 23505 unique_sequence_ordinal collision handler:
 * - Similarity >= 0.65 -> auto-resolves as alias to existing item.
 * - Similarity < 0.65 -> flags divergent entity for manual_review.
 */
export function handleUniqueConstraintCollision(
  existingItem: CatalogItem,
  incomingLabel: string,
): CollisionResolution {
  const similarity = trigramSimilarity(existingItem.normalizedLabel, normalizeText(incomingLabel));
  if (similarity >= ALIAS_SIMILARITY_THRESHOLD) {
    return {
      action: 'alias_resolved',
      similarity,
      existingItem,
      incomingLabel,
    };
  }

  return {
    action: 'manual_review',
    similarity,
    existingItem,
    incomingLabel,
  };
}

/**
 * Stage 1: Local Smart Match evaluation for a single parsed line.
 */
export function evaluateStage1Item(line: ParsedInputLine, catalog: CatalogStore): Stage1Outcome {
  const normLabel = line.normalizedLabel;
  if (!normLabel) {
    return { line, action: 'queue_stage_2', reason: 'empty_normalized_label' };
  }

  // 1. Pure-sequence bypass (while protecting foundational root entities and homonyms)
  if (isPureSequenceIdentifier(normLabel, catalog)) {
    return { line, action: 'skip_pure_sequence', reason: 'pure_sequence_identifier' };
  }

  // 2. Strict homonym collision detection (>= 2 distinct originators share exact label)
  const homonym = checkStrictHomonym(normLabel, catalog);
  if (homonym.isHomonym) {
    if (!line.normalizedOriginator) {
      return {
        line,
        action: 'queue_clarification',
        candidates: homonym.items,
        similarity: 1,
        reason: 'homonym_missing_originator',
      };
    }

    const exactHomonymMatch = homonym.items.find((item) =>
      checkStrictOriginatorMatch(line.normalizedOriginator, item.normalizedOriginator),
    );
    if (exactHomonymMatch) {
      return {
        line,
        action: 'exact_match',
        matchedItem: exactHomonymMatch,
        similarity: 1,
        reason: 'homonym_disambiguated_by_originator',
      };
    }

    // Discrepant originator on a known homonym label
    if (isSubstantialLabel(normLabel)) {
      return {
        line,
        action: 'queue_stage_2m',
        matchedItem: homonym.items[0],
        candidates: homonym.items,
        similarity: 1,
        reason: 'homonym_discrepant_originator',
      };
    }

    return {
      line,
      action: 'queue_stage_2',
      candidates: homonym.items,
      reason: 'homonym_unmatched_originator',
    };
  }

  // 3. Single-originator exact label or registered alias match
  const exactItem = catalog.items.find(
    (item) =>
      item.normalizedLabel === normLabel ||
      (item.aliases?.some((alias) => normalizeText(alias) === normLabel) ?? false),
  );
  if (exactItem) {
    if (
      !line.normalizedOriginator ||
      checkStrictOriginatorMatch(line.normalizedOriginator, exactItem.normalizedOriginator)
    ) {
      return {
        line,
        action: 'exact_match',
        matchedItem: exactItem,
        similarity: 1,
        reason: 'exact_catalog_match',
      };
    }

    // Explicit originator mismatch on a known substantial label -> Stage 2M consensus check
    if (isSubstantialLabel(normLabel)) {
      return {
        line,
        action: 'queue_stage_2m',
        matchedItem: exactItem,
        candidates: [exactItem],
        similarity: 1,
        reason: 'substantial_label_discrepant_originator',
      };
    }

    return {
      line,
      action: 'queue_stage_2',
      candidates: [exactItem],
      reason: 'short_label_discrepant_originator',
    };
  }

  // 4. Originator-corroborated typo match (strict originator match + edit distance <= 2)
  if (line.normalizedOriginator) {
    let bestCorroborated: { item: CatalogItem; distance: number } | null = null;
    for (const item of catalog.items) {
      const check = checkOriginatorCorroboratedTypoMatch(
        normLabel,
        item.normalizedLabel,
        line.normalizedOriginator,
        item.normalizedOriginator,
      );
      if (check.matched) {
        if (!bestCorroborated || check.distance < bestCorroborated.distance) {
          bestCorroborated = { item, distance: check.distance };
        }
      }
    }
    if (bestCorroborated) {
      return {
        line,
        action: 'typo_match',
        matchedItem: bestCorroborated.item,
        similarity: trigramSimilarity(normLabel, bestCorroborated.item.normalizedLabel),
        reason: `originator_corroborated_typo_dist_${bestCorroborated.distance}`,
      };
    }
  }

  // 5. Substantial label typo match (>= 3 words, >= 12 chars, ratio >= 0.72, word-level edit tolerance)
  let bestSubstantial: { item: CatalogItem; maxWordDist: number; ratio: number } | null = null;
  for (const item of catalog.items) {
    const check = checkSubstantialLabelTypoMatch(normLabel, item.normalizedLabel);
    if (check.matched) {
      if (
        !bestSubstantial ||
        check.maxWordDistance < bestSubstantial.maxWordDist ||
        (check.maxWordDistance === bestSubstantial.maxWordDist &&
          check.lengthRatio > bestSubstantial.ratio)
      ) {
        bestSubstantial = {
          item,
          maxWordDist: check.maxWordDistance,
          ratio: check.lengthRatio,
        };
      }
    }
  }
  if (bestSubstantial) {
    if (
      !line.normalizedOriginator ||
      checkStrictOriginatorMatch(
        line.normalizedOriginator,
        bestSubstantial.item.normalizedOriginator,
      )
    ) {
      return {
        line,
        action: 'typo_match',
        matchedItem: bestSubstantial.item,
        similarity: trigramSimilarity(normLabel, bestSubstantial.item.normalizedLabel),
        reason: 'substantial_label_typo_match',
      };
    }

    return {
      line,
      action: 'queue_stage_2m',
      matchedItem: bestSubstantial.item,
      candidates: [bestSubstantial.item],
      similarity: trigramSimilarity(normLabel, bestSubstantial.item.normalizedLabel),
      reason: 'substantial_typo_discrepant_originator',
    };
  }

  // 6. Length-aware trigram similarity match
  const candidates = searchCatalogCandidates(normLabel, catalog, 5);
  const topCandidate = candidates[0];
  if (topCandidate) {
    const simCheck = checkTitleSimilarity(normLabel, topCandidate.item.normalizedLabel);
    if (simCheck.compatible && topCandidate.similarity >= 0.65) {
      if (
        line.normalizedOriginator &&
        checkStrictOriginatorMatch(
          line.normalizedOriginator,
          topCandidate.item.normalizedOriginator,
        )
      ) {
        return {
          line,
          action: 'trigram_match',
          matchedItem: topCandidate.item,
          similarity: topCandidate.similarity,
          reason: 'high_trigram_verified_originator',
        };
      }

      if (!line.normalizedOriginator && topCandidate.similarity >= 0.8) {
        return {
          line,
          action: 'trigram_match',
          matchedItem: topCandidate.item,
          similarity: topCandidate.similarity,
          reason: 'high_trigram_confident_match',
        };
      }

      if (line.normalizedOriginator && isSubstantialLabel(normLabel)) {
        return {
          line,
          action: 'queue_stage_2m',
          matchedItem: topCandidate.item,
          candidates: [topCandidate.item],
          similarity: topCandidate.similarity,
          reason: 'high_trigram_discrepant_originator',
        };
      }
    }
  }

  // 7. No/low-confidence match -> Stage 2 external lookup
  return {
    line,
    action: 'queue_stage_2',
    candidates: candidates.map((c) => c.item),
    similarity: topCandidate?.similarity ?? 0,
    reason: 'no_high_confidence_local_match',
  };
}

export interface Stage2MOutcome {
  branch: 'catalog_corroborated' | 'ingested_corroborated' | 'uncorroborated';
  matchedItem?: CatalogItem;
  verifiedOriginator?: string;
}

/**
 * Stage 2M: Multi-source Label-Alone Consensus check.
 */
export async function runStage2MConsensus(
  line: ParsedInputLine,
  catalogCandidate: CatalogItem,
  providers: ExternalProviders,
  quota: QuotaState,
): Promise<Stage2MOutcome> {
  quota.restRequestsToday += 1;
  const records = await providers.queryRegistriesByLabelAlone(line.label);

  const corroboratesCatalog = records.some((rec) =>
    checkStrictOriginatorMatch(rec.originator, catalogCandidate.normalizedOriginator),
  );
  if (corroboratesCatalog) {
    return {
      branch: 'catalog_corroborated',
      matchedItem: catalogCandidate,
    };
  }

  const ingestedRecord = records.find((rec) =>
    checkStrictOriginatorMatch(rec.originator, line.normalizedOriginator),
  );
  if (ingestedRecord) {
    return {
      branch: 'ingested_corroborated',
      verifiedOriginator: ingestedRecord.originator,
    };
  }

  return { branch: 'uncorroborated' };
}

export interface Stage3DispatchInput {
  line: ParsedInputLine;
  originalTitle: string;
  originator: string | null;
}

export interface Stage3DispatchResult {
  resolvedItem?: CatalogItem;
  manualReview?: ManualReviewItem;
  webhookMode: 'verified' | 'self_healing_fallback';
  aliasAutoResolved: boolean;
  tierUsed?: WaterfallTier;
}

/**
 * Stage 3: Paced Waterfall, Self-Healing Webhook Fallback, and 23505 Collision Handler.
 */
export async function executeStage3Item(
  dispatch: Stage3DispatchInput,
  catalog: CatalogStore,
  providers: ExternalProviders,
  quota: QuotaState,
  simulation?: Stage3SimulationOptions,
): Promise<Stage3DispatchResult> {
  const thresholdMs = simulation?.webhookTimeoutThresholdMs ?? WEBHOOK_TIMEOUT_THRESHOLD_MS;
  const simulatedDelayMs = simulation?.simulatedWebhookDelayMs ?? 120;

  // Explicit webhook verification vs direct self-healing fallback when delay > 4500ms
  const webhookMode: 'verified' | 'self_healing_fallback' =
    simulatedDelayMs > thresholdMs ? 'self_healing_fallback' : 'verified';

  const resolution = await providers.runWaterfall(
    dispatch.originalTitle,
    dispatch.originator,
    catalog,
  );

  if (resolution.tierUsed === 'tier5_llm_inference') {
    quota.llmRequestsToday += 1;
  } else {
    quota.restRequestsToday += 1;
  }

  if (!resolution.resolved || !resolution.canonicalLabel || !resolution.canonicalOriginator) {
    return {
      webhookMode,
      aliasAutoResolved: false,
      tierUsed: resolution.tierUsed,
      manualReview: {
        lineNumber: dispatch.line.lineNumber,
        rawLine: dispatch.line.rawLine,
        originalTitle: dispatch.originalTitle,
        originator: dispatch.originator,
        reason: resolution.reason ?? 'unresolvable_in_waterfall',
        stage: 'stage3',
      },
    };
  }

  // Ensure sequence exists in working catalog if sequenceName/sequenceId was returned
  let targetSequenceId: string | null = resolution.sequenceId ?? null;
  if (!targetSequenceId && resolution.sequenceName) {
    const normSeqName = normalizeText(resolution.sequenceName);
    const existingSeq = catalog.sequences.find((s) => s.normalizedName === normSeqName);
    if (existingSeq) {
      targetSequenceId = existingSeq.id;
    } else {
      const newSeq: CatalogSequence = {
        id: `seq-dyn-${catalog.sequences.length + 1}`,
        name: resolution.sequenceName,
        normalizedName: normSeqName,
        originator: resolution.canonicalOriginator,
        normalizedOriginator: normalizeOriginator(resolution.canonicalOriginator) ?? 'unknown',
      };
      catalog.sequences.push(newSeq);
      targetSequenceId = newSeq.id;
    }
  }

  // Check for unique_sequence_ordinal (Postgres 23505) collision
  if (targetSequenceId !== null && resolution.ordinal !== null && resolution.ordinal !== undefined) {
    const existingOccupant = catalog.items.find(
      (item) => item.sequenceId === targetSequenceId && item.ordinal === resolution.ordinal,
    );

    if (existingOccupant) {
      const collision = handleUniqueConstraintCollision(
        existingOccupant,
        resolution.canonicalLabel,
      );
      if (collision.action === 'alias_resolved') {
        if (!existingOccupant.aliases) {
          existingOccupant.aliases = [];
        }
        if (!existingOccupant.aliases.includes(resolution.canonicalLabel)) {
          existingOccupant.aliases.push(resolution.canonicalLabel);
        }
        return {
          resolvedItem: existingOccupant,
          webhookMode,
          aliasAutoResolved: true,
          tierUsed: resolution.tierUsed,
        };
      }

      return {
        webhookMode,
        aliasAutoResolved: false,
        tierUsed: resolution.tierUsed,
        manualReview: {
          lineNumber: dispatch.line.lineNumber,
          rawLine: dispatch.line.rawLine,
          originalTitle: dispatch.originalTitle,
          originator: resolution.canonicalOriginator,
          reason: `postgres_23505_divergent_collision (similarity=${collision.similarity.toFixed(2)} vs "${existingOccupant.label}")`,
          stage: 'stage3',
        },
      };
    }
  }

  // Insert newly resolved item into working catalog
  const newItem: CatalogItem = {
    id: `item-dyn-${catalog.items.length + 1}`,
    label: resolution.canonicalLabel,
    normalizedLabel: normalizeText(resolution.canonicalLabel),
    originator: resolution.canonicalOriginator,
    normalizedOriginator: normalizeOriginator(resolution.canonicalOriginator) ?? 'unknown',
    sequenceId: targetSequenceId,
    ordinal: resolution.ordinal ?? null,
    isFractional:
      resolution.isFractional ??
      (resolution.ordinal !== null &&
        resolution.ordinal !== undefined &&
        !Number.isInteger(resolution.ordinal)),
  };
  catalog.items.push(newItem);

  return {
    resolvedItem: newItem,
    webhookMode,
    aliasAutoResolved: false,
    tierUsed: resolution.tierUsed,
  };
}

/**
 * Stage 4 Auto-Heal Sibling Backfill: discovers missing canonical siblings for sequences
 * exhibiting unpopulated ordinal gaps in the catalog and inserts them into the working catalog.
 */
export async function backfillSequenceGaps(
  matchedSequenceIds: string[],
  catalog: CatalogStore,
  providers: ExternalProviders,
): Promise<{ backfilledBySequence: Map<string, number>; totalBackfilled: number }> {
  const backfilledBySequence = new Map<string, number>();
  let totalBackfilled = 0;

  const uniqueSeqIds = Array.from(new Set(matchedSequenceIds));
  for (const seqId of uniqueSeqIds) {
    const seq = catalog.sequences.find((s) => s.id === seqId);
    if (!seq) continue;

    const existingItems = catalog.items.filter((item) => item.sequenceId === seqId);
    const existingOrdinals = existingItems
      .map((item) => item.ordinal)
      .filter((ord): ord is number => ord !== null);

    const integerOrdinals = existingOrdinals.filter((ord) => Number.isInteger(ord)).sort((a, b) => a - b);
    let hasCatalogGap = false;

    if (seq.totalExpectedOrdinals && integerOrdinals.length < seq.totalExpectedOrdinals) {
      hasCatalogGap = true;
    } else if (integerOrdinals.length >= 2) {
      const minOrd = integerOrdinals[0]!;
      const maxOrd = integerOrdinals[integerOrdinals.length - 1]!;
      if (minOrd > 1) {
        hasCatalogGap = true;
      } else {
        for (let expected = 1; expected <= maxOrd; expected += 1) {
          if (!integerOrdinals.includes(expected)) {
            hasCatalogGap = true;
            break;
          }
        }
      }
    }

    if (!hasCatalogGap) {
      continue;
    }

    const siblings = await providers.fetchMissingSiblings(seq, existingOrdinals);
    let addedForSeq = 0;
    for (const sib of siblings) {
      const alreadyExists = catalog.items.some(
        (item) => item.sequenceId === sib.sequenceId && item.ordinal === sib.ordinal,
      );
      if (alreadyExists) {
        continue;
      }
      catalog.items.push({
        id: sib.id,
        label: sib.label,
        normalizedLabel: normalizeText(sib.label),
        originator: sib.originator,
        normalizedOriginator: normalizeOriginator(sib.originator) ?? seq.normalizedOriginator,
        sequenceId: sib.sequenceId,
        ordinal: sib.ordinal,
        isFractional: sib.isFractional ?? !Number.isInteger(sib.ordinal),
      });
      addedForSeq += 1;
      totalBackfilled += 1;
    }

    if (addedForSeq > 0) {
      backfilledBySequence.set(seqId, addedForSeq);
    }
  }

  return { backfilledBySequence, totalBackfilled };
}

function isFractionalItem(item: CatalogItem): boolean {
  if (item.isFractional) {
    return true;
  }
  return item.ordinal !== null && !Number.isInteger(item.ordinal);
}

/**
 * Stage 4: Builds the Sequential Gap Analysis Report with optional fractional release filtering.
 */
export function buildGapReport(
  resolvedItems: CatalogItem[],
  manualReviewItems: ManualReviewItem[],
  catalog: CatalogStore,
  options?: {
    includeFractional?: boolean;
    backfilledBySequence?: Map<string, number>;
    totalBackfilledSiblings?: number;
  },
): GapReport {
  const includeFractional = options?.includeFractional ?? true;
  const backfilledBySequence = options?.backfilledBySequence ?? new Map<string, number>();

  const ownedById = new Map<string, CatalogItem>();
  for (const item of resolvedItems) {
    ownedById.set(item.id, item);
  }

  const standaloneAssets: CatalogItem[] = [];
  const matchedSequenceIds = new Set<string>();

  for (const item of ownedById.values()) {
    if (!item.sequenceId) {
      standaloneAssets.push(item);
    } else {
      matchedSequenceIds.add(item.sequenceId);
    }
  }

  standaloneAssets.sort((a, b) => a.label.localeCompare(b.label));

  const sequencesWithGaps: SequenceGapEntry[] = [];
  const completeSequences: SequenceGapEntry[] = [];

  for (const seqId of matchedSequenceIds) {
    const seq = catalog.sequences.find((s) => s.id === seqId);
    if (!seq) continue;

    const allCanonical = catalog.items
      .filter((item) => item.sequenceId === seqId)
      .filter((item) => includeFractional || !isFractionalItem(item))
      .sort((a, b) => (a.ordinal ?? 0) - (b.ordinal ?? 0));

    const ownedItems: CatalogItem[] = [];
    const missingItems: CatalogItem[] = [];

    for (const canonical of allCanonical) {
      if (ownedById.has(canonical.id)) {
        ownedItems.push(canonical);
      } else {
        missingItems.push(canonical);
      }
    }

    // If fractional filter excluded the only owned item(s) and none remain, skip empty entry
    if (allCanonical.length === 0) {
      continue;
    }

    const entry: SequenceGapEntry = {
      sequence: seq,
      ownedItems,
      missingItems,
      totalCanonical: allCanonical.length,
      backfilledCount: backfilledBySequence.get(seqId) ?? 0,
    };

    if (missingItems.length > 0) {
      sequencesWithGaps.push(entry);
    } else {
      completeSequences.push(entry);
    }
  }

  sequencesWithGaps.sort((a, b) => a.sequence.name.localeCompare(b.sequence.name));
  completeSequences.sort((a, b) => a.sequence.name.localeCompare(b.sequence.name));

  return {
    sequencesWithGaps,
    completeSequences,
    standaloneAssets,
    manualReviewItems: [...manualReviewItems],
    includeFractional,
    totalBackfilledSiblings: options?.totalBackfilledSiblings ?? 0,
  };
}

function emptyTelemetry(totalInputLines: number, maintenanceModeTripped: boolean): TelemetryMetrics {
  return {
    totalDurationMs: 0,
    clarificationWaitMs: 0,
    stage1DurationMs: 0,
    stage2DurationMs: 0,
    stage3DurationMs: 0,
    stage4DurationMs: 0,
    totalInputLines,
    skippedPureSequences: 0,
    stage1Hits: 0,
    stage1HitRate: 0,
    stage2Lookups: 0,
    stage2mConsensusCatalog: 0,
    stage2mConsensusIngested: 0,
    stage2mAmbiguous: 0,
    stage3Dispatches: 0,
    webhookVerifiedCount: 0,
    webhookFallbackCount: 0,
    aliasAutoResolutions: 0,
    manualReviewCount: 0,
    backfilledSiblingsCount: 0,
    maintenanceModeTripped,
  };
}

/**
 * Executes the full 4-stage resolution pipeline end-to-end.
 */
export async function runResolutionPipeline(
  rawPayload: string,
  baseCatalog: CatalogStore,
  providers: ExternalProviders,
  options?: PipelineOptions,
): Promise<PipelineResult> {
  const now = options?.now ?? (() => Date.now());
  const emitProgress = (phaseIndex: number, percent: number): void => {
    const phaseLabel = PIPELINE_PHASES[phaseIndex] ?? PIPELINE_PHASES[0];
    options?.onProgress?.({ phaseIndex, phaseLabel, percent });
  };

  const pipelineStart = now();
  const workingCatalog = cloneCatalog(baseCatalog);
  const quotaState = createQuotaState(options?.simulation?.quotaState);

  emitProgress(0, 5);
  const { lines } = parsePayload(rawPayload);

  // Pre-flight quota circuit breaker check
  const preflightQuota = evaluateQuotaCircuitBreaker(quotaState);
  if (preflightQuota.tripped || quotaState.maintenanceMode) {
    const telemetry = emptyTelemetry(lines.length, true);
    telemetry.totalDurationMs = Math.max(0, now() - pipelineStart);
    return {
      status: 'maintenance_mode',
      maintenanceReason:
        quotaState.maintenanceReason ??
        'Daily upstream quota circuit breaker tripped. System is in Maintenance Mode.',
      quotaState,
      resolvedItems: [],
      manualReviewItems: [],
      clarificationRequests: [],
      gapReport: buildGapReport([], [], workingCatalog, {
        includeFractional: options?.includeFractional ?? true,
      }),
      telemetry,
      workingCatalog,
    };
  }

  const resolvedItems: CatalogItem[] = [];
  const manualReviewItems: ManualReviewItem[] = [];
  const clarificationRequests: ClarificationRequest[] = [];
  const stage2Queue: ParsedInputLine[] = [];
  const stage2MQueue: Array<{ line: ParsedInputLine; candidate: CatalogItem }> = [];
  const stage3Queue: Stage3DispatchInput[] = [];

  // --- STAGE 1: Local Database Smart Match ---
  emitProgress(1, 20);
  const s1Start = now();
  let skippedPureSequences = 0;
  let stage1Hits = 0;

  for (const line of lines) {
    const outcome = evaluateStage1Item(line, workingCatalog);
    switch (outcome.action) {
      case 'skip_pure_sequence':
        skippedPureSequences += 1;
        break;
      case 'exact_match':
      case 'trigram_match':
      case 'typo_match':
        if (outcome.matchedItem) {
          resolvedItems.push(outcome.matchedItem);
          stage1Hits += 1;
        }
        break;
      case 'queue_stage_2m':
        if (outcome.matchedItem) {
          stage2MQueue.push({ line, candidate: outcome.matchedItem });
        } else {
          stage2Queue.push(line);
        }
        break;
      case 'queue_clarification': {
        const candidates = outcome.candidates ?? [];
        const uniqueOriginators = Array.from(new Set(candidates.map((c) => c.originator)));
        clarificationRequests.push({
          id: `clarify-line-${line.lineNumber}`,
          line,
          reason: 'homonym_collision',
          candidateOriginators: uniqueOriginators,
          candidateItems: candidates,
        });
        break;
      }
      case 'queue_stage_2':
        stage2Queue.push(line);
        break;
    }
  }
  const stage1DurationMs = Math.max(0, now() - s1Start);

  // --- STAGE 2 & STAGE 2M: External Verification & 2-Source Consensus ---
  emitProgress(2, 50);
  const s2Start = now();
  let stage2Lookups = 0;
  let stage2mConsensusCatalog = 0;
  let stage2mConsensusIngested = 0;
  let stage2mAmbiguous = 0;

  // Stage 2M Consensus
  for (const entry of stage2MQueue) {
    const breaker = evaluateQuotaCircuitBreaker(quotaState);
    if (breaker.tripped) {
      const telemetry = emptyTelemetry(lines.length, true);
      telemetry.stage1DurationMs = stage1DurationMs;
      telemetry.totalDurationMs = Math.max(0, now() - pipelineStart);
      return {
        status: 'maintenance_mode',
        maintenanceReason: breaker.reason,
        quotaState,
        resolvedItems,
        manualReviewItems,
        clarificationRequests,
        gapReport: buildGapReport(resolvedItems, manualReviewItems, workingCatalog, {
          includeFractional: options?.includeFractional ?? true,
        }),
        telemetry,
        workingCatalog,
      };
    }

    const consensus = await runStage2MConsensus(
      entry.line,
      entry.candidate,
      providers,
      quotaState,
    );
    if (consensus.branch === 'catalog_corroborated' && consensus.matchedItem) {
      resolvedItems.push(consensus.matchedItem);
      stage2mConsensusCatalog += 1;
    } else if (consensus.branch === 'ingested_corroborated') {
      stage2mConsensusIngested += 1;
      stage3Queue.push({
        line: entry.line,
        originalTitle: entry.line.originalTitle,
        originator: consensus.verifiedOriginator ?? entry.line.originator,
      });
    } else {
      stage2mAmbiguous += 1;
      const originators = Array.from(
        new Set(
          [entry.candidate.originator, entry.line.originator].filter(
            (v): v is string => typeof v === 'string' && v.length > 0,
          ),
        ),
      );
      clarificationRequests.push({
        id: `clarify-2m-line-${entry.line.lineNumber}`,
        line: entry.line,
        reason: 'uncorroborated_consensus',
        candidateOriginators: originators,
        candidateItems: [entry.candidate],
      });
    }
  }

  // Stage 2 Deep Entity Lookup
  for (const line of stage2Queue) {
    const breaker = evaluateQuotaCircuitBreaker(quotaState);
    if (breaker.tripped) {
      const telemetry = emptyTelemetry(lines.length, true);
      telemetry.stage1DurationMs = stage1DurationMs;
      telemetry.totalDurationMs = Math.max(0, now() - pipelineStart);
      return {
        status: 'maintenance_mode',
        maintenanceReason: breaker.reason,
        quotaState,
        resolvedItems,
        manualReviewItems,
        clarificationRequests,
        gapReport: buildGapReport(resolvedItems, manualReviewItems, workingCatalog, {
          includeFractional: options?.includeFractional ?? true,
        }),
        telemetry,
        workingCatalog,
      };
    }

    stage2Lookups += 1;
    quotaState.restRequestsToday += 1;
    const lookup = await providers.lookupPrimaryAndFallback(line);

    if (!lookup.found || lookup.isUnrecognizableNoise || !lookup.canonicalLabel) {
      manualReviewItems.push({
        lineNumber: line.lineNumber,
        rawLine: line.rawLine,
        originalTitle: line.originalTitle,
        originator: line.originator,
        reason: lookup.isUnrecognizableNoise
          ? 'unrecognizable_noise_or_corrupted_payload'
          : 'unverifiable_payload_string',
        stage: 'stage2',
      });
      continue;
    }

    // Pass 2 Database Cross-Reference
    const normCanonical = normalizeText(lookup.canonicalLabel);
    const normCanonicalOrig = normalizeOriginator(lookup.canonicalOriginator);
    const pass2Match = workingCatalog.items.find(
      (item) =>
        item.normalizedLabel === normCanonical &&
        (!normCanonicalOrig ||
          checkStrictOriginatorMatch(normCanonicalOrig, item.normalizedOriginator)),
    );

    if (pass2Match) {
      resolvedItems.push(pass2Match);
    } else {
      stage3Queue.push({
        line,
        originalTitle: line.originalTitle,
        originator: lookup.canonicalOriginator ?? line.originator,
      });
    }
  }
  const stage2DurationMs = Math.max(0, now() - s2Start);

  // --- Interactive Clarification Resolution (if any homonyms or ambiguous 2M items exist) ---
  let clarificationWaitMs = 0;
  if (clarificationRequests.length > 0 && options?.resolveClarifications) {
    const clarifyWaitStart = now();
    const decisions = await options.resolveClarifications(clarificationRequests);
    clarificationWaitMs = Math.max(0, now() - clarifyWaitStart);
    const decisionById = new Map<string, ClarificationDecision>();
    for (const dec of decisions) {
      decisionById.set(dec.requestId, dec);
    }

    for (const req of clarificationRequests) {
      const dec = decisionById.get(req.id);
      if (!dec || dec.action === 'bypass_to_admin') {
        manualReviewItems.push({
          lineNumber: req.line.lineNumber,
          rawLine: req.line.rawLine,
          originalTitle: req.line.originalTitle,
          originator: req.line.originator,
          reason: 'clarification_bypassed_to_admin',
          stage: 'clarification_bypass',
        });
        continue;
      }

      const selectedOrig = dec.selectedOriginator;
      const matchedCandidate = req.candidateItems.find((item) =>
        checkStrictOriginatorMatch(selectedOrig, item.normalizedOriginator),
      );
      if (matchedCandidate) {
        resolvedItems.push(matchedCandidate);
      } else {
        stage3Queue.push({
          line: req.line,
          originalTitle: req.line.originalTitle,
          originator: selectedOrig ?? req.line.originator,
        });
      }
    }
  } else if (clarificationRequests.length > 0) {
    // Non-interactive fallback: route unresolved clarifications cleanly to manual review
    for (const req of clarificationRequests) {
      manualReviewItems.push({
        lineNumber: req.line.lineNumber,
        rawLine: req.line.rawLine,
        originalTitle: req.line.originalTitle,
        originator: req.line.originator,
        reason: 'clarification_required_no_handler',
        stage: 'clarification_bypass',
      });
    }
  }

  // --- STAGE 3: Paced Waterfall & Self-Healing Webhooks ---
  emitProgress(3, 75);
  const s3Start = now();
  let stage3Dispatches = 0;
  let webhookVerifiedCount = 0;
  let webhookFallbackCount = 0;
  let aliasAutoResolutions = 0;

  for (const dispatch of stage3Queue) {
    const breaker = evaluateQuotaCircuitBreaker(quotaState);
    if (breaker.tripped) {
      const telemetry = emptyTelemetry(lines.length, true);
      telemetry.stage1DurationMs = stage1DurationMs;
      telemetry.stage2DurationMs = stage2DurationMs;
      telemetry.stage3DurationMs = Math.max(0, now() - s3Start);
      telemetry.clarificationWaitMs = clarificationWaitMs;
      telemetry.totalDurationMs = Math.max(0, now() - pipelineStart - clarificationWaitMs);
      return {
        status: 'maintenance_mode',
        maintenanceReason: breaker.reason,
        quotaState,
        resolvedItems,
        manualReviewItems,
        clarificationRequests,
        gapReport: buildGapReport(resolvedItems, manualReviewItems, workingCatalog, {
          includeFractional: options?.includeFractional ?? true,
        }),
        telemetry,
        workingCatalog,
      };
    }

    stage3Dispatches += 1;
    const result = await executeStage3Item(
      dispatch,
      workingCatalog,
      providers,
      quotaState,
      options?.simulation,
    );

    if (result.webhookMode === 'self_healing_fallback') {
      webhookFallbackCount += 1;
    } else {
      webhookVerifiedCount += 1;
    }

    if (result.aliasAutoResolved) {
      aliasAutoResolutions += 1;
    }

    if (result.resolvedItem) {
      resolvedItems.push(result.resolvedItem);
    } else if (result.manualReview) {
      manualReviewItems.push(result.manualReview);
    }
  }
  const stage3DurationMs = Math.max(0, now() - s3Start);

  // --- STAGE 4: Sequential Gap Engine & Auto-Heal Sibling Backfill ---
  emitProgress(4, 92);
  const s4Start = now();
  const matchedSequenceIds = resolvedItems
    .map((item) => item.sequenceId)
    .filter((id): id is string => id !== null);

  const { backfilledBySequence, totalBackfilled } = await backfillSequenceGaps(
    matchedSequenceIds,
    workingCatalog,
    providers,
  );

  const gapReport = buildGapReport(resolvedItems, manualReviewItems, workingCatalog, {
    includeFractional: options?.includeFractional ?? true,
    backfilledBySequence,
    totalBackfilledSiblings: totalBackfilled,
  });

  const stage4DurationMs = Math.max(0, now() - s4Start);
  const totalDurationMs = Math.max(0, now() - pipelineStart - clarificationWaitMs);

  const effectiveEvaluated = Math.max(1, lines.length - skippedPureSequences);
  const telemetry: TelemetryMetrics = {
    totalDurationMs,
    clarificationWaitMs,
    stage1DurationMs,
    stage2DurationMs,
    stage3DurationMs,
    stage4DurationMs,
    totalInputLines: lines.length,
    skippedPureSequences,
    stage1Hits,
    stage1HitRate: stage1Hits / effectiveEvaluated,
    stage2Lookups,
    stage2mConsensusCatalog,
    stage2mConsensusIngested,
    stage2mAmbiguous,
    stage3Dispatches,
    webhookVerifiedCount,
    webhookFallbackCount,
    aliasAutoResolutions,
    manualReviewCount: manualReviewItems.length,
    backfilledSiblingsCount: totalBackfilled,
    maintenanceModeTripped: quotaState.maintenanceMode,
  };

  emitProgress(4, 100);

  return {
    status: 'completed',
    quotaState,
    resolvedItems,
    manualReviewItems,
    clarificationRequests,
    gapReport,
    telemetry,
    workingCatalog,
  };
}
