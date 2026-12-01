import type {
  ClarificationDecision,
  ClarificationRequest,
  GapReport,
  SequenceGapEntry,
  TelemetryMetrics,
} from '../engine/types.js';
import { PIPELINE_PHASES } from '../engine/types.js';

function createEl<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  textContent?: string,
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (textContent !== undefined) el.textContent = textContent;
  return el;
}

export function renderProgressPhases(
  listEl: HTMLElement,
  activePhaseIndex: number,
  completedAll: boolean,
): void {
  listEl.innerHTML = '';
  PIPELINE_PHASES.forEach((label, idx) => {
    const li = createEl('li', 'phase-step', `${idx + 1}. ${label}`);
    if (completedAll || idx < activePhaseIndex) {
      li.classList.add('done');
    } else if (idx === activePhaseIndex) {
      li.classList.add('active');
    }
    listEl.appendChild(li);
  });
}

function renderSequenceCard(entry: SequenceGapEntry): HTMLElement {
  const card = createEl('article', 'sequence-card');
  const head = createEl('div', 'sequence-card-head');

  const titleWrap = createEl('div');
  titleWrap.appendChild(createEl('span', 'sequence-title', entry.sequence.name));
  titleWrap.appendChild(createEl('span', 'sequence-vendor', ` — ${entry.sequence.originator}`));
  head.appendChild(titleWrap);

  const metaWrap = createEl('div', 'summary-actions');
  metaWrap.appendChild(
    createEl(
      'span',
      'badge badge-neutral',
      `${entry.ownedItems.length} / ${entry.totalCanonical} owned`,
    ),
  );
  if (entry.backfilledCount > 0) {
    metaWrap.appendChild(
      createEl(
        'span',
        'badge badge-info',
        `+${entry.backfilledCount} Auto-Healed Sibling${entry.backfilledCount > 1 ? 's' : ''}`,
      ),
    );
  }
  head.appendChild(metaWrap);
  card.appendChild(head);

  const chips = createEl('div', 'ordinal-chips');
  const ownedIds = new Set(entry.ownedItems.map((i) => i.id));
  const combined = [...entry.ownedItems, ...entry.missingItems].sort(
    (a, b) => (a.ordinal ?? 0) - (b.ordinal ?? 0),
  );

  for (const item of combined) {
    const isOwned = ownedIds.has(item.id);
    const ordLabel = item.ordinal !== null ? `#${item.ordinal}` : '#?';
    const prefix = isOwned ? '✓' : 'Missing';
    const chip = createEl(
      'span',
      `ordinal-chip ${isOwned ? 'chip-owned' : 'chip-missing'}`,
      `${prefix} ${ordLabel} ${item.label}`,
    );
    chips.appendChild(chip);
  }

  card.appendChild(chips);
  return card;
}

