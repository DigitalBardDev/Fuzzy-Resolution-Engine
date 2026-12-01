import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkTitleSimilarity, handleUniqueConstraintCollision, normalizeOriginator, normalizeText } from '../../src/engine/index.js';
import type { CatalogItem } from '../../src/engine/types.js';

const ADMIN_DATABASE_URL =
  process.env.DATABASE_URL ?? 'postgres://postgres:postgres@127.0.0.1:5439/project_sequence';

const ANON_DATABASE_URL =
  process.env.ANON_DATABASE_URL ??
  buildAnonConnectionUrl(ADMIN_DATABASE_URL);

const IS_CI = process.env.CI === 'true';

function buildAnonConnectionUrl(adminUrl: string): string {
  const parsed = new URL(adminUrl);
  parsed.username = 'anon_reader';
  parsed.password = 'anon_reader_pass';
  return parsed.toString();
}

async function checkPostgresReachable(connectionString: string): Promise<{ reachable: boolean; error?: string }> {
  const probe = new Client({ connectionString, connectionTimeoutMillis: 3000 });
  try {
    await probe.connect();
    await probe.query('SELECT 1');
    return { reachable: true };
  } catch (err) {
    return {
      reachable: false,
      error: err instanceof Error ? err.message : String(err),
    };
  } finally {
    await probe.end().catch(() => undefined);
  }
}

