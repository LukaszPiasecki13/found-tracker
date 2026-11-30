import type { Locator, Page } from '@playwright/test';
import { type Api, daysAgo, expect, pocketPath, test, uniqueName } from './fixtures';

// Operations (Operacje) through the UI: cash operations, buys, sells, the operations lists,
// edit and delete, and the error paths. Expected numbers are computed by hand from the
// business rules (docs/technical/backend/05_portfolios_module.md) and the stub FX rates
// (USD 1, EUR 1.1, PLN 0.25 -> PLN per USD = 4).

const CASH_LABEL = 'Saldo gotówkowe';
interface PortfolioSummary {
  id: number;
  name: string;
  cash_balance: number;
  total_deposited: number;
}

interface PositionRow {
  quantity: number;
  average_buy_price: number;
  cost_basis: number;
  cost_basis_in_portfolio_currency: number;
  asset: { ticker: string };
}

interface OperationRow {
  id: number;
  operation_type: string;
  quantity: number;
  amount: number | null;
  fee: number;
  fx_rate: number;
}

/** Text of an element with the non-breaking spaces of pl-PL number formatting normalized. */
const readText = async (locator: Locator): Promise<string> =>
  ((await locator.textContent()) ?? '').replace(/\s/g, ' ').trim();

/** The value under the "Saldo gotówkowe" caption on the portfolio page. */
const cashCard = (page: Page): Locator =>
  page.getByText(CASH_LABEL, { exact: true }).locator('xpath=following-sibling::*[1]');

const summaryOf = async (api: Api, name: string): Promise<PortfolioSummary> => {
  const list = await api.get<PortfolioSummary[]>('/portfolios/', { name });
  const found = list.find((p) => p.name === name);
  if (!found) throw new Error(`portfolio ${name} not found`);
  return found;
};

const positionsOf = (api: Api, name: string): Promise<PositionRow[]> =>
  api.get<PositionRow[]>('/portfolios/positions', { portfolio_name: name });

const operationsOf = (api: Api, name: string): Promise<OperationRow[]> =>
  api.get<OperationRow[]>('/portfolios/operations', { portfolio_name: name });

/** Opens the portfolio page and waits until its summary cards are rendered. */
async function openPortfolio(page: Page, name: string): Promise<void> {
  await page.goto(pocketPath(name));
  await expect(page.getByText(CASH_LABEL, { exact: true })).toBeVisible();
}

/** Opens a dialog from the portfolio page action bar. */
async function openAction(page: Page, name: string): Promise<Locator> {
  await page.getByRole('button', { name, exact: true }).click();
  return page.getByRole('dialog');
}

/** Picks an asset in the buy dialog by its ticker (the search is debounced). */
async function pickAsset(dialog: Locator, ticker: string): Promise<void> {
  await dialog.getByLabel('Szukaj aktywa (ticker lub nazwa)').fill(ticker);
  await dialog
    .page()
    .getByRole('option', { name: new RegExp(`^${ticker}\\s-`) })
    .click();
}

test.describe('cash operations', () => {
  test('a deposit raises the cash balance by exactly the typed amount', async ({
    api,
    appPage,
  }) => {
    const pocket = await api.createPortfolio(uniqueName('Deposit'), 'PLN');
    await openPortfolio(appPage, pocket.name);

    const dialog = await openAction(appPage, 'Gotówka');
    await dialog.getByLabel('Kwota').fill('2500.50');
    await dialog.getByRole('button', { name: 'Wpłać', exact: true }).click();

    await expect(dialog).toBeHidden();
    await expect.poll(() => readText(cashCard(appPage))).toBe('2500,50 zł');
    const summary = await summaryOf(api, pocket.name);
    expect(summary.cash_balance).toBe(2500.5);
    expect(summary.total_deposited).toBe(2500.5);
  });
});

test.describe('buy', () => {
  test('buying CDR.WA in a PLN portfolio: total includes the fee, cash and position update', async ({
    api,
    appPage,
  }) => {
    const pocket = await api.createPortfolio(uniqueName('BuyPLN'), 'PLN');
    await api.operation(pocket.id, {
      operation_type: 'deposit',
      amount: 10000,
      operation_date: daysAgo(5),
    });
    await openPortfolio(appPage, pocket.name);

    const dialog = await openAction(appPage, 'Kup aktywo');
    await pickAsset(dialog, 'CDR.WA');
    await dialog.getByLabel(/^Ilość/).fill('10');
    await dialog.getByLabel(/^Cena za jednostkę/).fill('180');
    await dialog.getByLabel(/^Prowizja/).fill('5');

    // 10 * 180 + 5 fee, the portfolio and the asset share the currency: no FX rate.
    await expect(dialog.getByTestId('trade-total')).toHaveText('1805,00 PLN');
    await dialog.getByRole('button', { name: 'Kup', exact: true }).click();

    await expect(dialog).toBeHidden();
    await expect.poll(() => readText(cashCard(appPage))).toBe('8195,00 zł');
    await expect(appPage.getByRole('row', { name: /CDR\.WA/ })).toBeVisible();

    const [position] = await positionsOf(api, pocket.name);
    expect(position?.asset.ticker).toBe('CDR.WA');
    expect(position?.quantity).toBe(10);
    expect(position?.cost_basis).toBe(1805);
    // The buy's average price includes the fee: (10 * 180 + 5) / 10.
    expect(position?.average_buy_price).toBe(180.5);
  });
});

