import { normalizeOriginator, normalizeText } from '../engine/parser.js';
import type { CatalogItem, CatalogSequence, CatalogStore } from '../engine/types.js';

interface SequenceSeed {
  id: string;
  name: string;
  originator: string;
  totalExpectedOrdinals?: number;
  items: Array<{
    ordinal: number;
    label: string;
    isFractional?: boolean;
    isFoundationalRoot?: boolean;
    aliases?: string[];
  }>;
}

interface StandaloneSeed {
  id: string;
  label: string;
  originator: string;
  aliases?: string[];
}

const SEQUENCE_SEEDS: SequenceSeed[] = [
  {
    id: 'seq-01',
    name: 'Apex Core Firmware',
    originator: 'Helios Systems',
    totalExpectedOrdinals: 4,
    items: [
      { ordinal: 0.5, label: 'Apex Preboot Microcode', isFractional: true },
      { ordinal: 1, label: 'Apex Core Firmware', isFoundationalRoot: true },
      { ordinal: 2, label: 'Sentinel Bootloader' },
      { ordinal: 3, label: 'Thermal Watchdog Controller' },
      { ordinal: 4, label: 'Apex Fault Isolation Daemon' },
    ],
  },
  {
    id: 'seq-02',
    name: 'Chronos Telemetry Suite',
    originator: 'Northstar Telemetry',
    totalExpectedOrdinals: 4,
    items: [
      { ordinal: 1, label: 'Chronos Packet Collector' },
      { ordinal: 2, label: 'Chronos Drift Compensator' },
      { ordinal: 3, label: 'Chronos Ring Buffer Manager' },
      { ordinal: 4, label: 'Chronos Precision Timestamp Hub' },
    ],
  },
  {
    id: 'seq-03',
    name: 'Kestrel Telemetry Bus',
    originator: 'Kestrel Dynamics',
    totalExpectedOrdinals: 4,
    items: [
      { ordinal: 1, label: 'Kestrel Packet Shaper' },
      { ordinal: 2, label: 'Pulse Diagnostics Kernel' },
      { ordinal: 2.5, label: 'Kestrel Field Hotfix Bridge', isFractional: true },
      { ordinal: 3, label: 'Kestrel Backplane Arbiter' },
      { ordinal: 4, label: 'Kestrel Telemetry Aggregator' },
    ],
  },
  {
    id: 'seq-04',
    name: 'Vanguard Silicon Fabric',
    originator: 'Vanguard Silicon',
    totalExpectedOrdinals: 4, // Ordinal #2 intentionally missing for Sibling Backfill
    items: [
      { ordinal: 1, label: 'Vanguard Crossbar Init' },
      { ordinal: 3, label: 'Matrix Bus Controller' },
      { ordinal: 4, label: 'Vanguard Cache Coherency Mesh' },
    ],
  },
  {
    id: 'seq-05',
    name: 'Aegis Vault Firmware',
    originator: 'Aegis Embedded',
    totalExpectedOrdinals: 4,
    items: [
      { ordinal: 1, label: 'Sentinel Bootloader' },
      { ordinal: 1.5, label: 'Aegis Crypto Errata Patch', isFractional: true },
      { ordinal: 2, label: 'Aegis Secure Enclave Loader' },
      { ordinal: 3, label: 'Aegis Keystore Daemon' },
      { ordinal: 4, label: 'Aegis Hardware Attestation Engine' },
    ],
  },
  {
    id: 'seq-06',
    name: 'Cobalt Optical Relay',
    originator: 'Cobalt Photonics',
    totalExpectedOrdinals: 4, // Ordinal #3 intentionally missing for Sibling Backfill
    items: [
      { ordinal: 1, label: 'Cobalt Laser Bias Driver' },
      { ordinal: 2, label: 'Matrix Bus Controller' },
      { ordinal: 4, label: 'Cobalt Wavelength Multiplexer' },
    ],
  },
  {
    id: 'seq-07',
    name: 'Northstar Sync Engine',
    originator: 'Northstar Telemetry',
    totalExpectedOrdinals: 4,
    items: [
      { ordinal: 1, label: 'Northstar Phase Lock Loop' },
      { ordinal: 2, label: 'Pulse Diagnostics Kernel' },
      { ordinal: 3, label: 'Northstar Holdover Oscillator' },
      { ordinal: 4, label: 'Northstar Grandmaster Bridge' },
    ],
  },
  {
    id: 'seq-08',
    name: 'Meridian Motion Control',
    originator: 'Meridian Robotics',
    totalExpectedOrdinals: 4,
    items: [
      { ordinal: 0.5, label: 'Meridian Calibration Shim', isFractional: true },
      { ordinal: 1, label: 'Meridian Actuator Telemetry Core' },
      { ordinal: 2, label: 'Meridian Servo Torque Regulator' },
      { ordinal: 3, label: 'Meridian Inverse Kinematics Solver' },
      { ordinal: 4, label: 'Meridian Collision Envelope Monitor' },
    ],
  },
  {
    id: 'seq-09',
    name: 'Stratos Flight Control',
    originator: 'Stratos Avionics',
    totalExpectedOrdinals: 4,
    items: [
      { ordinal: 1, label: 'Stratos Attitude Kalman Module' },
      { ordinal: 2, label: 'Stratos Beacon Transponder' },
      { ordinal: 2.5, label: 'Stratos Altimeter Sync Patch', isFractional: true },
      { ordinal: 3, label: 'Stratos Redundant Bus Voter' },
      { ordinal: 4, label: 'Stratos Airframe Health Recorder' },
    ],
  },
  {
    id: 'seq-10',
    name: 'Helios Power Grid',
    originator: 'Helios Systems',
    totalExpectedOrdinals: 4, // Ordinal #3 intentionally missing for Sibling Backfill
    items: [
      { ordinal: 1, label: 'Helios Voltage Rail Sequencer' },
      { ordinal: 2, label: 'Helios Surge Clamp Controller' },
      { ordinal: 4, label: 'Helios Load Shedding Arbiter' },
    ],
  },
  {
    id: 'seq-11',
    name: 'Kestrel Edge Storage',
    originator: 'Kestrel Dynamics',
    totalExpectedOrdinals: 4,
    items: [
      { ordinal: 1, label: 'Kestrel NVMe Namespace Driver' },
      { ordinal: 2, label: 'Kestrel Wear Leveling Engine' },
      { ordinal: 3, label: 'Kestrel Parity Rebuild Controller' },
      { ordinal: 4, label: 'Kestrel Snapshot Journal Daemon' },
    ],
  },
  {
    id: 'seq-12',
    name: 'Vanguard PCIe Switch',
    originator: 'Vanguard Silicon',
    totalExpectedOrdinals: 4,
    items: [
      { ordinal: 1, label: 'Vanguard Link Training Firmware' },
      { ordinal: 2, label: 'Vanguard Root Port Multiplexer' },
      { ordinal: 3, label: 'Vanguard AER Interrupt Handler' },
      { ordinal: 4, label: 'Vanguard DMA Remapping Engine' },
    ],
  },
  {
    id: 'seq-13',
    name: 'Aegis Network Firewall',
    originator: 'Aegis Embedded',
    totalExpectedOrdinals: 4,
    items: [
      { ordinal: 1, label: 'Aegis Packet Filter Microcode' },
      { ordinal: 2, label: 'Aegis TLS Offload Accelerator' },
      { ordinal: 3, label: 'Aegis Zero Trust Identity Proxy' },
      { ordinal: 4, label: 'Aegis Intrusion Signature Daemon' },
    ],
  },
  {
    id: 'seq-14',
    name: 'Cobalt Transceiver Core',
    originator: 'Cobalt Photonics',
    totalExpectedOrdinals: 4,
    items: [
      { ordinal: 1, label: 'Cobalt Photodiode Gain Stage' },
      { ordinal: 2, label: 'Cobalt Forward Error Corrector' },
      { ordinal: 3, label: 'Cobalt Clock Recovery Module' },
      { ordinal: 4, label: 'Cobalt Optical Power Monitor' },
    ],
  },
  {
    id: 'seq-15',
    name: 'Northstar Sensor Fusion',
    originator: 'Northstar Telemetry',
    totalExpectedOrdinals: 4,
    items: [
      { ordinal: 1, label: 'Northstar IMU Calibration Driver' },
      { ordinal: 2, label: 'Northstar Barometric Filter Core' },
      { ordinal: 3, label: 'Northstar GNSS Discipline Engine' },
      { ordinal: 4, label: 'Northstar State Estimator Bus' },
    ],
  },
  {
    id: 'seq-16',
    name: 'Meridian Lidar Array',
    originator: 'Meridian Robotics',
    totalExpectedOrdinals: 4,
    items: [
      { ordinal: 1, label: 'Meridian Pulse Trigger Unit' },
      { ordinal: 2, label: 'Meridian Point Cloud Classifier' },
      { ordinal: 3, label: 'Meridian Mirror Scan Regulator' },
      { ordinal: 4, label: 'Meridian Depth Frame Compressor' },
    ],
  },
  {
    id: 'seq-17',
    name: 'Stratos Cabin Telemetry',
    originator: 'Stratos Avionics',
    totalExpectedOrdinals: 4,
    items: [
      { ordinal: 1, label: 'Stratos Pressure Valve Controller' },
      { ordinal: 2, label: 'Stratos Environmental Sensor Hub' },
      { ordinal: 3, label: 'Stratos Airflow Balance Monitor' },
      { ordinal: 4, label: 'Stratos Cabin Alert Multiplexer' },
    ],
  },
  {
    id: 'seq-18',
    name: 'Helios Cooling Loop',
    originator: 'Helios Systems',
    totalExpectedOrdinals: 4,
    items: [
      { ordinal: 1, label: 'Helios Coolant Pump Governor' },
      { ordinal: 2, label: 'Helios Radiator Fan Controller' },
      { ordinal: 3, label: 'Helios Thermal Gradient Analyzer' },
      { ordinal: 4, label: 'Helios Leak Detection Sentinel' },
    ],
  },
  {
    id: 'seq-19',
    name: 'Kestrel RF Modem',
    originator: 'Kestrel Dynamics',
    totalExpectedOrdinals: 4,
    items: [
      { ordinal: 1, label: 'Kestrel Baseband Modulation Core' },
      { ordinal: 2, label: 'Kestrel Antenna Beamformer' },
      { ordinal: 3, label: 'Kestrel Spectrum Allocation Engine' },
      { ordinal: 4, label: 'Kestrel Link Margin Telemetry' },
    ],
  },
  {
    id: 'seq-20',
    name: 'Vanguard Memory Controller',
    originator: 'Vanguard Silicon',
    totalExpectedOrdinals: 4,
    items: [
      { ordinal: 1, label: 'Vanguard DDR5 Training Engine' },
      { ordinal: 2, label: 'Vanguard ECC Scrubbing Daemon' },
      { ordinal: 3, label: 'Vanguard Bank Interleave Scheduler' },
      { ordinal: 4, label: 'Vanguard Rowhammer Mitigation Unit' },
    ],
  },
  {
    id: 'seq-21',
    name: 'Aegis Secure Bootchain',
    originator: 'Aegis Embedded',
    totalExpectedOrdinals: 4,
    items: [
      { ordinal: 1, label: 'Aegis Immutable ROM Anchor' },
      { ordinal: 2, label: 'Aegis Signature Verification Stub' },
      { ordinal: 3, label: 'Aegis Measured Boot Register' },
      { ordinal: 4, label: 'Aegis Recovery Image Loader' },
    ],
  },
  {
    id: 'seq-22',
    name: 'Cobalt Fiber Switch',
    originator: 'Cobalt Photonics',
    totalExpectedOrdinals: 4,
    items: [
      { ordinal: 1, label: 'Cobalt Ingress Port Classifier' },
      { ordinal: 2, label: 'Cobalt Optical Crossconnect Matrix' },
      { ordinal: 3, label: 'Cobalt Egress Queue Shaper' },
      { ordinal: 4, label: 'Cobalt Telemetry Mirror Daemon' },
    ],
  },
  {
    id: 'seq-23',
    name: 'Northstar Edge Gateway',
    originator: 'Northstar Telemetry',
    totalExpectedOrdinals: 4,
    items: [
      { ordinal: 1, label: 'Northstar Protocol Bridge Core' },
      { ordinal: 2, label: 'Northstar MQTT Broker Relay' },
      { ordinal: 3, label: 'Northstar Bandwidth Throttler' },
      { ordinal: 4, label: 'Northstar Failover Route Manager' },
    ],
  },
  {
    id: 'seq-24',
    name: 'Meridian Power Electronics',
    originator: 'Meridian Robotics',
    totalExpectedOrdinals: 4,
    items: [
      { ordinal: 1, label: 'Meridian Inverter Gate Driver' },
      { ordinal: 2, label: 'Meridian Regenerative Brake Unit' },
      { ordinal: 3, label: 'Meridian Battery Cell Balancer' },
      { ordinal: 4, label: 'Meridian Current Limiter Module' },
    ],
  },
  {
    id: 'seq-25',
    name: 'Stratos Navigation Radar',
    originator: 'Stratos Avionics',
    totalExpectedOrdinals: 4,
    items: [
      { ordinal: 1, label: 'Stratos Pulse Compression Core' },
      { ordinal: 2, label: 'Stratos Doppler Clutter Filter' },
      { ordinal: 3, label: 'Stratos Terrain Mapping Processor' },
      { ordinal: 4, label: 'Stratos Weather Cell Tracker' },
    ],
  },
];

