# Repository Status & Scope Notice

This repository contains the architectural white paper and a clean-room, domain-agnostic reference implementation of **Project Sequence: Automated Metadata Resolution Engine**, including:

- A pure TypeScript 4-stage resolution engine (`src/engine/`) with deterministic parsing, length-aware fuzzy & Damerau-Levenshtein matching, Stage 2M 2-source consensus, fault-tolerant waterfall simulation, and Stage 4 Sequential Gap Analysis with sibling backfill.
- Synthetic Enterprise Hardware & Firmware Release Sequence datasets and deterministic zero-network mock providers (`src/data/`).
- A real PostgreSQL 16 (`pg_trgm` GiST indexing, `23505` collision handling, and `anon_reader` Row-Level Security lockdown) verification harness (`db/`, `docker-compose.yml`, `tests/integration/`).
- A 100% client-side static interactive browser demo (`index.html`, `src/web/`).

Production external connectors, live upstream API credentials, operational admin deployments, and proprietary datasets remain private and are intentionally excluded from this public reference repository.