describe('PostgreSQL pg_trgm, 23505 Collision & RLS Integration Harness', () => {
  let adminClient: Client | null = null;
  let pgAvailable = false;

  beforeAll(async () => {
    const probe = await checkPostgresReachable(ADMIN_DATABASE_URL);
    if (!probe.reachable) {
      if (IS_CI) {
        throw new Error(
          `PostgreSQL integration database is unreachable in CI (${ADMIN_DATABASE_URL}): ${probe.error}`,
        );
      }
      console.warn(
        `[postgres.integration.test] Skipping PostgreSQL integration tests locally (database unreachable at ${ADMIN_DATABASE_URL}). Start Postgres with "docker compose up -d" to run them.`,
      );
      return;
    }

    pgAvailable = true;
    adminClient = new Client({ connectionString: ADMIN_DATABASE_URL });
    await adminClient.connect();
  });

  afterAll(async () => {
    if (adminClient) {
      await adminClient.end();
    }
  });

  it('ranks a typo-ridden multi-term firmware label above a single-word prefix trap via real pg_trgm fuzzy_search_entities()', async (ctx) => {
    if (!pgAvailable || !adminClient) {
      ctx.skip();
      return;
    }

    // Arrange
    const typoQuery = 'therml watchdog controler';

    // Act
    const result = await adminClient.query<{
      id: string;
      label: string;
      normalized_label: string;
      similarity_score: number;
      length_ratio: number;
    }>('SELECT * FROM public.fuzzy_search_entities($1, $2)', [typoQuery, 10]);

    // Assert
    expect(result.rows.length).toBeGreaterThanOrEqual(1);
    const topMatch = result.rows[0]!;
    expect(topMatch.id).toBe('item-seq-01-3');
    expect(topMatch.label).toBe('Thermal Watchdog Controller');
    expect(topMatch.similarity_score).toBeGreaterThan(0.45);

    const trapRow = result.rows.find((row) => row.id === 'trap-thermal');
    if (trapRow) {
      expect(topMatch.similarity_score).toBeGreaterThan(trapRow.similarity_score);
    }

    // Verify engine's length-aware check also rejects the single-word prefix trap
    const targetCompat = checkTitleSimilarity(typoQuery, topMatch.normalized_label);
    const trapCompat = checkTitleSimilarity(typoQuery, 'thermal');
    expect(targetCompat.compatible).toBe(true);
    expect(trapCompat.compatible).toBe(false);
  });

  it('triggers real Postgres 23505 on duplicate (sequence_id, ordinal) and resolves alias vs manual_review via engine handler', async (ctx) => {
    if (!pgAvailable || !adminClient) {
      ctx.skip();
      return;
    }

    // Arrange: fetch existing occupant at (seq-01, 3.00)
    const occupantResult = await adminClient.query<{
      id: string;
      label: string;
      normalized_label: string;
      originator: string;
      normalized_originator: string;
      sequence_id: string;
      ordinal: string;
    }>(
      'SELECT id, label, normalized_label, originator, normalized_originator, sequence_id, ordinal FROM public.items WHERE sequence_id = $1 AND ordinal = $2',
      ['seq-01', 3],
    );

    expect(occupantResult.rows).toHaveLength(1);
    const row = occupantResult.rows[0]!;
    const existingItem: CatalogItem = {
      id: row.id,
      label: row.label,
      normalizedLabel: row.normalized_label,
      originator: row.originator,
      normalizedOriginator: row.normalized_originator,
      sequenceId: row.sequence_id,
      ordinal: Number(row.ordinal),
    };

    // Act: attempt duplicate (sequence_id, ordinal) insert to trigger real Postgres 23505
    let caughtErrorCode: string | undefined;
    try {
      await adminClient.query(
        `INSERT INTO public.items (id, label, normalized_label, originator, normalized_originator, sequence_id, ordinal)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          'test-collision-tmp',
          'Thermal Watchdog Controller Gen2',
          normalizeText('Thermal Watchdog Controller Gen2'),
          'Helios Systems',
          normalizeOriginator('Helios Systems'),
          'seq-01',
          3,
        ],
      );
    } catch (err: unknown) {
      if (err && typeof err === 'object' && 'code' in err) {
        caughtErrorCode = String((err as { code?: unknown }).code);
      }
    } finally {
      // Defensive cleanup in case anything ever inserted
      await adminClient.query('DELETE FROM public.items WHERE id = $1', ['test-collision-tmp']);
    }

    // Assert: Postgres returned unique_violation (23505)
    expect(caughtErrorCode).toBe('23505');

    // Assert: engine collision handler auto-resolves similar alias & flags divergent label
    const aliasResolution = handleUniqueConstraintCollision(
      existingItem,
      'Thermal Watchdog Controller Gen2',
    );
    expect(aliasResolution.action).toBe('alias_resolved');
    expect(aliasResolution.similarity).toBeGreaterThanOrEqual(0.65);

    const divergentResolution = handleUniqueConstraintCollision(
      existingItem,
      'Quantum Flux Capacitor Array',
    );
    expect(divergentResolution.action).toBe('manual_review');
    expect(divergentResolution.similarity).toBeLessThan(0.65);
  });

  it('enforces RLS lockdown for anon_reader: allows catalog SELECT, hides telemetry_logs, and rejects INSERT', async (ctx) => {
    if (!pgAvailable || !adminClient) {
      ctx.skip();
      return;
    }

    // Arrange: verify superuser can see the seeded sentinel row in telemetry_logs
    const adminTelemetry = await adminClient.query('SELECT id, run_id FROM public.telemetry_logs');
    expect(adminTelemetry.rows.length).toBeGreaterThanOrEqual(1);

    const anonClient = new Client({ connectionString: ANON_DATABASE_URL });
    await anonClient.connect();

    try {
      // Act & Assert 1: anon_reader CAN read public.items and public.sequences
      const itemsRes = await anonClient.query('SELECT id, label FROM public.items');
      expect(itemsRes.rows.length).toBeGreaterThanOrEqual(5);

      const seqRes = await anonClient.query('SELECT id, name FROM public.sequences');
      expect(seqRes.rows.length).toBeGreaterThanOrEqual(3);

      // Act & Assert 2: anon_reader CANNOT see telemetry_logs rows under RLS (0 rows or permission denied)
      let telemetryRows = -1;
      let telemetryDenied = false;
      try {
        const telRes = await anonClient.query('SELECT * FROM public.telemetry_logs');
        telemetryRows = telRes.rows.length;
      } catch (err: unknown) {
        if (err && typeof err === 'object' && 'code' in err) {
          telemetryDenied = (err as { code?: unknown }).code === '42501';
        }
      }
      expect(telemetryRows === 0 || telemetryDenied).toBe(true);

      // Act & Assert 3: anon_reader INSERT into public.items is rejected
      let insertRejected = false;
      let insertErrorCode: string | undefined;
      try {
        await anonClient.query(
          `INSERT INTO public.items (id, label, normalized_label, originator, normalized_originator)
           VALUES ('anon-unauthorized-item', 'Injected Payload', 'injected payload', 'Rogue Vendor', 'rogue vendor')`,
        );
      } catch (err: unknown) {
        insertRejected = true;
        if (err && typeof err === 'object' && 'code' in err) {
          insertErrorCode = String((err as { code?: unknown }).code);
        }
      }
      expect(insertRejected).toBe(true);
      // 42501 = insufficient_privilege (or RLS violation)
      expect(insertErrorCode).toBe('42501');
    } finally {
      await anonClient.end();
    }
  });
});
