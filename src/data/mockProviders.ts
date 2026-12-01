import { normalizeText } from '../engine/parser.js';
import type {
  BackfillSibling,
  CatalogSequence,
  CatalogStore,
  ExternalLookupResult,
  ExternalProviders,
  ExternalRegistryRecord,
  ParsedInputLine,
  WaterfallResolution,
} from '../engine/types.js';

/**
 * Deterministic Stage 2 translations for subtitle-heavy or localized variants
 * (maps to existing canonical catalog entries in Pass 2 or new entries for Stage 3).
 */
const STAGE2_TRANSLATIONS: Record<string, ExternalLookupResult> = {
  // Maps to existing catalog records (Pass 2 database cross-reference)
  'helios thermal watchdog subsystem emea localized build': {
    found: true,
    canonicalLabel: 'Thermal Watchdog Controller',
    canonicalOriginator: 'Helios Systems',
    sequenceName: 'Apex Core Firmware',
    ordinal: 3,
  },
  'kestrel packet shaper field telemetry extended variant': {
    found: true,
    canonicalLabel: 'Kestrel Packet Shaper',
    canonicalOriginator: 'Kestrel Dynamics',
    sequenceName: 'Kestrel Telemetry Bus',
    ordinal: 1,
  },
  'stratos attitude kalman module avionics export variant': {
    found: true,
    canonicalLabel: 'Stratos Attitude Kalman Module',
    canonicalOriginator: 'Stratos Avionics',
    sequenceName: 'Stratos Flight Control',
    ordinal: 1,
  },
  // Newly identified valid hardware entities -> forwarded to Stage 3 Waterfall
  'helios quantum clock governor': {
    found: true,
    canonicalLabel: 'Helios Quantum Clock Governor',
    canonicalOriginator: 'Helios Systems',
    sequenceName: 'Apex Core Firmware',
    ordinal: 5,
  },
  'kestrel edge telemetry probe': {
    found: true,
    canonicalLabel: 'Kestrel Edge Telemetry Probe',
    canonicalOriginator: 'Kestrel Dynamics',
    sequenceName: 'Kestrel Telemetry Bus',
    ordinal: 5,
  },
  'vanguard thermal interposer': {
    found: true,
    canonicalLabel: 'Vanguard Thermal Interposer',
    canonicalOriginator: 'Vanguard Silicon',
    sequenceName: 'Vanguard Silicon Fabric',
    ordinal: 5,
  },
  'helios twc 300 subsystem alias': {
    found: true,
    canonicalLabel: 'Thermal Watchdog Controller Gen2',
    canonicalOriginator: 'Helios Systems',
    sequenceName: 'Apex Core Firmware',
    ordinal: 3,
  },
  'quantum flux capacitor array': {
    found: true,
    canonicalLabel: 'Quantum Flux Capacitor Array',
    canonicalOriginator: 'Helios Systems',
    sequenceName: 'Apex Core Firmware',
    ordinal: 3,
  },
  'meridian standalone torque utility': {
    found: true,
    canonicalLabel: 'Meridian Standalone Torque Utility',
    canonicalOriginator: 'Meridian Robotics',
    sequenceName: null,
    ordinal: null,
  },
};

/**
 * Deterministic Stage 2M label-alone registries covering all 3 consensus branches:
 * - Catalog originator corroborated (Thermal Watchdog Controller, Aegis Secure Enclave Loader)
 * - Ingested originator corroborated (Meridian Actuator Telemetry Core -> Cobalt Photonics)
 * - Uncorroborated / ambiguous (Stratos Beacon Transponder -> [])
 */
const LABEL_ALONE_REGISTRY: Record<string, ExternalRegistryRecord[]> = {
  'thermal watchdog controller': [
    {
      label: 'Thermal Watchdog Controller',
      originator: 'Helios Systems',
      sequenceName: 'Apex Core Firmware',
      ordinal: 3,
      source: 'primary_hardware_registry',
    },
  ],
  'aegis secure enclave loader': [
    {
      label: 'Aegis Secure Enclave Loader',
      originator: 'Aegis Embedded',
      sequenceName: 'Aegis Vault Firmware',
      ordinal: 2,
      source: 'semantic_knowledge_graph',
    },
  ],
  'meridian actuator telemetry core': [
    {
      label: 'Meridian Actuator Telemetry Core',
      originator: 'Cobalt Photonics',
      sequenceName: 'Cobalt Optical Relay',
      ordinal: 5,
      source: 'secondary_catalog_registry',
    },
  ],
  'stratos beacon transponder': [],
};

/**
 * Deterministic Stage 3 5-tier waterfall resolutions.
 */
