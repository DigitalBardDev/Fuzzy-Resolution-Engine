import {
  MAX_FIELD_LENGTH,
  MAX_PAYLOAD_BYTES,
  MAX_PAYLOAD_LINES,
  TELEMETRY_DELTA_MAX,
  TELEMETRY_DELTA_MIN,
  type ParsedInputLine,
  type PayloadValidationResult,
} from './types.js';

export class PayloadValidationError extends Error {
  public readonly validation: PayloadValidationResult;

  constructor(validation: PayloadValidationResult) {
    super(`Payload validation failed: ${validation.errors.join('; ')}`);
    this.name = 'PayloadValidationError';
    this.validation = validation;
  }
}

/**
 * Computes UTF-8 byte size without relying on Node Buffer or browser globals.
 */
export function getUtf8ByteLength(text: string): number {
  let bytes = 0;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code < 0x80) {
      bytes += 1;
    } else if (code < 0x800) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff) {
      // Surrogate pair encodes as 4 UTF-8 bytes
      bytes += 4;
      i += 1;
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

export function clampField(value: string, maxLength = MAX_FIELD_LENGTH): string {
  const trimmed = value.trim();
  if (trimmed.length <= maxLength) {
    return trimmed;
  }
  return trimmed.slice(0, maxLength).trimEnd();
}

export function clampTelemetryDelta(value: number): number {
  if (!Number.isFinite(value)) {
    return TELEMETRY_DELTA_MIN;
  }
  if (value < TELEMETRY_DELTA_MIN) {
    return TELEMETRY_DELTA_MIN;
  }
  if (value > TELEMETRY_DELTA_MAX) {
    return TELEMETRY_DELTA_MAX;
  }
  return value;
}

export function normalizeText(input: string): string {
  return input
    .toLowerCase()
    .replace(/['’`]/g, '')
    .replace(/[^a-z0-9.]+/g, ' ')
    .replace(/(?<!\d)\.(?!\d)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const UNKNOWN_ORIGINATORS = new Set([
  'unknown',
  'unknown originator',
  'unknown vendor',
  'n a',
  'na',
  'none',
  'null',
  'unassigned',
]);

export function normalizeOriginator(input: string | null | undefined): string | null {
  if (!input) {
    return null;
  }
  const cleaned = normalizeText(input);
  if (!cleaned || UNKNOWN_ORIGINATORS.has(cleaned)) {
    return null;
  }
  return cleaned;
}

export function validatePayload(rawText: string): PayloadValidationResult {
  const errors: string[] = [];
  const byteSize = getUtf8ByteLength(rawText);

  const normalizedNewlines = rawText.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const rawLines = normalizedNewlines.split('\n');
  // Ignore a single trailing newline produced by text editors
  if (rawLines.length > 0 && rawLines[rawLines.length - 1] === '') {
    rawLines.pop();
  }
  const nonEmptyLines = rawLines.filter((line) => line.trim().length > 0);
  const lineCount = nonEmptyLines.length;

  if (byteSize > MAX_PAYLOAD_BYTES) {
    errors.push(
      `Payload exceeds maximum size of ${MAX_PAYLOAD_BYTES} bytes (512 KB); received ${byteSize} bytes.`,
    );
  }

  if (lineCount > MAX_PAYLOAD_LINES) {
    errors.push(
      `Payload exceeds maximum of ${MAX_PAYLOAD_LINES} lines; received ${lineCount} lines.`,
    );
  }

  if (lineCount === 0) {
    errors.push('Payload contains no non-empty records to process.');
  }

  return {
    valid: errors.length === 0,
    errors,
    byteSize,
    lineCount,
  };
}

/**
 * Strips deterministic file wrappers, supplementary media tags, bracketed identifiers,
 * revision/edition qualifiers, and placeholder null originators.
 */
export function stripNoise(raw: string): { cleaned: string; strippedNotes: string[] } {
  const notes: string[] = [];
  let text = raw.trim();

  // Strip known binary/data wrapper extensions anywhere at the end (repeatedly for stacked extensions)
  const extRegex = /\.(dat|bin|enc|raw)\b/gi;
  if (extRegex.test(text)) {
    notes.push('stripped_extension');
    text = text.replace(extRegex, '');
  }

  // Strip bracketed tags and identifiers: [Standard], [REV-04], [ID:9912], etc.
  const squareBracketRegex = /\s*\[[^\]]+\]/g;
  if (squareBracketRegex.test(text)) {
    notes.push('stripped_bracket_tag');
    text = text.replace(squareBracketRegex, '');
  }

  // Strip parenthetical supplementary tags: (Complete), (Standard), (OEM), (Rev 3), (Legacy), (Uncompressed)
  const parenTagRegex =
    /\s*\((?:complete|standard|oem|verified|legacy|rev(?:ision)?\s*[a-z0-9.-]*|release\s*v?[0-9.]+|v[0-9]+(?:\.[0-9]+)*)\)/gi;
  if (parenTagRegex.test(text)) {
    notes.push('stripped_paren_tag');
    text = text.replace(parenTagRegex, '');
  }

  // Strip colon edition qualifiers: ": Revision Edition", ": Enterprise Edition", ": Extended Edition"
  const editionRegex =
    /\s*:\s*(?:revision|enterprise|extended|standard|special|oem|field)\s+edition\b/gi;
  if (editionRegex.test(text)) {
    notes.push('stripped_edition_suffix');
    text = text.replace(editionRegex, '');
  }

  // Strip trailing Release vX.Y / Rev X.Y qualifiers
  const releaseRegex =
    /(?:\s*[-:,]?\s*\b(?:release|rel|rev)\s+v?\d+(?:\.\d+)*\b|\s+\bv\d+\.\d+(?:\.\d+)*\b)/gi;
  if (releaseRegex.test(text)) {
    notes.push('stripped_release_suffix');
    text = text.replace(releaseRegex, '');
  }

  // Strip placeholder null originator: "by Unknown Originator" / "by Unknown"
  const unknownByRegex = /\s+\bby\s+(?:unknown\s+originator|unknown\s+vendor|unknown)\b\s*$/gi;
  if (unknownByRegex.test(text)) {
    notes.push('stripped_unknown_originator');
    text = text.replace(unknownByRegex, '');
  }

  text = text.replace(/\s+/g, ' ').trim();
  return { cleaned: text, strippedNotes: notes };
}

/**
 * Parses a single batch ingestion line into a clamped, normalized ParsedInputLine.
 * Supports:
 * - Sequence ## - Entity by Originator
 * - Sequence ## - Entity
 * - Entity by Originator
 * - Originator - Entity
 * - Bare Entity
 */
export function parseInputLine(rawLine: string, lineNumber: number): ParsedInputLine {
  const trimmedRaw = rawLine.trim();
  const { cleaned, strippedNotes } = stripNoise(trimmedRaw);
  const originalTitle = clampField(cleaned || trimmedRaw);

  let working = cleaned;
  let originator: string | null = null;
  let sequenceHint: string | null = null;
  let ordinalHint: number | null = null;

  // 1. Extract trailing " by <Originator>" if present
  const byMatch = /^(.*?)\s+\bby\s+(.+)$/i.exec(working);
  if (byMatch) {
    const leftPart = (byMatch[1] ?? '').trim();
    const rightPart = (byMatch[2] ?? '').trim();
    if (leftPart.length > 0 && rightPart.length > 0) {
      working = leftPart;
      const normOrig = normalizeOriginator(rightPart);
      originator = normOrig ? clampField(rightPart) : null;
    }
  }

  // 2. Check for " - " delimiter: either "Sequence ## - Entity" or "Originator - Entity"
  const dashIndex = working.indexOf(' - ');
  if (dashIndex > 0) {
    const leftPart = working.slice(0, dashIndex).trim();
    const rightPart = working.slice(dashIndex + 3).trim();

    if (leftPart.length > 0 && rightPart.length > 0) {
      // Check if leftPart ends with a sequence ordinal (e.g., "Helios Core 02", "Kestrel Bus #2.5")
      const seqOrdinalMatch = /^(.*?)\s+#?(\d+(?:\.\d+)?)$/.exec(leftPart);
      if (seqOrdinalMatch) {
        const seqName = (seqOrdinalMatch[1] ?? '').trim();
        const ordRaw = seqOrdinalMatch[2] ?? '';
        const parsedOrd = Number.parseFloat(ordRaw);
        if (seqName.length > 0 && Number.isFinite(parsedOrd)) {
          sequenceHint = clampField(seqName);
          ordinalHint = parsedOrd;
          working = rightPart;
        }
      } else if (originator === null) {
        // Format: "Originator - Entity"
        const normOrig = normalizeOriginator(leftPart);
        originator = normOrig ? clampField(leftPart) : null;
        working = rightPart;
      }
    }
  }

  const label = clampField(working);
  const normalizedLabel = normalizeText(label);
  const normalizedOriginator = normalizeOriginator(originator);
  const notes = clampField(strippedNotes.join(','));

  return {
    lineNumber,
    rawLine: trimmedRaw,
    originalTitle,
    label,
    normalizedLabel,
    originator: normalizedOriginator ? originator : null,
    normalizedOriginator,
    sequenceHint,
    ordinalHint,
    notes,
  };
}

export function parsePayload(rawText: string): {
  lines: ParsedInputLine[];
  validation: PayloadValidationResult;
} {
  const validation = validatePayload(rawText);
  if (!validation.valid) {
    throw new PayloadValidationError(validation);
  }

  const normalizedNewlines = rawText.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const rawLines = normalizedNewlines.split('\n');
  const lines: ParsedInputLine[] = [];

  for (let i = 0; i < rawLines.length; i += 1) {
    const current = rawLines[i] ?? '';
    if (current.trim().length === 0) {
      continue;
    }
    lines.push(parseInputLine(current, i + 1));
  }

  return { lines, validation };
}