const STANDALONE_SEEDS: StandaloneSeed[] = [
  { id: 'std-01', label: 'Helios EEPROM Flasher Utility', originator: 'Helios Systems' },
  { id: 'std-02', label: 'Kestrel JTAG Boundary Scanner', originator: 'Kestrel Dynamics' },
  { id: 'std-03', label: 'Vanguard Silicon Fuse Programmer', originator: 'Vanguard Silicon' },
  { id: 'std-04', label: 'Aegis Hardware Entropy Validator', originator: 'Aegis Embedded' },
  { id: 'std-05', label: 'Northstar Packet Capture Inspector', originator: 'Northstar Telemetry' },
  { id: 'std-06', label: 'Meridian Field Calibration Console', originator: 'Meridian Robotics' },
  { id: 'std-07', label: 'Cobalt Optical Attenuation Meter', originator: 'Cobalt Photonics' },
  { id: 'std-08', label: 'Stratos Blackbox Log Extractor', originator: 'Stratos Avionics' },
  { id: 'std-09', label: 'Helios Rack Power Diagnostic Tool', originator: 'Helios Systems' },
  { id: 'std-10', label: 'Kestrel Serial Console Multiplexer', originator: 'Kestrel Dynamics' },
];

export function createEnterpriseCatalog(): CatalogStore {
  const sequences: CatalogSequence[] = [];
  const items: CatalogItem[] = [];

  for (const seed of SEQUENCE_SEEDS) {
    const normSeqName = normalizeText(seed.name);
    const normOrig = normalizeOriginator(seed.originator) ?? 'unknown';

    sequences.push({
      id: seed.id,
      name: seed.name,
      normalizedName: normSeqName,
      originator: seed.originator,
      normalizedOriginator: normOrig,
      totalExpectedOrdinals: seed.totalExpectedOrdinals,
    });

    for (const itemSeed of seed.items) {
      const ordSlug = String(itemSeed.ordinal).replace('.', '_');
      items.push({
        id: `item-${seed.id}-${ordSlug}`,
        label: itemSeed.label,
        normalizedLabel: normalizeText(itemSeed.label),
        originator: seed.originator,
        normalizedOriginator: normOrig,
        sequenceId: seed.id,
        ordinal: itemSeed.ordinal,
        isFractional: itemSeed.isFractional ?? !Number.isInteger(itemSeed.ordinal),
        isFoundationalRoot: itemSeed.isFoundationalRoot,
        aliases: itemSeed.aliases ? [...itemSeed.aliases] : undefined,
      });
    }
  }

  for (const std of STANDALONE_SEEDS) {
    items.push({
      id: std.id,
      label: std.label,
      normalizedLabel: normalizeText(std.label),
      originator: std.originator,
      normalizedOriginator: normalizeOriginator(std.originator) ?? 'unknown',
      sequenceId: null,
      ordinal: null,
      aliases: std.aliases ? [...std.aliases] : undefined,
    });
  }

  return { sequences, items };
}

export const ENTERPRISE_CATALOG: CatalogStore = createEnterpriseCatalog();
