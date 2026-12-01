import {
  ADVERSARIAL_PAYLOAD,
  BENCHMARK_300_PAYLOAD,
  createDeterministicMockProviders,
  createEnterpriseCatalog,
} from '../data/index.js';
import {
  PIPELINE_PHASES,
  buildGapReport,
  runResolutionPipeline,
  validatePayload,
  type PipelineResult,
} from '../engine/index.js';
import {
  promptClarificationModal,
  renderGapReport,
  renderProgressPhases,
  renderTelemetry,
} from './ui.js';

function byId<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) {
    throw new Error(`Missing required DOM element #${id}`);
  }
  return el as T;
}

const loadBenchmarkBtn = byId<HTMLButtonElement>('load-benchmark-btn');
const loadAdversarialBtn = byId<HTMLButtonElement>('load-adversarial-btn');
const fileInput = byId<HTMLInputElement>('file-input');
const dropZone = byId<HTMLDivElement>('drop-zone');
const validationErrorEl = byId<HTMLDivElement>('validation-error');
const summaryBarEl = byId<HTMLDivElement>('payload-summary-bar');
const payloadFilenameEl = byId<HTMLElement>('payload-filename');
const payloadStatsEl = byId<HTMLElement>('payload-stats');
const togglePreviewBtn = byId<HTMLButtonElement>('toggle-preview-btn');
const previewDrawerEl = byId<HTMLDivElement>('payload-preview-drawer');
const payloadTextarea = byId<HTMLTextAreaElement>('payload-textarea');
const runEngineBtn = byId<HTMLButtonElement>('run-engine-btn');

const simWebhookDelayCheckbox = byId<HTMLInputElement>('sim-webhook-delay');
const simQuotaBreakerCheckbox = byId<HTMLInputElement>('sim-quota-breaker');
const maintenanceBannerEl = byId<HTMLDivElement>('maintenance-banner');
const maintenanceReasonEl = byId<HTMLParagraphElement>('maintenance-reason');
const resetQuotaBtn = byId<HTMLButtonElement>('reset-quota-btn');

const progressCardEl = byId<HTMLElement>('progress-card');
const progressPhaseLabelEl = byId<HTMLElement>('progress-phase-label');
const progressPercentEl = byId<HTMLElement>('progress-percent');
const progressFillEl = byId<HTMLDivElement>('progress-fill');
const phaseStepsEl = byId<HTMLOListElement>('phase-steps');

const reportSectionEl = byId<HTMLElement>('report-section');
const toggleFractionalCheckbox = byId<HTMLInputElement>('toggle-fractional');
const backfillIndicatorEl = byId<HTMLElement>('backfill-indicator');
const metricsEl = byId<HTMLElement>('report-summary-metrics');
const gapsEl = byId<HTMLElement>('gaps-container');
const completeEl = byId<HTMLElement>('complete-container');
const standaloneEl = byId<HTMLElement>('standalone-container');
const reviewEl = byId<HTMLElement>('review-container');
const countGapsEl = byId<HTMLElement>('count-gaps');
const countCompleteEl = byId<HTMLElement>('count-complete');
const countStandaloneEl = byId<HTMLElement>('count-standalone');
const countReviewEl = byId<HTMLElement>('count-review');

const telemetrySectionEl = byId<HTMLElement>('telemetry-section');
const toggleTelemetryBtn = byId<HTMLButtonElement>('toggle-telemetry-btn');
const telemetryBodyEl = byId<HTMLDivElement>('telemetry-body');
const telemetryGridEl = byId<HTMLDivElement>('telemetry-grid');

const clarificationModalEl = byId<HTMLDivElement>('clarification-modal');
const clarificationListEl = byId<HTMLDivElement>('clarification-list');
const clarificationApplyBtn = byId<HTMLButtonElement>('clarification-apply-btn');
const clarificationBypassBtn = byId<HTMLButtonElement>('clarification-bypass-btn');

