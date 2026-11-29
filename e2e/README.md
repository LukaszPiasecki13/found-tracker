# End-to-end suite (Playwright)

The real frontend (Vite dev server) against the real API on a local, disposable Postgres, with
deterministic market data: `stub/server.py` serves `app.main:app` with the
market-data adapters replaced by `stub/market_data.py` (prices are a formula of the
ticker and the day, FX rates are constant), so the suite never reaches Yahoo Finance and can
assert exact values. Rate limiting is off in that server.

## Layout

- `specs/` - Playwright tests (`<area>.e2e.ts`) and `fixtures.ts`.
- `stub/` - the Python side: `server.py` starts the API with the stubbed market data,
  `market_data.py` holds the price/FX formulas. It imports `app.*`, so it runs with the backend
  as working directory and the repo `.venv` (the config sets this up).
- `playwright.config.ts` starts the stub API and the Vite dev server of `../frontend`.

## Prepare (once)

```bash
cd e2e && npm install              # Playwright and the lint/format tools of this folder
cd ../frontend && npm install      # the app that the suite drives
```

### The database

```bash
createdb -h localhost -U postgres found_tracker_e2e
cd backend
export DATABASE_URL=postgresql+psycopg2://postgres@localhost:5432/found_tracker_e2e SECRET_KEY=e2e
../.venv/bin/alembic upgrade head          # Windows: ..\.venv\Scripts\alembic.exe
../.venv/bin/python -m seed.seed           # Windows: ..\.venv\Scripts\python.exe -m seed.seed
```

The stub server refuses a non-local database and a staging/production `ENVIRONMENT`.
Every test registers its own user, so the database does not need resetting between runs.

## Run

```bash
cd e2e
E2E_DATABASE_URL=postgresql+psycopg2://postgres@localhost:5432/found_tracker_e2e npm test
```

Playwright starts both servers (API on `E2E_API_PORT`, default 8001; Vite on `E2E_WEB_PORT`,
default 5174) and fails if the ports are taken, so it never attaches to your own backend. Set
`E2E_REUSE_SERVER=1` to reuse stub servers you started yourself (`python -m stub.server`, from `backend/` with `PYTHONPATH=../e2e`).
`E2E_PYTHON` overrides the interpreter (default `../.venv/bin/python`, on Windows
`../.venv/Scripts/python.exe`). Report: `report/`.

## Writing tests

- Files are `specs/<area>.e2e.ts` (the suffix keeps them out of Vitest).
- Import `test`/`expect` from `./fixtures`: `api` is a typed REST client of a fresh user,
  `appPage` is a page logged in as that user that fails the test on any console error.
- Set data up through `api`, drive and assert the UI, and compute expected numbers from the
  stub formulas.

## What the suite covers

Kept small on purpose, so a UI redesign does not break it:

- **API tests** (most of the suite) check values and contracts that come from the ADRs:
  metrics, FIFO, TWR, vectors, benchmarks, currency split, validation codes. They change only
  when a business rule changes.
- **A few UI tests per area** (login, creating a portfolio, one deposit/buy/sell/delete flow,
  import preview/confirm/revert, charts and comparison rendering) cover the wiring between page
  and API. Add a UI test only for a path that has no other protection; prefer an API test
  or a Vitest component test.

The suite is not part of CI; run it before a release or after touching portfolios, charts or
comparison.

## Known gaps

Tests that describe a feature the ADRs promise but the app lacks, or an open finding, call
`test.fail(true, '<reason>')`: they pass while the gap exists and turn red when it is closed,
then the mark is to be removed. They share their setup (`createScenario`, the fixtures) with
passing tests, so a broken stub or API shows up there.