export function renderGapReport(
  report: GapReport,
  elements: {
    metricsEl: HTMLElement;
    gapsEl: HTMLElement;
    completeEl: HTMLElement;
    standaloneEl: HTMLElement;
    reviewEl: HTMLElement;
    countGapsEl: HTMLElement;
    countCompleteEl: HTMLElement;
    countStandaloneEl: HTMLElement;
    countReviewEl: HTMLElement;
    backfillIndicatorEl: HTMLElement;
  },
): void {
  const totalMissingItems = report.sequencesWithGaps.reduce(
    (sum, s) => sum + s.missingItems.length,
    0,
  );

  // Backfill indicator
  if (report.totalBackfilledSiblings > 0) {
    elements.backfillIndicatorEl.textContent = `Auto-Heal Sibling Backfill: +${report.totalBackfilledSiblings} discovered`;
    elements.backfillIndicatorEl.classList.remove('hidden');
  } else {
    elements.backfillIndicatorEl.classList.add('hidden');
  }

  // Metric summary tiles
  elements.metricsEl.innerHTML = '';
  const metrics = [
    { label: 'Sequences with Gaps', value: String(report.sequencesWithGaps.length) },
    { label: 'Missing Canonical Items', value: String(totalMissingItems) },
    { label: 'Complete Chains', value: String(report.completeSequences.length) },
    { label: 'Standalone Assets', value: String(report.standaloneAssets.length) },
    { label: 'Manual Review Queue', value: String(report.manualReviewItems.length) },
  ];
  for (const m of metrics) {
    const tile = createEl('div', 'metric-tile');
    tile.appendChild(createEl('span', 'metric-value', m.value));
    tile.appendChild(createEl('span', 'metric-label', m.label));
    elements.metricsEl.appendChild(tile);
  }

  // Counts
  elements.countGapsEl.textContent = String(report.sequencesWithGaps.length);
  elements.countCompleteEl.textContent = String(report.completeSequences.length);
  elements.countStandaloneEl.textContent = String(report.standaloneAssets.length);
  elements.countReviewEl.textContent = String(report.manualReviewItems.length);

  // Sequences with Missing Items
  elements.gapsEl.innerHTML = '';
  if (report.sequencesWithGaps.length === 0) {
    elements.gapsEl.appendChild(
      createEl('p', 'empty-state', 'No ordinal gaps detected across matched sequences.'),
    );
  } else {
    for (const entry of report.sequencesWithGaps) {
      elements.gapsEl.appendChild(renderSequenceCard(entry));
    }
  }

  // Complete Relational Chains
  elements.completeEl.innerHTML = '';
  if (report.completeSequences.length === 0) {
    elements.completeEl.appendChild(
      createEl('p', 'empty-state', 'No 100% complete sequences matched in this payload.'),
    );
  } else {
    for (const entry of report.completeSequences) {
      elements.completeEl.appendChild(renderSequenceCard(entry));
    }
  }

  // Standalone Assets
  elements.standaloneEl.innerHTML = '';
  if (report.standaloneAssets.length === 0) {
    elements.standaloneEl.appendChild(
      createEl('p', 'empty-state', 'No standalone hardware utilities matched.'),
    );
  } else {
    for (const asset of report.standaloneAssets) {
      elements.standaloneEl.appendChild(
        createEl(
          'span',
          'ordinal-chip chip-standalone',
          `${asset.label} (${asset.originator})`,
        ),
      );
    }
  }

  // Manual Review Items
  elements.reviewEl.innerHTML = '';
  if (report.manualReviewItems.length === 0) {
    elements.reviewEl.appendChild(
      createEl('p', 'empty-state', 'Zero items routed to administrative review.'),
    );
  } else {
    for (const item of report.manualReviewItems) {
      const row = createEl('div', 'review-row');
      row.appendChild(
        createEl('span', 'review-raw', `L${item.lineNumber}: ${item.originalTitle}`),
      );
      row.appendChild(
        createEl('span', 'review-reason', `[${item.stage}] ${item.reason}`),
      );
      elements.reviewEl.appendChild(row);
    }
  }
}

