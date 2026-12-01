import { ENTERPRISE_CATALOG } from './catalog.js';

/**
 * Deterministically builds a 300-item benchmark payload covering:
 * - Complete sequences, gapped sequences (including backfill targets), and standalones
 * - 297 lines resolving cleanly in Stage 1 (~99.0% local hit rate)
 * - 3 subtitle/localized variant edge cases resolving in Stage 2
 * - 0 manual review fallout (100% resolved)
 */
export function buildBenchmark300Payload(): string {
  const lines: string[] = [];

  // Select a rich mix:
  // - Complete sequences (11): seq-01, seq-02, seq-03, seq-05, seq-07, seq-08, seq-11, seq-12, seq-13, seq-14, seq-15
  // - Gapped sequences (14) with varied ownership & gap shapes:
  //     * Middle gaps (including backfill targets): seq-04, seq-06, seq-10, seq-20, seq-22
  //     * Near-complete chains (missing fractional or final ordinal): seq-09 (4/5), seq-21 (3/4)
  //     * Missing early / initial #1 releases: seq-16, seq-17, seq-23
  //     * Single-item ownership: seq-18 (#2 only), seq-19 (#3 only)
  //     * Trailing gaps (#1, #2 owned): seq-24, seq-25
  // - Standalones: all 10 standalone utilities
  const completeSeqIds = new Set([
    'seq-01',
    'seq-02',
    'seq-03',
    'seq-05',
    'seq-07',
    'seq-08',
    'seq-11',
    'seq-12',
    'seq-13',
    'seq-14',
    'seq-15',
  ]);

  const gappedOwnedOrdinals: Record<string, Set<number>> = {
    'seq-04': new Set([1, 3, 4]), // Middle gap: missing backfilled #2 (3 / 4)
    'seq-06': new Set([1, 4]), // Wide middle gap: missing #2 and backfilled #3 (2 / 4)
    'seq-09': new Set([1, 2, 3, 4]), // Near-complete: missing fractional #2.5 (4 / 5)
    'seq-10': new Set([1, 2, 4]), // Middle gap: missing backfilled #3 (3 / 4)
    'seq-16': new Set([2, 3, 4]), // Missing initial #1 (3 / 4)
    'seq-17': new Set([3, 4]), // Missing early #1, #2 (2 / 4)
    'seq-18': new Set([2]), // Single-item ownership (1 / 4)
    'seq-19': new Set([3]), // Single-item ownership (1 / 4)
    'seq-20': new Set([1, 3, 4]), // Middle gap: missing #2 (3 / 4)
    'seq-21': new Set([1, 2, 3]), // Near-complete trailing gap: missing #4 (3 / 4)
    'seq-22': new Set([1, 4]), // Middle gap: missing #2, #3 (2 / 4)
    'seq-23': new Set([2, 3, 4]), // Missing initial #1 (3 / 4)
    'seq-24': new Set([1, 2]), // Trailing gap: missing #3, #4 (2 / 4)
    'seq-25': new Set([1, 2]), // Trailing gap: missing #3, #4 (2 / 4)
  };

  const selectedItems = ENTERPRISE_CATALOG.items.filter((item) => {
    if (item.sequenceId === null) {
      return true;
    }
    if (completeSeqIds.has(item.sequenceId)) {
      return true;
    }
    const allowedOrdinals = gappedOwnedOrdinals[item.sequenceId];
    if (allowedOrdinals && item.ordinal !== null) {
      return allowedOrdinals.has(item.ordinal);
    }
    return false;
  });

  const wrappers = [
    (label: string, orig: string) => `${label} by ${orig}.bin`,
    (label: string, orig: string) => `${orig} - ${label} [Standard].dat`,
    (label: string, orig: string) => `${label} by ${orig} (Complete).enc`,
    (label: string, orig: string) => `${label}: Revision Edition by ${orig}.raw`,
    (label: string, orig: string) => `${orig} - ${label} [REV-04] Release v2.0`,
  ];

  // Emit 297 deterministic Stage 1 lines across varied enterprise formats
  for (let i = 0; i < 297; i += 1) {
    const item = selectedItems[i % selectedItems.length]!;
    const seq = item.sequenceId
      ? ENTERPRISE_CATALOG.sequences.find((s) => s.id === item.sequenceId)
      : undefined;

    if (seq && item.ordinal !== null && i % 6 === 0) {
      const ordStr = Number.isInteger(item.ordinal)
        ? String(item.ordinal).padStart(2, '0')
        : String(item.ordinal);
      lines.push(`${seq.name} ${ordStr} - ${item.label} by ${item.originator} [Standard].bin`);
    } else {
      const wrapper = wrappers[i % wrappers.length]!;
      lines.push(wrapper(item.label, item.originator));
    }
  }

  // Append 3 Stage 2 localized/subtitle-heavy edge cases (total = exactly 300 lines)
  lines.push('Helios Thermal Watchdog Subsystem - EMEA Localized Build by Helios Systems.bin');
  lines.push('Kestrel Packet Shaper: Field Telemetry Extended Variant by Kestrel Dynamics.dat');
  lines.push('Stratos Attitude Kalman Module - Avionics Export Variant by Stratos Avionics.enc');

  return lines.join('\n');
}