const WATERFALL_REGISTRY: Record<string, WaterfallResolution> = {
  'helios quantum clock governor': {
    resolved: true,
    tierUsed: 'tier1_semantic_graph',
    canonicalLabel: 'Helios Quantum Clock Governor',
    canonicalOriginator: 'Helios Systems',
    sequenceId: 'seq-01',
    sequenceName: 'Apex Core Firmware',
    ordinal: 5,
  },
  'kestrel edge telemetry probe': {
    resolved: true,
    tierUsed: 'tier2_primary_rest',
    canonicalLabel: 'Kestrel Edge Telemetry Probe',
    canonicalOriginator: 'Kestrel Dynamics',
    sequenceId: 'seq-03',
    sequenceName: 'Kestrel Telemetry Bus',
    ordinal: 5,
  },
  'vanguard thermal interposer': {
    resolved: true,
    tierUsed: 'tier3_secondary_registry',
    canonicalLabel: 'Vanguard Thermal Interposer',
    canonicalOriginator: 'Vanguard Silicon',
    sequenceId: 'seq-04',
    sequenceName: 'Vanguard Silicon Fabric',
    ordinal: 5,
  },
  'helios twc 300 subsystem alias': {
    resolved: true,
    tierUsed: 'tier4_schema_scraper',
    canonicalLabel: 'Thermal Watchdog Controller Gen2',
    canonicalOriginator: 'Helios Systems',
    sequenceId: 'seq-01',
    sequenceName: 'Apex Core Firmware',
    ordinal: 3, // Collides with Thermal Watchdog Controller (sim >= 0.65 -> alias auto-resolved)
  },
  'quantum flux capacitor array': {
    resolved: true,
    tierUsed: 'tier5_llm_inference',
    canonicalLabel: 'Quantum Flux Capacitor Array',
    canonicalOriginator: 'Helios Systems',
    sequenceId: 'seq-01',
    sequenceName: 'Apex Core Firmware',
    ordinal: 3, // Collides with Thermal Watchdog Controller (divergent -> manual_review)
  },
  'meridian standalone torque utility': {
    resolved: true,
    tierUsed: 'tier2_primary_rest',
    canonicalLabel: 'Meridian Standalone Torque Utility',
    canonicalOriginator: 'Meridian Robotics',
    sequenceId: null,
    sequenceName: null,
    ordinal: null,
  },
  'meridian actuator telemetry core': {
    resolved: true,
    tierUsed: 'tier3_secondary_registry',
    canonicalLabel: 'Meridian Actuator Telemetry Core',
    canonicalOriginator: 'Cobalt Photonics',
    sequenceId: 'seq-06',
    sequenceName: 'Cobalt Optical Relay',
    ordinal: 5,
  },
};

/**
 * Authoritative missing sibling records for Stage 4 Auto-Heal Sibling Backfill.
 */
const BACKFILL_CATALOG: Record<string, BackfillSibling[]> = {
  'seq-04': [
    {
      id: 'item-seq-04-2',
      label: 'Vanguard Lane Arbitrator',
      originator: 'Vanguard Silicon',
      sequenceId: 'seq-04',
      ordinal: 2,
    },
  ],
  'seq-06': [
    {
      id: 'item-seq-06-3',
      label: 'Cobalt Dispersion Equalizer',
      originator: 'Cobalt Photonics',
      sequenceId: 'seq-06',
      ordinal: 3,
    },
  ],
  'seq-10': [
    {
      id: 'item-seq-10-3',
      label: 'Helios Harmonic Balancer',
      originator: 'Helios Systems',
      sequenceId: 'seq-10',
      ordinal: 3,
    },
  ],
};

function looksLikeCorruptedNoise(raw: string, normalized: string): boolean {
  if (!normalized || normalized.length < 3) {
    return true;
  }
  if (/0x[0-9a-f]{4,}|corrupt|null_segment|garbage|dma_overflow|\?\?\?/i.test(raw)) {
    return true;
  }
  const words = normalized.split(' ').filter(Boolean);
  // Single-word fragments cannot be reliably promoted via external fallback
  if (words.length === 1) {
    return true;
  }
  return false;
}

export function createDeterministicMockProviders(): ExternalProviders {
  return {
    async lookupPrimaryAndFallback(line: ParsedInputLine): Promise<ExternalLookupResult> {
      const key = normalizeText(line.label);
      const exact = STAGE2_TRANSLATIONS[key];
      if (exact) {
        return { ...exact };
      }

      // Also inspect originalTitle normalized in case noise-stripping trimmed a version token
      const origKey = normalizeText(line.originalTitle);
      const origMatch = STAGE2_TRANSLATIONS[origKey];
      if (origMatch) {
        return { ...origMatch };
      }

      if (looksLikeCorruptedNoise(line.rawLine, key)) {
        return { found: false, isUnrecognizableNoise: true };
      }

      return { found: false, isUnrecognizableNoise: false };
    },

    async queryRegistriesByLabelAlone(label: string): Promise<ExternalRegistryRecord[]> {
      const key = normalizeText(label);
      const records = LABEL_ALONE_REGISTRY[key];
      return records ? records.map((r) => ({ ...r })) : [];
    },

    async runWaterfall(
      originalTitle: string,
      originator: string | null,
      _catalog: CatalogStore,
    ): Promise<WaterfallResolution> {
      const origNorm = normalizeText(originalTitle);
      const exact = WATERFALL_REGISTRY[origNorm];
      if (exact) {
        return {
          ...exact,
          canonicalOriginator: originator ?? exact.canonicalOriginator,
        };
      }

      // Strip trailing " by <originator>" from originalTitle when checking registry keys
      const strippedBy = normalizeText(originalTitle.replace(/\s+by\s+.+$/i, ''));
      const strippedMatch = WATERFALL_REGISTRY[strippedBy];
      if (strippedMatch) {
        return {
          ...strippedMatch,
          canonicalOriginator: originator ?? strippedMatch.canonicalOriginator,
        };
      }

      return {
        resolved: false,
        tierUsed: 'tier5_llm_inference',
        reason: 'no_external_consensus_found',
      };
    },

    async fetchMissingSiblings(
      sequence: CatalogSequence,
      existingOrdinals: number[],
    ): Promise<BackfillSibling[]> {
      const candidates = BACKFILL_CATALOG[sequence.id] ?? [];
      return candidates
        .filter((sib) => !existingOrdinals.includes(sib.ordinal))
        .map((sib) => ({ ...sib }));
    },
  };
}
