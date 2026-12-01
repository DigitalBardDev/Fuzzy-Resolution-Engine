import { describe, expect, it } from 'vitest';
import {
  MAX_FIELD_LENGTH,
  MAX_PAYLOAD_BYTES,
  MAX_PAYLOAD_LINES,
  PayloadValidationError,
  clampField,
  clampTelemetryDelta,
  parseInputLine,
  parsePayload,
  validatePayload,
} from '../../src/engine/index.js';

describe('Deterministic Ingestion Parser & Security Guards', () => {
  it('parses all four canonical input formats accurately', () => {
    // Arrange
    const inputs = [
      'Thermal Watchdog Controller by Helios Systems',
      'Kestrel Dynamics - Kestrel Packet Shaper',
      'Apex Core Firmware 03 - Thermal Watchdog Controller',
      'Kestrel Telemetry Bus 2.5 - Kestrel Field Hotfix Bridge by Kestrel Dynamics',
    ];

    // Act
    const parsed = inputs.map((line, idx) => parseInputLine(line, idx + 1));

    // Assert
    expect(parsed[0]?.label).toBe('Thermal Watchdog Controller');
    expect(parsed[0]?.originator).toBe('Helios Systems');
    expect(parsed[0]?.sequenceHint).toBeNull();

    expect(parsed[1]?.label).toBe('Kestrel Packet Shaper');
    expect(parsed[1]?.originator).toBe('Kestrel Dynamics');

    expect(parsed[2]?.label).toBe('Thermal Watchdog Controller');
    expect(parsed[2]?.sequenceHint).toBe('Apex Core Firmware');
    expect(parsed[2]?.ordinalHint).toBe(3);
    expect(parsed[2]?.originator).toBeNull();

    expect(parsed[3]?.label).toBe('Kestrel Field Hotfix Bridge');
    expect(parsed[3]?.sequenceHint).toBe('Kestrel Telemetry Bus');
    expect(parsed[3]?.ordinalHint).toBe(2.5);
    expect(parsed[3]?.originator).toBe('Kestrel Dynamics');
  });

  it('strips extensions, tags, bracketed identifiers, revision suffixes, and Unknown Originator', () => {
    // Arrange
    const noisyInputs = [
      'Thermal Watchdog Controller [Standard] (Complete) [ID:9912].bin',
      'Kestrel Packet Shaper: Revision Edition Release v2.0.dat',
      'Sentinel Bootloader.enc by Unknown Originator',
      'Aegis Keystore Daemon [REV-04] (OEM).raw',
    ];

    // Act
    const parsed = noisyInputs.map((line, idx) => parseInputLine(line, idx + 1));

    // Assert
    expect(parsed[0]?.label).toBe('Thermal Watchdog Controller');
    expect(parsed[0]?.normalizedLabel).toBe('thermal watchdog controller');

    expect(parsed[1]?.label).toBe('Kestrel Packet Shaper');
    expect(parsed[1]?.normalizedLabel).toBe('kestrel packet shaper');

    expect(parsed[2]?.label).toBe('Sentinel Bootloader');
    expect(parsed[2]?.originator).toBeNull();
    expect(parsed[2]?.normalizedOriginator).toBeNull();

    expect(parsed[3]?.label).toBe('Aegis Keystore Daemon');
  });

  it('clamps label, originator, originalTitle, and notes to <= 300 characters and bounds telemetry deltas', () => {
    // Arrange
    const longLabel = 'A'.repeat(420);
    const longOriginator = 'B'.repeat(350);
    const line = `${longLabel} by ${longOriginator}`;

    // Act
    const parsed = parseInputLine(line, 1);

    // Assert
    expect(parsed.label.length).toBeLessThanOrEqual(MAX_FIELD_LENGTH);
    expect(parsed.originator?.length).toBeLessThanOrEqual(MAX_FIELD_LENGTH);
    expect(parsed.originalTitle.length).toBeLessThanOrEqual(MAX_FIELD_LENGTH);
    expect(parsed.notes.length).toBeLessThanOrEqual(MAX_FIELD_LENGTH);
    expect(clampField('  short  ')).toBe('short');

    expect(clampTelemetryDelta(-5)).toBe(0);
    expect(clampTelemetryDelta(4.5)).toBe(4.5);
    expect(clampTelemetryDelta(99)).toBe(10);
    expect(clampTelemetryDelta(Number.NaN)).toBe(0);
  });

  it('rejects payloads exceeding 512 KB, exceeding 500 lines, or containing only whitespace', () => {
    // Arrange
    const overLineCap = Array.from({ length: MAX_PAYLOAD_LINES + 1 }, (_, i) => `Asset ${i + 1}`).join(
      '\n',
    );
    const exactLineCap = Array.from({ length: MAX_PAYLOAD_LINES }, (_, i) => `Asset ${i + 1}`).join(
      '\n',
    );
    const overByteCap = 'X'.repeat(MAX_PAYLOAD_BYTES + 64);

    // Act
    const overLineRes = validatePayload(overLineCap);
    const exactLineRes = validatePayload(exactLineCap);
    const overByteRes = validatePayload(overByteCap);
    const emptyRes = validatePayload('   \n\n  ');

    // Assert
    expect(exactLineRes.valid).toBe(true);
    expect(exactLineRes.lineCount).toBe(500);

    expect(overLineRes.valid).toBe(false);
    expect(overLineRes.errors.some((e) => e.includes('500 lines'))).toBe(true);
    expect(() => parsePayload(overLineCap)).toThrow(PayloadValidationError);

    expect(overByteRes.valid).toBe(false);
    expect(overByteRes.errors.some((e) => e.includes('512 KB'))).toBe(true);
    expect(() => parsePayload(overByteCap)).toThrow(PayloadValidationError);

    expect(emptyRes.valid).toBe(false);
    expect(() => parsePayload('   ')).toThrow(PayloadValidationError);
  });
});