let activeFilename = '';
let activePayload = '';
let lastResult: PipelineResult | null = null;
let isRunning = false;

function nextAnimationFrame(): Promise<void> {
  return new Promise((resolve) => {
    window.requestAnimationFrame(() => resolve());
  });
}

function showValidationError(messages: string[]): void {
  validationErrorEl.textContent = messages.join(' ');
  validationErrorEl.classList.remove('hidden');
}

function clearValidationError(): void {
  validationErrorEl.textContent = '';
  validationErrorEl.classList.add('hidden');
}

function loadPayloadContent(filename: string, content: string): boolean {
  const validation = validatePayload(content);
  activeFilename = filename;
  activePayload = content;
  payloadTextarea.value = content;

  const kb = (validation.byteSize / 1024).toFixed(1);
  payloadFilenameEl.textContent = filename;
  payloadStatsEl.textContent = `${validation.lineCount} lines • ${kb} KB`;
  summaryBarEl.classList.remove('hidden');

  if (!validation.valid) {
    showValidationError(validation.errors);
    runEngineBtn.disabled = true;
    return false;
  }

  clearValidationError();
  runEngineBtn.disabled = false;
  return true;
}

function updateProgressUI(phaseIndex: number, percent: number, completed = false): void {
  const label = PIPELINE_PHASES[phaseIndex] ?? PIPELINE_PHASES[0];
  progressPhaseLabelEl.textContent = completed
    ? 'Resolution Complete — Sequential Gap Report Ready'
    : label;
  progressPercentEl.textContent = `${percent}%`;
  progressFillEl.style.width = `${percent}%`;
  renderProgressPhases(phaseStepsEl, phaseIndex, completed);
}

function renderActiveGapReport(): void {
  if (!lastResult) return;
  const backfilledMap = new Map<string, number>();
  for (const seq of [...lastResult.gapReport.sequencesWithGaps, ...lastResult.gapReport.completeSequences]) {
    if (seq.backfilledCount > 0) {
      backfilledMap.set(seq.sequence.id, seq.backfilledCount);
    }
  }

  const report = buildGapReport(
    lastResult.resolvedItems,
    lastResult.manualReviewItems,
    lastResult.workingCatalog,
    {
      includeFractional: toggleFractionalCheckbox.checked,
      backfilledBySequence: backfilledMap,
      totalBackfilledSiblings: lastResult.telemetry.backfilledSiblingsCount,
    },
  );

  renderGapReport(report, {
    metricsEl,
    gapsEl,
    completeEl,
    standaloneEl,
    reviewEl,
    countGapsEl,
    countCompleteEl,
    countStandaloneEl,
    countReviewEl,
    backfillIndicatorEl,
  });
}

async function executePipeline(): Promise<void> {
  if (isRunning) return;
  const payload = payloadTextarea.value;
  if (!loadPayloadContent(activeFilename || 'custom_payload.txt', payload)) {
    return;
  }

  isRunning = true;
  runEngineBtn.disabled = true;
  maintenanceBannerEl.classList.add('hidden');
  progressCardEl.classList.remove('hidden');
  updateProgressUI(0, 5, false);

  try {
    await nextAnimationFrame();
    const catalog = createEnterpriseCatalog();
    const providers = createDeterministicMockProviders();

    const result = await runResolutionPipeline(payload, catalog, providers, {
      includeFractional: toggleFractionalCheckbox.checked,
      simulation: {
        simulatedWebhookDelayMs: simWebhookDelayCheckbox.checked ? 5200 : 120,
        quotaState: simQuotaBreakerCheckbox.checked ? { restRequestsToday: 950 } : undefined,
      },
      now: () => window.performance.now(),
      onProgress: (evt) => {
        updateProgressUI(evt.phaseIndex, evt.percent, false);
      },
      resolveClarifications: (requests) =>
        promptClarificationModal(requests, {
          modalEl: clarificationModalEl,
          listEl: clarificationListEl,
          applyBtn: clarificationApplyBtn,
          bypassBtn: clarificationBypassBtn,
        }),
    });

    lastResult = result;

    if (result.status === 'maintenance_mode') {
      maintenanceReasonEl.textContent =
        result.maintenanceReason ?? 'Daily upstream quota exceeded 95%.';
      maintenanceBannerEl.classList.remove('hidden');
      progressCardEl.classList.add('hidden');
      reportSectionEl.classList.add('hidden');
      telemetrySectionEl.classList.remove('hidden');
      renderTelemetry(telemetryGridEl, result.telemetry);
      return;
    }

    updateProgressUI(PIPELINE_PHASES.length - 1, 100, true);
    reportSectionEl.classList.remove('hidden');
    telemetrySectionEl.classList.remove('hidden');
    renderActiveGapReport();
    renderTelemetry(telemetryGridEl, result.telemetry);
  } catch (err) {
    showValidationError([err instanceof Error ? err.message : String(err)]);
    progressCardEl.classList.add('hidden');
  } finally {
    isRunning = false;
    runEngineBtn.disabled = false;
  }
}

