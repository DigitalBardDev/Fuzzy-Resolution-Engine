-- Project Sequence: PostgreSQL pg_trgm & Row-Level Security (RLS) Verification Schema
-- Domain-agnostic synthetic enterprise hardware & firmware catalog

CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE TABLE IF NOT EXISTS public.sequences (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL CHECK (char_length(name) <= 300),
    normalized_name TEXT NOT NULL CHECK (char_length(normalized_name) <= 300),
    originator TEXT NOT NULL CHECK (char_length(originator) <= 300),
    normalized_originator TEXT NOT NULL CHECK (char_length(normalized_originator) <= 300),
    total_expected_ordinals INT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.items (
    id TEXT PRIMARY KEY,
    label TEXT NOT NULL CHECK (char_length(label) <= 300),
    normalized_label TEXT NOT NULL CHECK (char_length(normalized_label) <= 300),
    originator TEXT NOT NULL CHECK (char_length(originator) <= 300),
    normalized_originator TEXT NOT NULL CHECK (char_length(normalized_originator) <= 300),
    sequence_id TEXT REFERENCES public.sequences(id) ON DELETE SET NULL,
    ordinal NUMERIC(8, 2),
    is_fractional BOOLEAN NOT NULL DEFAULT FALSE,
    is_foundational_root BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT unique_sequence_ordinal UNIQUE (sequence_id, ordinal)
);

CREATE TABLE IF NOT EXISTS public.pending_items_staging (
    id SERIAL PRIMARY KEY,
    original_title TEXT NOT NULL CHECK (char_length(original_title) <= 300),
    originator TEXT CHECK (originator IS NULL OR char_length(originator) <= 300),
    status TEXT NOT NULL DEFAULT 'pending',
    notes TEXT CHECK (notes IS NULL OR char_length(notes) <= 300),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.telemetry_logs (
    id SERIAL PRIMARY KEY,
    run_id TEXT NOT NULL,
    payload_summary TEXT NOT NULL CHECK (char_length(payload_summary) <= 300),
    stage1_hits INT NOT NULL DEFAULT 0,
    webhook_fallbacks INT NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- GiST trigram index for fast KNN fuzzy matching
CREATE INDEX IF NOT EXISTS idx_items_normalized_label_trgm
    ON public.items USING gist (normalized_label gist_trgm_ops);

-- Length-aware pg_trgm fuzzy entity search function
CREATE OR REPLACE FUNCTION public.fuzzy_search_entities(
    query_text TEXT,
    max_results INT DEFAULT 10
)
RETURNS TABLE (
    id TEXT,
    label TEXT,
    normalized_label TEXT,
    originator TEXT,
    sequence_id TEXT,
    ordinal NUMERIC,
    similarity_score REAL,
    length_ratio REAL
)
LANGUAGE sql
STABLE
AS $$
    WITH params AS (
        SELECT trim(regexp_replace(lower(coalesce(query_text, '')), '[^a-z0-9.]+', ' ', 'g')) AS norm_q
    )
    SELECT
        i.id,
        i.label,
        i.normalized_label,
        i.originator,
        i.sequence_id,
        i.ordinal,
        similarity(i.normalized_label, p.norm_q) AS similarity_score,
        CASE
            WHEN greatest(length(i.normalized_label), length(p.norm_q)) = 0 THEN 0::REAL
            ELSE (least(length(i.normalized_label), length(p.norm_q))::REAL /
                  greatest(length(i.normalized_label), length(p.norm_q))::REAL)
        END AS length_ratio
    FROM public.items i
    CROSS JOIN params p
    WHERE p.norm_q <> ''
      AND (
          i.normalized_label % p.norm_q
          OR similarity(i.normalized_label, p.norm_q) >= 0.15
      )
    ORDER BY
        similarity(i.normalized_label, p.norm_q) DESC,
        (least(length(i.normalized_label), length(p.norm_q))::REAL /
         greatest(length(i.normalized_label), length(p.norm_q))::REAL) DESC,
        i.normalized_label <-> p.norm_q ASC
    LIMIT greatest(1, least(coalesce(max_results, 10), 50));
$$;

-- Seed representative synthetic enterprise hardware & firmware sequences
INSERT INTO public.sequences (id, name, normalized_name, originator, normalized_originator, total_expected_ordinals)
VALUES
    ('seq-01', 'Apex Core Firmware', 'apex core firmware', 'Helios Systems', 'helios systems', 4),
    ('seq-02', 'Chronos Telemetry Suite', 'chronos telemetry suite', 'Northstar Telemetry', 'northstar telemetry', 4),
    ('seq-05', 'Aegis Vault Firmware', 'aegis vault firmware', 'Aegis Embedded', 'aegis embedded', 4)
ON CONFLICT (id) DO NOTHING;

-- Seed canonical multi-term targets, homonyms, fractional releases, and single-word prefix traps
INSERT INTO public.items (
    id, label, normalized_label, originator, normalized_originator,
    sequence_id, ordinal, is_fractional, is_foundational_root
)
VALUES
    ('item-seq-01-0_5', 'Apex Preboot Microcode', 'apex preboot microcode', 'Helios Systems', 'helios systems', 'seq-01', 0.50, TRUE, FALSE),
    ('item-seq-01-1', 'Apex Core Firmware', 'apex core firmware', 'Helios Systems', 'helios systems', 'seq-01', 1.00, FALSE, TRUE),
    ('item-seq-01-2', 'Sentinel Bootloader', 'sentinel bootloader', 'Helios Systems', 'helios systems', 'seq-01', 2.00, FALSE, FALSE),
    ('item-seq-01-3', 'Thermal Watchdog Controller', 'thermal watchdog controller', 'Helios Systems', 'helios systems', 'seq-01', 3.00, FALSE, FALSE),
    ('item-seq-01-4', 'Apex Fault Isolation Daemon', 'apex fault isolation daemon', 'Helios Systems', 'helios systems', 'seq-01', 4.00, FALSE, FALSE),
    ('item-seq-02-1', 'Chronos Packet Collector', 'chronos packet collector', 'Northstar Telemetry', 'northstar telemetry', 'seq-02', 1.00, FALSE, FALSE),
    ('item-seq-02-2', 'Chronos Drift Compensator', 'chronos drift compensator', 'Northstar Telemetry', 'northstar telemetry', 'seq-02', 2.00, FALSE, FALSE),
    ('item-seq-05-1', 'Sentinel Bootloader', 'sentinel bootloader', 'Aegis Embedded', 'aegis embedded', 'seq-05', 1.00, FALSE, FALSE),
    ('item-seq-05-2', 'Aegis Secure Enclave Loader', 'aegis secure enclave loader', 'Aegis Embedded', 'aegis embedded', 'seq-05', 2.00, FALSE, FALSE),
    -- Single-word prefix trap candidates to validate length-aware pg_trgm ranking
    ('trap-thermal', 'Thermal', 'thermal', 'Helios Systems', 'helios systems', NULL, NULL, FALSE, FALSE),
    ('trap-sentinel', 'Sentinel', 'sentinel', 'Aegis Embedded', 'aegis embedded', NULL, NULL, FALSE, FALSE),
    ('trap-apex', 'Apex', 'apex', 'Helios Systems', 'helios systems', NULL, NULL, FALSE, FALSE)
ON CONFLICT (id) DO NOTHING;

-- Seed confidential telemetry sentinel row (must never be visible to anon_reader)
INSERT INTO public.telemetry_logs (run_id, payload_summary, stage1_hits, webhook_fallbacks)
VALUES ('sentinel-run-001', 'internal_audit_telemetry_sentinel', 297, 0);

-- Role & Row-Level Security (RLS) Lockdown
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon_reader') THEN
        CREATE ROLE anon_reader LOGIN PASSWORD 'anon_reader_pass';
    END IF;
END
$$;

ALTER TABLE public.sequences ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pending_items_staging ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.telemetry_logs ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.sequences, public.items, public.pending_items_staging, public.telemetry_logs FROM PUBLIC;
REVOKE ALL ON public.sequences, public.items, public.pending_items_staging, public.telemetry_logs FROM anon_reader;

GRANT USAGE ON SCHEMA public TO anon_reader;
GRANT SELECT ON public.sequences, public.items, public.telemetry_logs TO anon_reader;
GRANT EXECUTE ON FUNCTION public.fuzzy_search_entities(TEXT, INT) TO anon_reader;

DROP POLICY IF EXISTS anon_select_sequences ON public.sequences;
CREATE POLICY anon_select_sequences
    ON public.sequences
    FOR SELECT
    TO anon_reader
    USING (true);

DROP POLICY IF EXISTS anon_select_items ON public.items;
CREATE POLICY anon_select_items
    ON public.items
    FOR SELECT
    TO anon_reader
    USING (true);

-- Explicitly deny anon_reader from reading any telemetry_logs rows under RLS
DROP POLICY IF EXISTS anon_deny_telemetry ON public.telemetry_logs;
CREATE POLICY anon_deny_telemetry
    ON public.telemetry_logs
    FOR SELECT
    TO anon_reader
    USING (false);

-- Explicitly deny anon_reader from reading or mutating staging rows
DROP POLICY IF EXISTS anon_deny_staging ON public.pending_items_staging;
CREATE POLICY anon_deny_staging
    ON public.pending_items_staging
    FOR ALL
    TO anon_reader
    USING (false)
    WITH CHECK (false);
