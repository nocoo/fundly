# Fundly

Fund/ETF/stock/macro research: Bun collectors (`src/`), SQLite, Vite/React/Basalt UI (`apps/web/`), Hono API (`apps/worker/`, jp4 Docker).
Docs: [README](README.md) · [Index](docs/README.md) · [Arch](docs/01-ARCHITECTURE.md) · [UI](docs/06-ARCH-UI.md) · [Auth](docs/10-AUTH.md) · [Collab](docs/18-COLLABORATION.md) · [jp4](docs/19-JP4-DEPLOY.md) · [Retrospective](Retrospective.md)

## Commands & Pitfalls

- Install root, `apps/web`, `apps/worker` (3 `bun.lock`); use `bun run db:init` for an empty DB (never run collectors to test).
- `bun run dev:all` (`:7044`/`:7045`); login needs `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `SESSION_SECRET`, `ALLOWED_EMAILS`.
- `bun run test:e2e` (`L4`) needs `bun run build:web` first (`apps/worker/static/`); `L3`: `bun test apps/worker/scripts/*-api.test.ts`.
- `bun run release` (authorized) syncs root/app/runtime versions, changelog, and tag.

## Invariants

- **Stack**: Bun/ESM, `bun:sqlite`, `fetch`, `bun test`, Biome only (no Node SQLite/Vitest/Jest). Split collector (`src/`) & `apps/` commits.
- **Runtime**: jp4 Docker (`/data/fundly/data` -> `/data`); browsing read-only, backup/restore writes explicitly. Pure ViewModels.
- **Deprecated**: Keep `railway.toml`/[09-RAILWAY.md](docs/09-RAILWAY.md) rollback-only; never `railway up`, Worker, or D1 (`deploy:web`/`import:d1`).
- **Auth**: Google OAuth/PKCE, fail-closed auth (`ALLOWED_EMAILS` empty allows all Google accounts), separate `AUTH_DB_PATH`.
- **Collection**: `HITHINK_FINANCE_API_KEY` server-only. Use Eastmoney `pingzhongdata.js` (5 QPS, explicit starts); no fabricated scale claims.
- **Data**: Upsert mutable tables (`INSERT OR IGNORE` freezes rows); releases never populate prod SQLite; never commit DBs/backups.
- **Ops & docs**: `pipeline.yml` owns jp4 CD; restart after DB swap & check `/api/live`. Number Chinese docs (UPPER-HYPHEN) in `docs/README.md`.

## Quality Exceptions

Follows `system1-quality` ([quality-slots.yml](.github/workflows/quality-slots.yml)).

- `L2`: `N/A` (in `L1`/`L3`); `L1` >=80% floor & local hooks: `planned`; docs/claims review: `manual`.

## Resources & Isolation

| Lane | Endpoint | Boundary |
| --- | --- | --- |
| Dev | `https://fundly.dev.hexly.ai` (`:7044`/`:7045`) | Local `FUNDLY_SQLITE` (`data/fundly.db`) + `AUTH_DB_PATH` |
| Tests | Temp SQLite + ephemeral ports | Validate test context before writes; no CF test resources |
| Prod | `https://fundly.hexly.ai` (`:17040`) | Read-only unless authorized; Railway rollback-only |
