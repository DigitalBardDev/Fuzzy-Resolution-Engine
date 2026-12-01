/**
 * Core data contracts for the 4-stage metadata resolution engine.
 * Zero Node-only or browser-only dependencies.
 */

export const MAX_PAYLOAD_BYTES = 512 * 1024;
export const MAX_PAYLOAD_LINES = 500;
export const MAX_FIELD_LENGTH = 300;
export const TELEMETRY_DELTA_MIN = 0;
export const TELEMETRY_DELTA_MAX = 10;

export const WEBHOOK_TIMEOUT_THRESHOLD_MS = 4500;
export const ALIAS_SIMILARITY_THRESHOLD = 0.65;
export const DEFAULT_LLM_DAILY_LIMIT = 5000;
export const DEFAULT_REST_DAILY_LIMIT = 1000;
export const QUOTA_CIRCUIT_BREAKER_RATIO = 0.95;

export interface WebhookPayload {
  record: Record<string, unknown>;
  old_record: Record<string, unknown> | null;
  type: 'INSERT' | 'UPDATE' | 'DELETE';
  schema: string;
  table: string;
}

export interface ResolutionResponse {
  success: boolean;
  resolved_entity_id?: string;
  confidence_score: number;
  timestamp: string;
  error_message?: string;
}

export interface CatalogSequence {
  id: string;
  name: string;
  normalizedName: string;
  originator: string;
  normalizedOriginator: string;
  totalExpectedOrdinals?: number;
}

export interface CatalogItem {
  id: string;
  label: string;
  normalizedLabel: string;
  originator: string;
  normalizedOriginator: string;
  sequenceId: string | null;
  ordinal: number | null;
  isFractional?: boolean;
  isFoundationalRoot?: boolean;
  aliases?: string[];
}

export interface CatalogStore {
  sequences: CatalogSequence[];
  items: CatalogItem[];
}

export interface ParsedInputLine {
  lineNumber: number;
  rawLine: string;
  originalTitle: string;
  label: string;
  normalizedLabel: string;
  originator: string | null;
  normalizedOriginator: string | null;
  sequenceHint: string | null;
  ordinalHint: number | null;
  notes: string;
}

export interface PayloadValidationResult {
  valid: boolean;
  errors: string[];
  byteSize: number;
  lineCount: number;
}

export type Stage1Action =
  | 'skip_pure_sequence'
  | 'exact_match'
  | 'trigram_match'
  | 'typo_match'
  | 'queue_stage_2m'
  | 'queue_clarification'
  | 'queue_stage_2';

export interface Stage1Outcome {
  line: ParsedInputLine;
  action: Stage1Action;
  matchedItem?: CatalogItem;
  candidates?: CatalogItem[];
  similarity?: number;
  reason: string;
}

export interface ClarificationRequest {
  id: string;
  line: ParsedInputLine;
  reason: 'homonym_collision' | 'uncorroborated_consensus';
  candidateOriginators: string[];
  candidateItems: CatalogItem[];
}

export interface ClarificationDecision {
  requestId: string;
  action: 'select_originator' | 'bypass_to_admin';
  selectedOriginator?: string;
}

export interface ManualReviewItem {
  lineNumber: number;
  rawLine: string;
  originalTitle: string;
  originator: string | null;
  reason: string;
  stage: 'stage2' | 'stage3' | 'clarification_bypass';
}

export type WaterfallTier =
  | 'tier1_semantic_graph'
  | 'tier2_primary_rest'
  | 'tier3_secondary_registry'
  | 'tier4_schema_scraper'
  | 'tier5_llm_inference';

export interface ExternalLookupResult {
  found: boolean;
  canonicalLabel?: string;
  canonicalOriginator?: string;
  sequenceName?: string | null;
  ordinal?: number | null;
  isFractional?: boolean;
  isUnrecognizableNoise?: boolean;
}

export interface ExternalRegistryRecord {
  label: string;
  originator: string;
  sequenceName?: string | null;
  ordinal?: number | null;
  source: string;
}

