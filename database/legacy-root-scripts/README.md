# Legacy Root Database Scripts

This folder contains database scripts that previously lived in the project root.
They appear to be one-off repair, inspection, migration, reset, and test-data
helpers from earlier development passes.

They are preserved for reference, but they should not be treated as the active
database migration system.

Current active schema entry points are:

- `src/backend/init-postgres-schema.sql`
- `src/backend/init-postgres-schema-revised.sql`

Before reusing anything in this folder, review it against the current schema and
turn it into a named migration or documented setup command.
