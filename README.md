# Forecast Alchemy Studio

Demand forecasting for sales and operations planning (S&OP), built as a multi-company web application.

A company describes its structure once (divisions, sales zones and which zones each division sells in). Each planning cycle then runs the same steps for every division and zone: import the sales history as a CSV, clean outliers, let the system fit and rank statistical models for each product, review the exceptions and approve the final forecast. A separate admin portal lets the platform operator see every company and open audited support sessions.

The project is not released. Work resumed in December 2026 after a long pause; see [State of the project](#state-of-the-project-december-2026) before relying on any part of it.

## How it is built

| Part | Technology | Entry point |
| --- | --- | --- |
| Web app | React 18, TypeScript, Vite, Tailwind, Zustand | `src/main.tsx` |
| API | Node.js, Express 5, plain JavaScript modules | `server.js`, routes in `src/backend/api/` |
| Worker | Node.js process that runs model optimisation jobs from a database queue | `src/backend/worker.js` |
| Database | PostgreSQL 16 | `database/schema.sql` plus `database/migrations/` |

The twelve forecasting models live in `src/backend/models/`. Which of them are tried for a product depends on its demand pattern, and ARIMA and SARIMA are switched off by default. Model selection is statistical (a parameter search, grid by default, scored with rolling-origin backtests); no language model is involved. The only optional AI feature is help with mapping the columns of an unfamiliar CSV during import, which needs the `AI_CSV_IMPORT_*` settings.

## Run it locally

You need Node.js 24 and a PostgreSQL 16 database. Docker is the simplest way to get one.

```bash
npm ci
cp .env.example .env
docker compose up -d --wait postgres   # or point the PG* values in .env at your own server
npm run init:db                        # creates the schema and applies the migrations; safe to run again
```

The values in `.env.example` are enough to run locally. Choose your own `PGPASSWORD` before the first `docker compose up`, because the database keeps the password it was created with, and replace `JWT_SECRET` and `MONITORING_BEARER_TOKEN` before the application is reachable by anyone else. If you change `PORT`, change `VITE_API_PROXY_TARGET` to match.

Then start the three processes, each in its own terminal:

```bash
npm run start:api      # API on the PORT from .env (3001 by default)
npm run start:worker   # background optimisation jobs
npm run dev            # web app on http://127.0.0.1:8080
```

Open http://127.0.0.1:8080 and register. Registering creates a user together with a company for that user, and the setup wizard follows.

There is no screen for creating the first platform administrator. It is the `is_super_admin` flag on a row of the `users` table, set directly in the database.

`npm run db:inspect` prints what is actually in the database, which is often quicker than reading code when something looks wrong.

## Tests

```bash
npx playwright install chromium        # once, for the browser tests
npm run test:isolated                  # the full release gate, about four minutes
npm run test:isolated -- test:models   # one script from package.json, same setup
```

`test:isolated` needs Docker. It starts a throwaway PostgreSQL container and its own API, worker and web app on free local ports, runs the tests against them, and stops and removes them afterwards. The run leaves generated files in the checkout (`dist/`, `test-data/`, `playwright-report/` and similar); git ignores all of them.

Do not run the individual `npm run test:*` scripts directly unless you mean to: they read `.env` and create fixture users, companies and jobs in whatever database it names.

The release gate (`npm run test:ci-release`, also run by GitHub Actions on every pull request) covers a dependency audit (which needs network access), typecheck, lint, a production build with a bundle size budget, about thirty Node test scripts in `scripts/` and the Playwright browser tests in `e2e/`. `npm run typecheck` and `npm run lint` can be run on their own and need no database.

## Layout

| Path | Contents |
| --- | --- |
| `src/` | Web app. Pages in `src/pages/`, the setup wizard in `src/components/SetupWizard/`, the forecast workflow in `src/components/forecast-wizard/`, state in `src/store/` |
| `src/backend/` | API routes, authentication, the job worker, forecasting models and artifact storage |
| `database/` | Schema, migrations and notes on configuring the database |
| `scripts/` | Test scripts, the release gate runner and the benchmark generator |
| `e2e/` | Playwright browser tests |
| `ops/` | Prometheus alert rules |
| `AI Memory/` | Design notes from the 2026 work, and two ledgers that tests read |
| `docs/archive/` | Design notes from 2025 that no longer describe the code |

## Documentation

The code and the tests are the source of truth.

The notes in `AI Memory/` were written during the 2026 work and mostly match the code. Two cautions apply. The ledgers there mark every item as verified, which records that a check exists, not that the feature is useful end to end. And `Development Plans & Roadmap.md` contains the rule "never re-parse the raw CSV after preview", which is the cause of the import defect listed below; do not follow it.

Everything under `docs/archive/` describes earlier designs (SQLite, clusters, an older setup wizard) and is kept only as history.

## State of the project (December 2026)

These defects were reproduced by running the application on 9 December 2026, unless marked otherwise.

- **Import keeps only part of the file.** Importing through the web app stores the first 100 rows and 50 columns of the CSV and reports success. A 150-product, 60-month file ends up as 100 products and 45 months.
- **One company can read another's field mappings.** Three routes that take the company id in the path (`/api/field-mappings/company/:id`, `/api/field-mappings/field-definitions/:id`, `/api/field-definitions/company/:id`) do not check it against the signed-in user.
- **Registration ignores the company name** and names the company after the user's first name, or username when there is none. A second user with the same first name gets a raw database error.
- **`POST /api/settings` fails** with a server error and stores nothing.
- **Weekly date formats do not parse.** Five of the six week formats throw inside the parser, so week columns are not recognised as dates.
- **Two models give wrong results.** Holt's linear trend returns no number when the history contains a zero, and Holt-Winters shifts the seasonal pattern when the history length is not a multiple of the season length.
- **Editing a division in the setup wizard throws on every keystroke** (found by the typechecker, not yet reproduced in the browser). The line is marked in `src/components/SetupWizard/steps/DivisionsStep.tsx`.

A broader design problem sits behind several of these: the server accepts from the browser four things it should decide itself, namely the imported data, the status of a zone in a cycle, the identity of an optimisation job and the final forecast values.
