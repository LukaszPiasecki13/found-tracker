# End-to-end suite (Playwright)

The real frontend (Vite dev server) against the real API on a local, disposable Postgres, with
deterministic market data: `backend/e2e/stub_server.py` serves `app.main:app` with the
market-data adapters replaced by `backend/e2e/stub_market_data.py` (prices are a formula of the
ticker and the day, FX rates are constant), so the suite never reaches Yahoo Finance and can
assert exact values. Rate limiting is off in that server.

## Prepare the database (once)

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
cd frontend
E2E_DATABASE_URL=postgresql+psycopg2://postgres@localhost:5432/found_tracker_e2e npm run test:e2e
```

Playwright starts both servers (API on `E2E_API_PORT`, default 8001; Vite on `E2E_WEB_PORT`,
default 5174) and fails if the ports are taken, so it never attaches to your own backend. Set
`E2E_REUSE_SERVER=1` to reuse stub servers you started yourself (`python -m e2e.stub_server`).
`E2E_PYTHON` overrides the interpreter (default `../.venv/bin/python`, on Windows
`../.venv/Scripts/python.exe`). Report: `e2e-report/`.

## Writing tests

- Files are `e2e/<area>.e2e.ts` (the suffix keeps them out of Vitest).
- Import `test`/`expect` from `./fixtures`: `api` is a typed REST client of a fresh user,
  `appPage` is a page logged in as that user that fails the test on any console error.
- Set data up through `api`, drive and assert the UI, and compute expected numbers from the
  stub formulas.

## Known gaps

Tests that describe a feature the ADRs promise but the app lacks, or an open finding, call
`test.fail(true, '<reason>')`: they pass while the gap exists and turn red when it is closed,
then the mark is to be removed. They share their setup (`createScenario`, the fixtures) with
passing tests, so a broken stub or API shows up there.
