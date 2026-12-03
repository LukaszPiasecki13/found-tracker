import type { Locator, Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { expect, test, uniqueName, API_URL, type Api } from './fixtures';

// File imports (ADR-0018) of the BOŚ CSV export: preview, confirm, revert, error paths,
// the batch list and detail. Prices in the stub are not involved: every amount below is
// computed by hand from the file. The file books the USD trades in PLN at the rate the
// file itself implies: 14800 PLN for 10 x 370 USD is fx 4.0 (the stub's USD -> PLN rate).

const BOS_HEADER = 'Data;Rachunek;Waluta;Tytuł operacji;Wartość';
const DEPOSIT_20000 = '02.01.2024;IKE 111111;PLN;Przelew do DM BOŚ;20000';
const BUY_MSFT_10 =
  '03.01.2024;IKE 111111;PLN;Rozliczenie transakcji kupna: MICROSOFT (US5949181045) ' +
  'MSFT 10.000000 x 370.000000 USD nr 0000000001;-14800';
const BUY_AAPL_5 =
  '04.01.2024;IKE 111111;PLN;Rozliczenie transakcji kupna: APPLE (US0378331005) ' +
  'AAPL 5.000000 x 180.000000 USD nr 0000000002;-3600';
const SELL_MSFT_4 =
  '10.01.2024;IKE 111111;PLN;Rozliczenie transakcji sprzedaży: MICROSOFT (US5949181045) ' +
  'MSFT 4.000000 x 380.000000 USD nr 0000000003;6080';
const WITHDRAWAL_1000 = '11.01.2024;IKE 111111;PLN;Zwrot nadpłaty - test;-1000';
/** Sells 11 MSFT when only 10 are held: the ledger refuses it (row 4). */
const OVERSELL_MSFT_11 =
  '10.01.2024;IKE 111111;PLN;Rozliczenie transakcji sprzedaży: MICROSOFT (US5949181045) ' +
  'MSFT 11.000000 x 380.000000 USD nr 0000000003;16720';
/** The file the tests import most: 5 rows, all valid. */
const CLEAN_ROWS = [DEPOSIT_20000, BUY_MSFT_10, BUY_AAPL_5, SELL_MSFT_4, WITHDRAWAL_1000];

/** Expected end state of CLEAN_ROWS on an empty PLN portfolio (hand-computed). */
const CLEAN_CASH = 6680; // 20000 - 14800 - 3600 + 6080 - 1000
const CLEAN_DEPOSITED = 19000; // 20000 deposited - 1000 withdrawn
const MSFT_LEFT = 6; // 10 bought - 4 sold
const MSFT_COST_PLN = 8880; // FIFO: 6 left x 370 USD x 4 PLN/USD
const AAPL_COST_PLN = 3600; // 5 x 180 USD x 4 PLN/USD

interface UploadFile {
  name: string;
  mimeType: string;
  buffer: Buffer;
}

const bosCsv = (name: string, rows: string[]): UploadFile => ({
  name,
  mimeType: 'text/csv',
  buffer: Buffer.from([BOS_HEADER, ...rows].join('\n') + '\n', 'utf-8'),
});

/** Route of a portfolio page: the name is part of the path, encoded. */
const pocketPath = (name: string, section?: 'history'): string =>
  `/pockets/${encodeURIComponent(name)}${section ? `/${section}` : ''}`;

const cleanFile = (name = 'clean.csv'): UploadFile => bosCsv(name, CLEAN_ROWS);

// --- Response shapes (only the fields the tests read) ---

interface PositionView {
  asset: { ticker: string };
  quantity: number;
  cost_basis_in_portfolio_currency: number;
}

interface PortfolioView {
  id: number;
  cash_balance: number;
  total_deposited: number;
  positions: PositionView[];
}

interface OperationView {
  id: number;
  operation_type: string;
  quantity: number;
  amount: number | null;
  asset: { ticker: string } | null;
}

interface BatchRowView {
  row_number: number;
  row_status: string;
  message: string | null;
  operation_id: number | null;
}

interface BatchView {
  id: number;
  portfolio_id: number;
  filename: string;
  status: string;
  rows: BatchRowView[];
  reconciliation: { matched: boolean; differences: unknown[]; ledger_error: string | null } | null;
}

interface BatchSummaryView {
  id: number;
  filename: string;
  status: string;
}

interface ErrorBody {
  code: string;
  detail: string;
}

/** Multipart upload to the import endpoints, as the dialog does it. */
async function send(
  api: Api,
  method: 'preview' | 'confirm',
  portfolioId: number,
  file: UploadFile
) {
  const path = method === 'preview' ? '/preview' : '';
  return api.request.post(`${API_URL}/portfolios/${portfolioId}/imports${path}`, {
    headers: { Authorization: `Bearer ${api.token}` },
    multipart: { file },
  });
}

async function importFile(api: Api, portfolioId: number, file: UploadFile): Promise<BatchView> {
  const response = await send(api, 'confirm', portfolioId, file);
  expect(response.status(), await response.text()).toBe(201);
  return (await response.json()) as BatchView;
}

async function importError(
  api: Api,
  portfolioId: number,
  file: UploadFile,
  method: 'preview' | 'confirm' = 'confirm'
): Promise<{ status: number; body: ErrorBody }> {
  const response = await send(api, method, portfolioId, file);
  return { status: response.status(), body: (await response.json()) as ErrorBody };
}

async function portfolioView(api: Api, portfolioId: number): Promise<PortfolioView> {
  return api.get<PortfolioView>(`/portfolios/${portfolioId}`);
}

async function operationsOf(api: Api, name: string): Promise<OperationView[]> {
  return api.get<OperationView[]>('/portfolios/operations', { portfolio_name: name });
}

/** A PLN portfolio with a deposit before any import, so reverts have a balance to return to. */
async function pocketWithOpeningDeposit(api: Api, name: string, amount = 1000) {
  const portfolio = await api.createPortfolio(name, 'PLN');
  await api.operation(portfolio.id, {
    operation_type: 'deposit',
    operation_date: '2023-12-01T12:00:00.000Z',
    amount,
  });
  return portfolio;
}

// --- UI helpers ---

async function openImportDialog(page: Page, pocketName: string): Promise<Locator> {
  await page.goto(pocketPath(pocketName));
  await expect(page.getByRole('heading', { name: pocketName })).toBeVisible();
  await page.getByRole('button', { name: 'Import', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Import z pliku' });
  await expect(dialog).toBeVisible();
  return dialog;
}

async function chooseFile(page: Page, file: UploadFile): Promise<void> {
  await page.locator('#import-file-input').setInputFiles(file);
}

/** The preview table of the dialog (the one with the "Komunikat" column). */
function previewRows(dialog: Locator): Locator {
  return dialog.getByRole('table').filter({ hasText: 'Komunikat' }).getByRole('row');
}

/** Cell texts of the preview row for `rowNumber` (Wiersz, Status, Typ, Data, Ticker, ...). */
async function previewRowCells(dialog: Locator, rowNumber: number): Promise<string[]> {
  const row = previewRows(dialog).filter({
    has: dialog.page().getByRole('cell', { name: String(rowNumber), exact: true }),
  });
  await expect(row).toHaveCount(1);
  return row.getByRole('cell').allTextContents();
}

test.describe('import of a BOŚ CSV into a portfolio', () => {
  test('preview shows the parsed rows with their types, dates and amounts', async ({
    api,
    appPage,
  }) => {
    const name = uniqueName('Import preview');
    const portfolio = await api.createPortfolio(name, 'PLN');
    const dialog = await openImportDialog(appPage, name);

    await chooseFile(appPage, cleanFile());

    await expect(dialog.getByText('Raport zgodności')).toBeVisible();
    await expect(previewRows(dialog)).toHaveCount(CLEAN_ROWS.length + 1); // + header
    expect(await previewRowCells(dialog, 2)).toEqual([
      '2',
      'OK',
      'deposit',
      '02.01.2024',
      '-',
      '0',
      '0',
      '20000',
      '-',
    ]);
    expect(await previewRowCells(dialog, 3)).toEqual([
      '3',
      'OK',
      'buy',
      '03.01.2024',
      'MSFT',
      '10.000000',
      '370.000000',
      '14800',
      'Price is in another currency: rate 4.0000 taken from the amount',
    ]);
    expect(await previewRowCells(dialog, 5)).toEqual([
      '5',
      'OK',
      'sell',
      '10.01.2024',
      'MSFT',
      '4.000000',
      '380.000000',
      '6080',
      'Price is in another currency: rate 4.0000 taken from the amount',
    ]);
    expect(await previewRowCells(dialog, 6)).toEqual([
      '6',
      'OK',
      'withdrawal',
      '11.01.2024',
      '-',
      '0',
      '0',
      '1000',
      '-',
    ]);

    // The file matches the (empty) portfolio's own totals: nothing to report.
    await expect(dialog.getByText('Dane importu nie zgadzają się')).toHaveCount(0);
    await expect(dialog.getByText('Różnice:')).toHaveCount(0);
    await expect(dialog.getByRole('button', { name: 'Zatwierdź import' })).toBeEnabled();

    // Previewing stores nothing.
    expect(await operationsOf(api, name)).toEqual([]);
    expect(await api.get<BatchSummaryView[]>(`/portfolios/${portfolio.id}/imports`)).toEqual([]);
  });

  test('confirming stores the operations; cash and positions match the file', async ({
    api,
    appPage,
  }) => {
    const name = uniqueName('Import confirm');
    const portfolio = await api.createPortfolio(name, 'PLN');
    const dialog = await openImportDialog(appPage, name);
    await chooseFile(appPage, cleanFile());
    await expect(previewRows(dialog)).toHaveCount(CLEAN_ROWS.length + 1);

    await dialog.getByRole('button', { name: 'Zatwierdź import' }).click();

    await expect(appPage.getByText('Import zatwierdzony pomyślnie')).toBeVisible();
    await expect(dialog).toBeHidden();

    const operations = await operationsOf(api, name);
    expect(operations.map((op) => op.operation_type).sort()).toEqual(
      ['buy', 'buy', 'deposit', 'sell', 'withdrawal'].sort()
    );
    const amounts = Object.fromEntries(
      operations.map((op) => [`${op.operation_type}:${op.asset?.ticker ?? '-'}`, op.amount])
    );
    expect(amounts).toEqual({
      'deposit:-': 20000,
      'buy:MSFT': 14800,
      'buy:AAPL': 3600,
      'sell:MSFT': 6080,
      'withdrawal:-': 1000,
    });

    const after = await portfolioView(api, portfolio.id);
    expect(after.cash_balance).toBe(CLEAN_CASH);
    expect(after.total_deposited).toBe(CLEAN_DEPOSITED);
    const msft = after.positions.find((p) => p.asset.ticker === 'MSFT');
    const aapl = after.positions.find((p) => p.asset.ticker === 'AAPL');
    expect(msft?.quantity).toBe(MSFT_LEFT);
    expect(msft?.cost_basis_in_portfolio_currency).toBe(MSFT_COST_PLN);
    expect(aapl?.quantity).toBe(5);
    expect(aapl?.cost_basis_in_portfolio_currency).toBe(AAPL_COST_PLN);

    // The UI shows the same cash and the five operations in the history.
    await appPage.goto(pocketPath(name));
    // pl-PL prints a four-digit amount without a group separator: "6680,00 zł".
    await expect(appPage.getByText(/^6680,00\s+zł$/)).toBeVisible();
    await appPage.goto(pocketPath(name, 'history'));
    await expect(appPage.getByRole('row')).toHaveCount(CLEAN_ROWS.length + 1);
    await expect(appPage.getByText('Wypłata').first()).toBeVisible();
  });

  test('reverting the import removes its operations and positions and restores the balances', async ({
    api,
    appPage,
  }) => {
    const name = uniqueName('Import revert');
    const portfolio = await pocketWithOpeningDeposit(api, name, 1000);
    const batch = await importFile(api, portfolio.id, cleanFile());
    expect((await portfolioView(api, portfolio.id)).cash_balance).toBe(1000 + CLEAN_CASH);

    const dialog = await openImportDialog(appPage, name);
    const batchRow = dialog.getByRole('row', { name: /clean\.csv/ });
    await batchRow.getByRole('button', { name: 'Cofnij' }).click();
    const confirm = appPage.getByRole('dialog', { name: 'Cofnij import' });
    await confirm.getByRole('button', { name: 'Cofnij', exact: true }).click();

    await expect(appPage.getByText('Import cofnięty pomyślnie')).toBeVisible();
    await expect(dialog.getByText('Brak importów w tym portfelu.')).toBeVisible();

    // Only the opening deposit is left: every operation of the file is gone.
    const left = await operationsOf(api, name);
    expect(left.map((op) => [op.operation_type, op.amount])).toEqual([['deposit', 1000]]);
    const after = await portfolioView(api, portfolio.id);
    expect(after.cash_balance).toBe(1000);
    expect(after.total_deposited).toBe(1000);
    expect(after.positions).toEqual([]);
    expect(await api.get<BatchSummaryView[]>(`/portfolios/${portfolio.id}/imports`)).toEqual([]);

    // The batch is gone: its detail and a second revert are "not found".
    const detail = await api.raw('get', `/portfolios/${portfolio.id}/imports/${batch.id}`);
    expect(detail.status()).toBe(404);
    expect((await detail.json()) as ErrorBody).toMatchObject({
      code: 'IMPORT_BATCH_NOT_FOUND',
    });
    const again = await api.raw('post', `/portfolios/${portfolio.id}/imports/${batch.id}/revert`);
    expect(again.status()).toBe(404);
  });

  test('a sell beyond the holdings is reported in the preview and the confirm is refused', async ({
    api,
    appPage,
  }) => {
    const name = uniqueName('Import oversell');
    const portfolio = await api.createPortfolio(name, 'PLN');
    const dialog = await openImportDialog(appPage, name);

    await chooseFile(
      appPage,
      bosCsv('oversell.csv', [DEPOSIT_20000, BUY_MSFT_10, OVERSELL_MSFT_11])
    );

    await expect(
      dialog.getByText('Row 4: Insufficient quantity. Have 10.000000, trying to sell 11.000000')
    ).toBeVisible();
    await expect(dialog.getByText('Dane importu nie zgadzają się')).toBeVisible();

    // The preview already says the ledger refuses the file: the confirm is not offered.
    await expect(dialog.getByRole('button', { name: 'Zatwierdź import' })).toBeDisabled();
    expect(await operationsOf(api, name)).toEqual([]);
    expect((await portfolioView(api, portfolio.id)).cash_balance).toBe(0);

    const refused = await importError(
      api,
      portfolio.id,
      bosCsv('oversell.csv', [DEPOSIT_20000, BUY_MSFT_10, OVERSELL_MSFT_11])
    );
    expect(refused.status).toBe(400);
    expect(refused.body.code).toBe('IMPORT_COMMIT_REJECTED');
    expect(refused.body.detail).toMatch(/^Row 4: Insufficient quantity/);
  });

  test('a batch whose operations were edited by hand cannot be reverted', async ({ api }) => {
    const name = uniqueName('Import edited');
    const portfolio = await api.createPortfolio(name, 'PLN');
    const batch = await importFile(api, portfolio.id, cleanFile());
    const withdrawal = (await operationsOf(api, name)).find(
      (op) => op.operation_type === 'withdrawal'
    );
    expect(withdrawal).toBeDefined();
    const patched = await api.raw('patch', `/portfolios/operations/${withdrawal?.id}`, {
      notes: 'edited by hand',
    });
    expect(patched.status()).toBe(200);

    const reverted = await api.raw(
      'post',
      `/portfolios/${portfolio.id}/imports/${batch.id}/revert`
    );
    expect(reverted.status()).toBe(409);
    expect(((await reverted.json()) as ErrorBody).code).toBe('IMPORT_BATCH_HAS_EDITS');

    // Nothing was deleted: the batch and all its operations are still there.
    expect(await operationsOf(api, name)).toHaveLength(CLEAN_ROWS.length);
    const detail = await api.get<BatchView>(`/portfolios/${portfolio.id}/imports/${batch.id}`);
    expect(detail.status).toBe('committed');
    expect(detail.rows.every((row) => row.operation_id !== null)).toBe(true);
  });
});

test.describe('import into a portfolio with a start date', () => {
  // 2024-01-04 starts at 2024-01-03T23:00Z (midnight in Warsaw): the first two rows of the
  // file (deposit 02.01, MSFT buy 03.01) fall before it and become one opening balance.
  const START_DATE = '2024-01-04';

  test('rows before the start are skipped, the opening is booked and the end state matches', async ({
    api,
    appPage,
  }) => {
    const name = uniqueName('Import start');
    const portfolio = await api.createPortfolio(name, 'PLN', START_DATE);
    const dialog = await openImportDialog(appPage, name);

    await chooseFile(appPage, cleanFile());

    await expect(dialog.getByText('Raport zgodności')).toBeVisible();
    await expect(dialog.getByText('Do zapisu: 3')).toBeVisible();
    await expect(dialog.getByText('Pominięte przed startem: 2')).toBeVisible();
    await expect(dialog.getByText('Saldo otwarcia: 2')).toBeVisible();
    await expect(previewRows(dialog)).toHaveCount(CLEAN_ROWS.length + 2 + 1); // + opening + header
    await expect(dialog.getByRole('cell', { name: 'Saldo otwarcia' })).toHaveCount(2);

    await dialog.getByRole('button', { name: 'Zatwierdź import' }).click();

    await expect(appPage.getByText('Import zatwierdzony pomyślnie')).toBeVisible();
    const after = await portfolioView(api, portfolio.id);
    expect(after.cash_balance).toBe(CLEAN_CASH);
    expect(after.total_deposited).toBe(CLEAN_DEPOSITED);
    expect(after.positions.find((p) => p.asset.ticker === 'MSFT')?.quantity).toBe(MSFT_LEFT);
    expect(after.positions.find((p) => p.asset.ticker === 'AAPL')?.quantity).toBe(5);
    const operations = await operationsOf(api, name);
    expect(operations).toHaveLength(CLEAN_ROWS.length - 2 + 2); // 3 after the start + opening
  });

  test('a manual operation before the start is refused with its code', async ({ api }) => {
    const portfolio = await api.createPortfolio(uniqueName('Before start'), 'PLN', START_DATE);

    const refused = await api.request.post(`${API_URL}/portfolios/operations`, {
      headers: { Authorization: `Bearer ${api.token}` },
      data: {
        portfolio_id: portfolio.id,
        operation_type: 'deposit',
        amount: 100,
        operation_date: '2024-01-02T12:00:00.000Z',
      },
    });

    expect(refused.status()).toBe(400);
    expect(((await refused.json()) as ErrorBody).code).toBe('OPERATION_BEFORE_START_DATE');
    await api.operation(portfolio.id, {
      operation_type: 'deposit',
      operation_date: '2024-01-05T12:00:00.000Z',
      amount: 100,
    });
  });

  test('a file extending the first marks the opening rows as duplicates', async ({ api }) => {
    const portfolio = await api.createPortfolio(uniqueName('Import extend'), 'PLN', START_DATE);
    await importFile(api, portfolio.id, cleanFile('first.csv'));
    const extended = bosCsv('extended.csv', [
      ...CLEAN_ROWS,
      '12.01.2024;IKE 111111;PLN;Przelew do DM BOŚ;500',
    ]);

    const preview = await send(api, 'preview', portfolio.id, extended);

    expect(preview.status()).toBe(200);
    const rows = ((await preview.json()) as { rows: BatchRowView[] }).rows;
    const opening = rows.filter((row) => row.row_number < 0);
    expect(opening.map((row) => row.row_status)).toEqual(['duplicate', 'duplicate']);
    expect(rows.filter((row) => row.row_status === 'ok')).toHaveLength(1);
  });
});

test.describe('import error paths', () => {
  test('a file over 10 MB is refused with 413', async ({ api }) => {
    const name = uniqueName('Import too large');
    const portfolio = await api.createPortfolio(name, 'PLN');
    const tooLarge: UploadFile = {
      name: 'huge.csv',
      mimeType: 'text/csv',
      buffer: Buffer.alloc(10 * 1024 * 1024 + 1, 'a'),
    };

    const refused = await importError(api, portfolio.id, tooLarge, 'preview');
    expect(refused.status).toBe(413);
    expect(refused.body.code).toBe('IMPORT_FILE_TOO_LARGE');
  });

  test('the same file cannot be imported into a second portfolio', async ({ api }) => {
    const first = await api.createPortfolio(uniqueName('Import first'), 'PLN');
    const second = await api.createPortfolio(uniqueName('Import second'), 'PLN');
    await importFile(api, first.id, cleanFile());

    const refused = await importError(api, second.id, cleanFile());
    expect(refused.status).toBe(409);
    expect(refused.body.code).toBe('IMPORT_ALREADY_UPLOADED');
  });
});

test.describe('batch list and detail', () => {
  test('the list and the detail show the batch, its rows and a matching reconciliation', async ({
    api,
  }) => {
    const name = uniqueName('Import detail');
    const portfolio = await api.createPortfolio(name, 'PLN');
    const batch = await importFile(api, portfolio.id, cleanFile());

    const list = await api.get<BatchSummaryView[]>(`/portfolios/${portfolio.id}/imports`);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id: batch.id, filename: 'clean.csv', status: 'committed' });

    const detail = await api.get<BatchView>(`/portfolios/${portfolio.id}/imports/${batch.id}`);
    expect(detail.rows.map((row) => row.row_number)).toEqual([2, 3, 4, 5, 6]);
    expect(detail.rows.every((row) => row.row_status === 'ok')).toBe(true);
    const operationIds = new Set((await operationsOf(api, name)).map((op) => op.id));
    for (const row of detail.rows) {
      expect(operationIds.has(row.operation_id ?? -1)).toBe(true);
    }
    expect(detail.reconciliation).toMatchObject({
      matched: true,
      differences: [],
      ledger_error: null,
    });
  });

  test('a batch is not visible through another user or another portfolio', async ({
    api,
    request,
  }) => {
    const portfolio = await api.createPortfolio(uniqueName('Import owner'), 'PLN');
    const other = await api.createPortfolio(uniqueName('Import sibling'), 'PLN');
    const batch = await importFile(api, portfolio.id, cleanFile());

    const wrongPortfolio = await api.raw('get', `/portfolios/${other.id}/imports/${batch.id}`);
    expect(wrongPortfolio.status()).toBe(404);
    expect(((await wrongPortfolio.json()) as ErrorBody).code).toBe('IMPORT_BATCH_NOT_FOUND');

    // A second user (a fresh registration) must not see it either.
    const strangerEmail = `e2e-${randomUUID()}@example.com`;
    const registered = await request.post(`${API_URL}/auth/register`, {
      data: { email: strangerEmail, password: 'e2e-password-123' },
    });
    expect(registered.status()).toBe(201);
    const login = await request.post(`${API_URL}/auth/login`, {
      data: { email: strangerEmail, password: 'e2e-password-123' },
    });
    const token = ((await login.json()) as { access: string }).access;
    const foreign = await request.get(`${API_URL}/portfolios/${portfolio.id}/imports/${batch.id}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(foreign.status()).toBe(404);
  });
});
