# Database

`schema.sql` is the canonical development schema for Forecast Alchemy.

Older exploratory, repair, and migration scripts are preserved under:

- `database/legacy-schemas/`
- `database/legacy-root-scripts/`

Those legacy files are reference material only. Do not use them as the active
setup path unless they have been reviewed and converted into a named migration.

## Configure

Copy `.env.example` to `.env` and set either:

- `DATABASE_URL`, or
- `PGHOST`, `PGPORT`, `PGDATABASE`, `PGUSER`, and `PGPASSWORD`

The app, worker, database initializer, and database inspection script all use
the same connection settings.

## Initialize

Create the target PostgreSQL database first, then run:

```bash
npm run init:db
```

This executes:

```text
database/schema.sql
```

## Docker

For local development, start PostgreSQL with:

```bash
docker compose up -d postgres
```

The service uses the `PG*` values from `.env`, with development fallbacks that
match `.env.example`. Data is stored in the named Docker volume
`forecast-alchemy-studio_forecast_alchemy_postgres_data`.

## Inspect

Use this whenever the app behaves strangely and you need to know what is really
in the database:

```bash
npm run db:inspect
```

To inspect one table's columns:

```bash
npm run db:inspect -- datasets
```

The command prints connection information, core table presence, row counts, and
table columns. This is intentionally CLI-friendly so AI-assisted debugging can
check database state directly instead of inferring from code.