test.describe('sell', () => {
  test('a partial sell reduces the position and credits the net proceeds', async ({
    api,
    appPage,
  }) => {
    const pocket = await api.createPortfolio(uniqueName('PartialSell'), 'PLN');
    const cdr = await api.asset('CDR.WA');
    await api.operation(pocket.id, {
      operation_type: 'deposit',
      amount: 10000,
      operation_date: daysAgo(5),
    });
    await api.operation(pocket.id, {
      operation_type: 'buy',
      asset_id: cdr.id,
      quantity: 10,
      price: 100,
      amount: 1000,
      fee: 0,
      fx_rate: 1,
      operation_date: daysAgo(4),
    });
    await openPortfolio(appPage, pocket.name);
    await expect(cashCard(appPage)).toHaveText('9000,00 zł');

    const dialog = await openAction(appPage, 'Sprzedaj');
    await dialog.getByLabel('Wybierz pozycję').click();
    await appPage.getByRole('option', { name: /CDR\.WA/ }).click();
    await dialog.getByLabel(/^Ilość/).fill('4');
    await dialog.getByLabel(/^Cena za jednostkę/).fill('150');
    await dialog.getByLabel(/^Prowizja/).fill('2');

    // (4 * 150 - 2) = 598 PLN reaches the cash.
    await expect(dialog.getByTestId('trade-total')).toHaveText('598,00 PLN');
    await dialog.getByRole('button', { name: 'Sprzedaj', exact: true }).click();

    await expect(dialog).toBeHidden();
    await expect.poll(() => readText(cashCard(appPage))).toBe('9598,00 zł');
    const [position] = await positionsOf(api, pocket.name);
    expect(position?.quantity).toBe(6);
  });

  // ADR-0002 (Accepted): a sale consumes the oldest buy lots first (FIFO), so the cost of the
  // remaining shares is the cost of the newest lot. The current ledger uses the weighted average
  // (docs/technical/backend/05_portfolios_module.md, "Sprzedaż"), which gives 150 per share here.
  test('cost basis left after a partial sell follows FIFO lots (ADR-0002)', async ({ api }) => {
    const pocket = await api.createPortfolio(uniqueName('Fifo'), 'PLN');
    const cdr = await api.asset('CDR.WA');
    await api.operation(pocket.id, {
      operation_type: 'deposit',
      amount: 10000,
      operation_date: daysAgo(5),
    });
    await api.operation(pocket.id, {
      operation_type: 'buy',
      asset_id: cdr.id,
      quantity: 10,
      price: 100,
      amount: 1000,
      fee: 0,
      fx_rate: 1,
      operation_date: daysAgo(4),
    });
    await api.operation(pocket.id, {
      operation_type: 'buy',
      asset_id: cdr.id,
      quantity: 10,
      price: 200,
      amount: 2000,
      fee: 0,
      fx_rate: 1,
      operation_date: daysAgo(3),
    });
    await api.operation(pocket.id, {
      operation_type: 'sell',
      asset_id: cdr.id,
      quantity: 10,
      price: 250,
      amount: 2500,
      fee: 0,
      fx_rate: 1,
      operation_date: daysAgo(2),
    });

    const [position] = await positionsOf(api, pocket.name);
    expect(position?.quantity).toBe(10);
    // FIFO: the sold shares were the 100-per-share lot, the remaining ones cost 200 each.
    expect(position?.cost_basis).toBe(2000);
  });
});

test.describe('operations lists and edits', () => {
  test('deleting a buy restores the cash and removes the position', async ({ api, appPage }) => {
    const pocket = await api.createPortfolio(uniqueName('DeleteBuy'), 'PLN');
    const cdr = await api.asset('CDR.WA');
    await api.operation(pocket.id, {
      operation_type: 'deposit',
      amount: 5000,
      operation_date: daysAgo(3),
    });
    const buy = await api.operation(pocket.id, {
      operation_type: 'buy',
      asset_id: cdr.id,
      quantity: 10,
      price: 100,
      amount: 1000,
      fee: 0,
      fx_rate: 1,
      operation_date: daysAgo(2),
    });
    await openPortfolio(appPage, pocket.name);
    await expect(cashCard(appPage)).toHaveText('4000,00 zł');

    await appPage.goto(pocketPath(pocket.name, 'history'));
    const buyRow = appPage.locator('tbody tr').filter({ hasText: 'Kupno' });
    await buyRow.getByRole('button', { name: 'Usuń operację' }).click();
    await appPage.getByRole('dialog').getByRole('button', { name: 'Usuń', exact: true }).click();

    await expect(buyRow).toBeHidden();
    expect((await operationsOf(api, pocket.name)).map((o) => o.id)).not.toContain(buy.id);
    await openPortfolio(appPage, pocket.name);
    await expect.poll(() => readText(cashCard(appPage))).toBe('5000,00 zł');
    expect(await positionsOf(api, pocket.name)).toEqual([]);
  });

  test('the portfolio page links to the history, not to charts', async ({ api, appPage }) => {
    const pocket = await api.createPortfolio(uniqueName('Nawigacja'), 'PLN');
    await openPortfolio(appPage, pocket.name);
    await expect(appPage.getByRole('button', { name: 'Wykresy', exact: true })).toHaveCount(0);

    await appPage.getByRole('button', { name: 'Historia', exact: true }).click();
    await expect(appPage).toHaveURL(new RegExp(`${pocketPath(pocket.name, 'history')}$`));
    await expect(appPage.getByRole('heading', { name: /Historia operacji/ })).toBeVisible();
  });
});