export function renderTelemetry(gridEl: HTMLElement, telemetry: TelemetryMetrics): void {
  gridEl.innerHTML = '';
  const stats = [
    { label: 'Active Engine Latency', value: `${telemetry.totalDurationMs.toFixed(1)} ms` },
    { label: 'Clarification Modal Wait', value: `${telemetry.clarificationWaitMs.toFixed(1)} ms` },
    { label: 'Stage 1 Hit Rate', value: `${(telemetry.stage1HitRate * 100).toFixed(1)}% (${telemetry.stage1Hits})` },
    { label: 'Stage 1 / Stage 2 Time', value: `${telemetry.stage1DurationMs.toFixed(1)}ms / ${telemetry.stage2DurationMs.toFixed(1)}ms` },
    { label: 'Stage 3 / Stage 4 Time', value: `${telemetry.stage3DurationMs.toFixed(1)}ms / ${telemetry.stage4DurationMs.toFixed(1)}ms` },
    { label: 'Pure Sequences Skipped', value: String(telemetry.skippedPureSequences) },
    {
      label: 'Stage 2M Consensus (Cat / Ing / Amb)',
      value: `${telemetry.stage2mConsensusCatalog} / ${telemetry.stage2mConsensusIngested} / ${telemetry.stage2mAmbiguous}`,
    },
    { label: 'Stage 2 External Lookups', value: String(telemetry.stage2Lookups) },
    { label: 'Stage 3 Waterfall Dispatches', value: String(telemetry.stage3Dispatches) },
    { label: 'Webhook Verified', value: String(telemetry.webhookVerifiedCount) },
    { label: 'Self-Healing Fallbacks (>4.5s)', value: String(telemetry.webhookFallbackCount) },
    { label: '23505 Alias Auto-Resolutions', value: String(telemetry.aliasAutoResolutions) },
    { label: 'Auto-Heal Siblings Backfilled', value: String(telemetry.backfilledSiblingsCount) },
  ];

  for (const stat of stats) {
    const box = createEl('div', 'telemetry-stat');
    box.appendChild(createEl('span', 'telemetry-stat-label', stat.label));
    box.appendChild(createEl('span', 'telemetry-stat-value', stat.value));
    gridEl.appendChild(box);
  }
}

export function promptClarificationModal(
  requests: ClarificationRequest[],
  elements: {
    modalEl: HTMLElement;
    listEl: HTMLElement;
    applyBtn: HTMLButtonElement;
    bypassBtn: HTMLButtonElement;
  },
): Promise<ClarificationDecision[]> {
  return new Promise((resolve) => {
    const selectedByRequest = new Map<string, string>();
    elements.listEl.innerHTML = '';

    for (const req of requests) {
      const defaultOrig = req.candidateOriginators[0];
      if (defaultOrig) {
        selectedByRequest.set(req.id, defaultOrig);
      }

      const itemCard = createEl('div', 'clarification-item');
      itemCard.appendChild(
        createEl('div', 'clarification-item-label', `Line ${req.line.lineNumber}: ${req.line.label}`),
      );
      const reasonText =
        req.reason === 'homonym_collision'
          ? 'Cross-vendor homonym collision — select the intended originator:'
          : 'Stage 2M consensus uncorroborated — select the canonical originator:';
      itemCard.appendChild(createEl('div', 'clarification-item-meta', reasonText));

      const pillGroup = createEl('div', 'vendor-pill-group');
      req.candidateOriginators.forEach((originator, idx) => {
        const pill = createEl(
          'button',
          `vendor-pill${idx === 0 ? ' selected' : ''}`,
          originator,
        );
        pill.type = 'button';
        pill.addEventListener('click', () => {
          selectedByRequest.set(req.id, originator);
          pillGroup.querySelectorAll('.vendor-pill').forEach((btn) => btn.classList.remove('selected'));
          pill.classList.add('selected');
        });
        pillGroup.appendChild(pill);
      });

      itemCard.appendChild(pillGroup);
      elements.listEl.appendChild(itemCard);
    }

    const cleanup = (): void => {
      elements.modalEl.classList.add('hidden');
      elements.applyBtn.removeEventListener('click', onApply);
      elements.bypassBtn.removeEventListener('click', onBypass);
    };

    const onApply = (): void => {
      cleanup();
      resolve(
        requests.map((req) => ({
          requestId: req.id,
          action: 'select_originator' as const,
          selectedOriginator: selectedByRequest.get(req.id),
        })),
      );
    };

    const onBypass = (): void => {
      cleanup();
      resolve(
        requests.map((req) => ({
          requestId: req.id,
          action: 'bypass_to_admin' as const,
        })),
      );
    };

    elements.applyBtn.addEventListener('click', onApply);
    elements.bypassBtn.addEventListener('click', onBypass);
    elements.modalEl.classList.remove('hidden');
  });
}