/**
 * Builds a ~100-line hardened adversarial payload packing:
 * - Deliberate transcription typos (substantial-label and originator-corroborated)
 * - Cross-vendor homonyms missing originator (triggers Clarification Modal)
 * - Discrepant originators exercising all 3 Stage 2M consensus branches
 * - Corrupted binary noise & single-word fragments (zero corrupted DB insertions)
 * - Fractional releases (#0.5, #1.5, #2.5)
 * - Pure-sequence headers vs foundational root entity protection
 * - Over-300-char string (tests security field clamping)
 * - Stage 3 new entities + 23505 alias recovery vs divergent manual_review
 * - Intentional catalog gaps for Auto-Heal Sibling Backfill
 */
export function buildAdversarialPayload(): string {
  const over300Suffix = ' '.repeat(1) + 'X'.repeat(340);

  const adversarialLines: string[] = [
    // 1. Pure-sequence headers (must be bypassed)
    'Chronos Telemetry Suite',
    'Apex Core Firmware Series',
    'Kestrel Telemetry Bus Series',
    'Northstar Sync Engine Suite',

    // 2. Foundational root entity (must be protected and matched!)
    'Apex Core Firmware by Helios Systems.bin',
    'Apex Preboot Microcode by Helios Systems [Standard].dat',

    // 3. Cross-vendor homonyms with missing/unknown originator (triggers Clarification Modal)
    'Sentinel Bootloader',
    'Pulse Diagnostics Kernel by Unknown Originator',
    'Matrix Bus Controller [Standard].bin',

    // 4. Cross-vendor homonyms WITH explicit originator (must resolve cleanly in Stage 1)
    'Sentinel Bootloader by Helios Systems.bin',
    'Sentinel Bootloader by Aegis Embedded.enc',
    'Pulse Diagnostics Kernel by Kestrel Dynamics',
    'Matrix Bus Controller by Vanguard Silicon',

    // 5. Substantial-label transcription typos (>=3 words, >=12 chars, ratio >= 0.72)
    'Thrmal Watchdg Controler.bin',
    'Chronos Pakcet Colector [Standard].dat',
    'Aegis Hardwre Atestation Engne.enc',
    'Meridian Inverse Kinematcs Solvr.raw',
    'Stratos Redundnt Bus Votr (Complete)',
    'Vanguard Cache Coherncy Msh',
    'Cobalt Wavelngth Multiplexr',
    'Northstar Grandmastr Brige',

    // 6. Originator-corroborated typo matches (edit distance <= 2 + strict originator match)
    'Aegis Keystre Daemon by Aegis Embedded',
    'Kestrel Pakcet Shaper by Kestrel Dynamics',
    'Helios Surge Clmp Controller by Helios Systems',
    'Cobalt Laser Bis Driver by Cobalt Photonics',
    'Stratos Pressure Vlve Controller by Stratos Avionics',
    'Vanguard Crossbr Init by Vanguard Silicon',

    // 7. Stage 2M Consensus — all 3 branches
    // Branch A: Catalog originator corroborated -> instant 2-source link
    'Thermal Watchdog Controller by Northstar Telemetry',
    'Aegis Secure Enclave Loader by Vanguard Silicon',
    // Branch B: Ingested originator corroborated -> Stage 3 Waterfall as distinct asset
    'Meridian Actuator Telemetry Core by Cobalt Photonics',
    // Branch C: Uncorroborated / ambiguous -> Clarification Modal
    'Stratos Beacon Transponder by Vanguard Silicon',

    // 8. Stage 2 localized subtitle translations -> Pass 2 match
    'Helios Thermal Watchdog Subsystem - EMEA Localized Build by Helios Systems.bin',
    'Kestrel Packet Shaper: Field Telemetry Extended Variant by Kestrel Dynamics.dat',
    'Stratos Attitude Kalman Module - Avionics Export Variant by Stratos Avionics.enc',

    // 9. Stage 3 Waterfall — new entities across tiers + 23505 collisions
    'Helios Quantum Clock Governor by Helios Systems.bin',
    'Kestrel Edge Telemetry Probe by Kestrel Dynamics.dat',
    'Vanguard Thermal Interposer by Vanguard Silicon.enc',
    'Meridian Standalone Torque Utility by Meridian Robotics.raw',
    // 23505 Collision A: external codename resolves to similar label (>= 0.65) -> auto-resolves as alias
    'Helios TWC-300 Subsystem Alias by Helios Systems',
    // 23505 Collision B: divergent label (< 0.65) -> manual_review
    'Quantum Flux Capacitor Array by Helios Systems',

    // 10. Fractional releases (#0.5, #1.5, #2.5)
    'Kestrel Telemetry Bus 2.5 - Kestrel Field Hotfix Bridge by Kestrel Dynamics',
    'Aegis Vault Firmware 1.5 - Aegis Crypto Errata Patch by Aegis Embedded',
    'Meridian Motion Control 0.5 - Meridian Calibration Shim by Meridian Robotics',
    'Stratos Flight Control 2.5 - Stratos Altimeter Sync Patch by Stratos Avionics',

    // 11. Single-word fragments (must NOT falsely collapse into multi-term catalog entries)
    'Sentinel',
    'Thermal',
    'Kernel',
    'Chronos',
    'Matrix',

    // 12. Corrupted binary / garbage noise (must route directly to /admin manual_review)
    '0xDEADBEEF_CORRUPT_HDR.bin',
    '???___NULL_SEGMENT_004.raw',
    'ERR_DMA_OVERFLOW_GARBAGE.enc',
    'UNRECOGNIZED_FIRMWARE_BLOB_99123.dat',
    'CORRUPT_HEADER_FRAME_0x77FA',

    // 13. Over-300-character string (verifies security clamping without crash)
    `Overlong Corrupted Telemetry Payload${over300Suffix}`,

    // 14. Additional valid sequence & standalone items (ensures rich gap report + sibling backfill)
    'Apex Fault Isolation Daemon by Helios Systems',
    'Chronos Drift Compensator by Northstar Telemetry',
    'Chronos Ring Buffer Manager by Northstar Telemetry',
    'Chronos Precision Timestamp Hub by Northstar Telemetry',
    'Kestrel Backplane Arbiter by Kestrel Dynamics',
    'Kestrel Telemetry Aggregator by Kestrel Dynamics',
    'Vanguard Silicon Fabric 01 - Vanguard Crossbar Init by Vanguard Silicon',
    'Vanguard Silicon Fabric 04 - Vanguard Cache Coherency Mesh by Vanguard Silicon',
    'Cobalt Optical Relay 01 - Cobalt Laser Bias Driver by Cobalt Photonics',
    'Cobalt Optical Relay 04 - Cobalt Wavelength Multiplexer by Cobalt Photonics',
    'Helios Power Grid 01 - Helios Voltage Rail Sequencer by Helios Systems',
    'Helios Power Grid 04 - Helios Load Shedding Arbiter by Helios Systems',
    'Northstar Phase Lock Loop by Northstar Telemetry',
    'Northstar Holdover Oscillator by Northstar Telemetry',
    'Meridian Servo Torque Regulator by Meridian Robotics',
    'Meridian Collision Envelope Monitor by Meridian Robotics',
    'Stratos Airframe Health Recorder by Stratos Avionics',
    'Kestrel NVMe Namespace Driver by Kestrel Dynamics',
    'Kestrel Wear Leveling Engine by Kestrel Dynamics',
    'Kestrel Parity Rebuild Controller by Kestrel Dynamics',
    'Kestrel Snapshot Journal Daemon by Kestrel Dynamics',
    'Vanguard Link Training Firmware by Vanguard Silicon',
    'Vanguard Root Port Multiplexer by Vanguard Silicon',
    'Vanguard AER Interrupt Handler by Vanguard Silicon',
    'Vanguard DMA Remapping Engine by Vanguard Silicon',
    'Aegis Packet Filter Microcode by Aegis Embedded',
    'Aegis TLS Offload Accelerator by Aegis Embedded',
    'Aegis Zero Trust Identity Proxy by Aegis Embedded',
    'Aegis Intrusion Signature Daemon by Aegis Embedded',
    'Cobalt Photodiode Gain Stage by Cobalt Photonics',
    'Cobalt Forward Error Corrector by Cobalt Photonics',
    'Cobalt Clock Recovery Module by Cobalt Photonics',
    'Cobalt Optical Power Monitor by Cobalt Photonics',
    'Northstar IMU Calibration Driver by Northstar Telemetry',
    'Northstar Barometric Filter Core by Northstar Telemetry',
    'Helios Coolant Pump Governor by Helios Systems',
    'Helios Radiator Fan Controller by Helios Systems',
    'Kestrel Baseband Modulation Core by Kestrel Dynamics',
    'Vanguard DDR5 Training Engine by Vanguard Silicon',
    'Aegis Immutable ROM Anchor by Aegis Embedded',
    'Helios EEPROM Flasher Utility by Helios Systems [Standard].bin',
    'Kestrel JTAG Boundary Scanner by Kestrel Dynamics (Complete).dat',
    'Vanguard Silicon Fuse Programmer by Vanguard Silicon.enc',
    'Aegis Hardware Entropy Validator by Aegis Embedded.raw',
    'Northstar Packet Capture Inspector by Northstar Telemetry',
    'Meridian Field Calibration Console by Meridian Robotics',
  ];

  return adversarialLines.join('\n');
}

export const BENCHMARK_300_PAYLOAD = buildBenchmark300Payload();
export const ADVERSARIAL_PAYLOAD = buildAdversarialPayload();