export interface WaterfallResolution {
  resolved: boolean;
  tierUsed?: WaterfallTier;
  canonicalLabel?: string;
  canonicalOriginator?: string;
  sequenceId?: string | null;
  sequenceName?: string | null;
  ordinal?: number | null;
  isFractional?: boolean;
  reason?: string;
}

export interface BackfillSibling {
  id: string;
  label: string;
  originator: string;
  sequenceId: string;
  ordinal: number;
  isFractional?: boolean;
}

export interface ExternalProviders {
  lookupPrimaryAndFallback(line: ParsedInputLine): Promise<ExternalLookupResult>;
  queryRegistriesByLabelAlone(label: string): Promise<ExternalRegistryRecord[]>;
  runWaterfall(
    originalTitle: string,
    originator: string | null,
    catalog: CatalogStore,
  ): Promise<WaterfallResolution>;
  fetchMissingSiblings(
    sequence: CatalogSequence,
    existingOrdinals: number[],
  ): Promise<BackfillSibling[]>;
}

export interface QuotaState {
  llmRequestsToday: number;
  llmDailyLimit: number;
  restRequestsToday: number;
  restDailyLimit: number;
  maintenanceMode: boolean;
  maintenanceReason?: string;
}

export interface QuotaCheckResult {
  tripped: boolean;
  maintenanceMode: boolean;
  llmRatio: number;
  restRatio: number;
  reason?: string;
}

export interface CollisionResolution {
  action: 'alias_resolved' | 'manual_review';
  similarity: number;
  existingItem: CatalogItem;
  incomingLabel: string;
}

export interface Stage3SimulationOptions {
  simulatedWebhookDelayMs?: number;
  webhookTimeoutThresholdMs?: number;
  quotaState?: Partial<QuotaState>;
}

export interface SequenceGapEntry {
  sequence: CatalogSequence;
  ownedItems: CatalogItem[];
  missingItems: CatalogItem[];
  totalCanonical: number;
  backfilledCount: number;
}

export interface GapReport {
  sequencesWithGaps: SequenceGapEntry[];
  completeSequences: SequenceGapEntry[];
  standaloneAssets: CatalogItem[];
  manualReviewItems: ManualReviewItem[];
  includeFractional: boolean;
  totalBackfilledSiblings: number;
}

export interface TelemetryMetrics {
  totalDurationMs: number;
  clarificationWaitMs: number;
  stage1DurationMs: number;
  stage2DurationMs: number;
  stage3DurationMs: number;
  stage4DurationMs: number;
  totalInputLines: number;
  skippedPureSequences: number;
  stage1Hits: number;
  stage1HitRate: number;
  stage2Lookups: number;
  stage2mConsensusCatalog: number;
  stage2mConsensusIngested: number;
  stage2mAmbiguous: number;
  stage3Dispatches: number;
  webhookVerifiedCount: number;
  webhookFallbackCount: number;
  aliasAutoResolutions: number;
  manualReviewCount: number;
  backfilledSiblingsCount: number;
  maintenanceModeTripped: boolean;
}

export const PIPELINE_PHASES = [
  'Scanning Ingested Data Stream...',
  'Matching Entities & Originators...',
  'Deep-Checking Uncommon Entities & Variants...',
  'Mapping Hierarchical Sequence Continuity...',
  'Assembling Sequential Gap Analysis Report...',
] as const;

export type PipelinePhaseLabel = (typeof PIPELINE_PHASES)[number];

export interface ProgressEvent {
  phaseIndex: number;
  phaseLabel: PipelinePhaseLabel;
  percent: number;
}

export interface PipelineOptions {
  includeFractional?: boolean;
  simulation?: Stage3SimulationOptions;
  onProgress?: (event: ProgressEvent) => void;
  resolveClarifications?: (
    requests: ClarificationRequest[],
  ) => Promise<ClarificationDecision[]>;
  now?: () => number;
}

export interface PipelineResult {
  status: 'completed' | 'maintenance_mode';
  maintenanceReason?: string;
  quotaState: QuotaState;
  resolvedItems: CatalogItem[];
  manualReviewItems: ManualReviewItem[];
  clarificationRequests: ClarificationRequest[];
  gapReport: GapReport;
  telemetry: TelemetryMetrics;
  workingCatalog: CatalogStore;
}