function handleFileUpload(file: File): void {
  const reader = new FileReader();
  reader.onload = () => {
    const content = typeof reader.result === 'string' ? reader.result : '';
    if (loadPayloadContent(file.name, content)) {
      void executePipeline();
    }
  };
  reader.onerror = () => {
    showValidationError([`Failed to read file "${file.name}".`]);
  };
  reader.readAsText(file);
}

// Event Listeners
loadBenchmarkBtn.addEventListener('click', () => {
  if (loadPayloadContent('benchmark_300_enterprise_firmware.txt', BENCHMARK_300_PAYLOAD)) {
    void executePipeline();
  }
});

loadAdversarialBtn.addEventListener('click', () => {
  if (loadPayloadContent('adversarial_hardened_suite.txt', ADVERSARIAL_PAYLOAD)) {
    void executePipeline();
  }
});

fileInput.addEventListener('change', () => {
  const file = fileInput.files?.[0];
  if (file) {
    handleFileUpload(file);
    fileInput.value = '';
  }
});

dropZone.addEventListener('click', () => fileInput.click());
dropZone.addEventListener('keydown', (evt) => {
  if (evt.key === 'Enter' || evt.key === ' ') {
    evt.preventDefault();
    fileInput.click();
  }
});
dropZone.addEventListener('dragover', (evt) => {
  evt.preventDefault();
  dropZone.classList.add('drag-active');
});
dropZone.addEventListener('dragleave', () => {
  dropZone.classList.remove('drag-active');
});
dropZone.addEventListener('drop', (evt) => {
  evt.preventDefault();
  dropZone.classList.remove('drag-active');
  const file = evt.dataTransfer?.files?.[0];
  if (file) {
    handleFileUpload(file);
  }
});

togglePreviewBtn.addEventListener('click', () => {
  const isHidden = previewDrawerEl.classList.toggle('hidden');
  togglePreviewBtn.setAttribute('aria-expanded', String(!isHidden));
  togglePreviewBtn.textContent = isHidden ? 'Show Raw Payload' : 'Hide Raw Payload';
});

payloadTextarea.addEventListener('input', () => {
  loadPayloadContent(activeFilename || 'edited_payload.txt', payloadTextarea.value);
});

runEngineBtn.addEventListener('click', () => {
  void executePipeline();
});

toggleFractionalCheckbox.addEventListener('change', () => {
  renderActiveGapReport();
});

toggleTelemetryBtn.addEventListener('click', () => {
  const isHidden = telemetryBodyEl.classList.toggle('hidden');
  toggleTelemetryBtn.setAttribute('aria-expanded', String(!isHidden));
});

resetQuotaBtn.addEventListener('click', () => {
  simQuotaBreakerCheckbox.checked = false;
  maintenanceBannerEl.classList.add('hidden');
  if (activePayload) {
    void executePipeline();
  }
});
