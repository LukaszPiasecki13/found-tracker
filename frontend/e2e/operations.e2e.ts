import type { Locator, Page } from '@playwright/test';
import { pocketPath } from '../src/lib/routes';
import { type Api, daysAgo, expect, test, uniqueName } from './fixtures';

// Operations (Operacje) through the UI: cash operations, buys, sells, the operations lists,
// edit and delete, and the error paths. Expected numbers are computed by hand from the
// business rules (docs/technical/backend/05_portfolios_module.md) and the stub FX rates
// (USD 1, EUR 1.1, PLN 0.25 -> PLN per USD = 4).

const CASH_LABEL = 'Saldo gotówkowe';
const INSUFFICIENT_CASH = 'Za mało środków na koncie portfela';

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

/** Clears the console errors a rejected request logs, when the test expects the rejection. */
const forgetExpectedErrors = (consoleErrors: string[]): void => {
  consoleErrors.splice(0, consoleErrors.length);
};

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

  test('a withdrawal lowers the cash balance by exactly the typed amount', async ({
    api,
    appPage,
  }) => {
    const pocket = await api.createPortfolio(uniqueName('Withdraw'), 'PLN');
    await api.operation(pocket.id, {
      operation_type: 'deposit',
      amount: 5000,
      operation_date: daysAgo(3),
    });
    await openPortfolio(appPage, pocket.name);
    await expect(cashCard(appPage)).toHaveText('5000,00 zł');

    const dialog = await openAction(appPage, 'Gotówka');
    await dialog.getByRole('tab', { name: 'Wypłata' }).click();
    await dialog.getByLabel('Kwota').fill('1200.25');
    await dialog.getByRole('button', { name: 'Wypłać', exact: true }).click();

    await expect(dialog).toBeHidden();
    await expect.poll(() => readText(cashCard(appPage))).toBe('3799,75 zł');
    const summary = await summaryOf(api, pocket.name);
    expect(summary.cash_balance).toBe(3799.75);
    // A withdrawal reduces the net deposits too.
    expect(summary.total_deposited).toBe(3799.75);
  });

  test('a withdrawal above the balance is refused with a Polish message', async ({
    api,
    appPage,
    consoleErrors,
  }) => {
    const pocket = await api.createPortfolio(uniqueName('Overdraw'), 'PLN');
    await api.operation(pocket.id, {
      operation_type: 'deposit',
      amount: 100,
      operation_date: daysAgo(1),
    });
    await openPortfolio(appPage, pocket.name);

    const dialog = await openAction(appPage, 'Gotówka');
    await dialog.getByRole('tab', { name: 'Wypłata' }).click();
    await dialog.getByLabel('Kwota').fill('150');
    await dialog.getByRole('button', { name: 'Wypłać', exact: true }).click();

    await expect(appPage.getByText(INSUFFICIENT_CASH)).toBeVisible();
    await expect(cashCard(appPage)).toHaveText('100,00 zł');
    expect((await summaryOf(api, pocket.name)).cash_balance).toBe(100);
    forgetExpectedErrors(consoleErrors); // the refused POST is logged by the browser
  });

  test('a zero deposit cannot be submitted', async ({ api, appPage }) => {
    const pocket = await api.createPortfolio(uniqueName('ZeroDeposit'), 'PLN');
    await openPortfolio(appPage, pocket.name);

    const dialog = await openAction(appPage, 'Gotówka');
    await dialog.getByLabel('Kwota').fill('0');

    await expect(dialog.getByRole('button', { name: 'Wpłać', exact: true })).toBeDisabled();
    expect((await summaryOf(api, pocket.name)).cash_balance).toBe(0);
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

  test('buying AAPL (USD) in a PLN portfolio converts the trade with the cross rate', async ({
    api,
    appPage,
  }) => {
    const pocket = await api.createPortfolio(uniqueName('BuyUSD'), 'PLN');
    await api.operation(pocket.id, {
      operation_type: 'deposit',
      amount: 10000,
      operation_date: daysAgo(5),
    });
    await openPortfolio(appPage, pocket.name);

    const dialog = await openAction(appPage, 'Kup aktywo');
    await pickAsset(dialog, 'AAPL');
    // 1 USD = 4 PLN, prefilled from the FX rate of the portfolio's currency.
    await expect(dialog.getByLabel(/^Kurs wymiany/)).toHaveValue('4');

    await dialog.getByLabel(/^Ilość/).fill('2');
    await dialog.getByLabel(/^Cena za jednostkę/).fill('100');
    await dialog.getByLabel(/^Prowizja/).fill('1');

    // (2 * 100 + 1) USD * 4 PLN/USD = 804 PLN.
    await expect(dialog.getByTestId('trade-total')).toHaveText('804,00 PLN');
    await expect(dialog.getByText('Razem w USD:')).toBeVisible();
    await expect(dialog.getByText('201,00 USD', { exact: true })).toBeVisible();
    await expect(dialog.getByText('4,0000', { exact: true })).toBeVisible();
    await dialog.getByRole('button', { name: 'Kup', exact: true }).click();

    await expect(dialog).toBeHidden();
    await expect.poll(() => readText(cashCard(appPage))).toBe('9196,00 zł');

    const [position] = await positionsOf(api, pocket.name);
    expect(position?.asset.ticker).toBe('AAPL');
    expect(position?.quantity).toBe(2);
    expect(position?.cost_basis).toBe(201);
    expect(position?.cost_basis_in_portfolio_currency).toBe(804);
  });

  test('buying more than the available cash is refused and nothing changes', async ({
    api,
    appPage,
    consoleErrors,
  }) => {
    const pocket = await api.createPortfolio(uniqueName('BuyTooMuch'), 'PLN');
    await api.operation(pocket.id, {
      operation_type: 'deposit',
      amount: 1000,
      operation_date: daysAgo(2),
    });
    await openPortfolio(appPage, pocket.name);

    const dialog = await openAction(appPage, 'Kup aktywo');
    await pickAsset(dialog, 'CDR.WA');
    await dialog.getByLabel(/^Ilość/).fill('10');
    await dialog.getByLabel(/^Cena za jednostkę/).fill('180');
    await dialog.getByRole('button', { name: 'Kup', exact: true }).click();

    await expect(appPage.getByText(INSUFFICIENT_CASH)).toBeVisible();
    await expect(cashCard(appPage)).toHaveText('1000,00 zł');
    expect(await positionsOf(api, pocket.name)).toEqual([]);
    forgetExpectedErrors(consoleErrors);
  });

  test('the buy button stays disabled until quantity and price are positive', async ({
    api,
    appPage,
  }) => {
    const pocket = await api.createPortfolio(uniqueName('BuyValidation'), 'PLN');
    await openPortfolio(appPage, pocket.name);

    const dialog = await openAction(appPage, 'Kup aktywo');
    await pickAsset(dialog, 'CDR.WA');
    const buy = dialog.getByRole('button', { name: 'Kup', exact: true });
    const quantity = dialog.getByLabel(/^Ilość/);
    const price = dialog.getByLabel(/^Cena za jednostkę/);

    await quantity.fill('0');
    await price.fill('180');
    await expect(buy).toBeDisabled();

    await quantity.fill('-3');
    await expect(buy).toBeDisabled();

    await quantity.fill('2');
    await price.fill('');
    await expect(buy).toBeDisabled();

    await price.fill('180');
    await expect(buy).toBeEnabled();
    expect(await positionsOf(api, pocket.name)).toEqual([]);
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

  test('selling the whole position removes it from the portfolio', async ({ api, appPage }) => {
    const pocket = await api.createPortfolio(uniqueName('FullSell'), 'PLN');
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

    const dialog = await openAction(appPage, 'Sprzedaj');
    await dialog.getByLabel('Wybierz pozycję').click();
    await appPage.getByRole('option', { name: /CDR\.WA/ }).click();
    await dialog.getByLabel(/^Ilość/).fill('10');
    await dialog.getByLabel(/^Cena za jednostkę/).fill('150');
    await dialog.getByRole('button', { name: 'Sprzedaj', exact: true }).click();

    await expect(dialog).toBeHidden();
    await expect.poll(() => readText(cashCard(appPage))).toBe('10 500,00 zł');
    expect(await positionsOf(api, pocket.name)).toEqual([]);
  });

  test('selling more than held is flagged in the form and cannot be submitted', async ({
    api,
    appPage,
  }) => {
    const pocket = await api.createPortfolio(uniqueName('Oversell'), 'PLN');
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

    const dialog = await openAction(appPage, 'Sprzedaj');
    await dialog.getByLabel('Wybierz pozycję').click();
    await appPage.getByRole('option', { name: /CDR\.WA/ }).click();
    await dialog.getByLabel(/^Ilość/).fill('11');
    await dialog.getByLabel(/^Cena za jednostkę/).fill('150');

    await expect(dialog).toContainText('Nie możesz sprzedać więcej niż posiadasz');
    await expect(dialog.getByRole('button', { name: 'Sprzedaj', exact: true })).toBeDisabled();
    expect((await positionsOf(api, pocket.name))[0]?.quantity).toBe(10);
  });

  // ADR-0002 (Accepted): a sale consumes the oldest buy lots first (FIFO), so the cost of the
  // remaining shares is the cost of the newest lot. The current ledger uses the weighted average
  // (docs/technical/backend/05_portfolios_module.md, "Sprzedaż"), which gives 150 per share here.
  test('cost basis left after a partial sell follows FIFO lots (ADR-0002)', async ({ api }) => {
    test.fail(
      true,
      'Known gap: FIFO lots (business ADR-0002) are not implemented; the cost basis is the moving average (docs/technical/backend/05_portfolios_module.md says so).'
    );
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
  /** Three operations, newest first in every list: sell (-1 day), buy (-2), deposit (-3). */
  async function seedHistory(api: Api, portfolioId: number, cdrId: number): Promise<void> {
    await api.operation(portfolioId, {
      operation_type: 'deposit',
      amount: 5000,
      operation_date: daysAgo(3),
    });
    await api.operation(portfolioId, {
      operation_type: 'buy',
      asset_id: cdrId,
      quantity: 10,
      price: 100,
      amount: 1000,
      fee: 0,
      fx_rate: 1,
      operation_date: daysAgo(2),
    });
    await api.operation(portfolioId, {
      operation_type: 'sell',
      asset_id: cdrId,
      quantity: 5,
      price: 120,
      amount: 600,
      fee: 0,
      fx_rate: 1,
      operation_date: daysAgo(1),
    });
  }

  test('the operations page lists types and signed amounts, newest first', async ({
    api,
    appPage,
  }) => {
    const pocket = await api.createPortfolio(uniqueName('ListAll'), 'PLN');
    await seedHistory(api, pocket.id, (await api.asset('CDR.WA')).id);

    await appPage.goto('/operations');
    const rows = appPage.locator('tbody tr');
    await expect(rows).toHaveCount(3);
    await expect(rows.nth(0)).toContainText('Sprzedaż');
    await expect(rows.nth(0)).toContainText('+600,00');
    await expect(rows.nth(1)).toContainText('Kupno');
    await expect(rows.nth(1)).toContainText('−1000,00');
    await expect(rows.nth(2)).toContainText('Wpłata');
    await expect(rows.nth(2)).toContainText('+5000,00');
  });

  test('the portfolio history lists the same operations', async ({ api, appPage }) => {
    const pocket = await api.createPortfolio(uniqueName('History'), 'PLN');
    await seedHistory(api, pocket.id, (await api.asset('CDR.WA')).id);

    await appPage.goto(pocketPath(pocket.name, 'history'));
    const rows = appPage.locator('tbody tr');
    await expect(rows).toHaveCount(3);
    await expect(rows.nth(0)).toContainText('Sprzedaż');
    await expect(rows.nth(2)).toContainText('Wpłata');
  });

  test('editing a deposit amount recomputes the cash balance', async ({ api, appPage }) => {
    const pocket = await api.createPortfolio(uniqueName('EditDeposit'), 'PLN');
    await seedHistory(api, pocket.id, (await api.asset('CDR.WA')).id);

    await appPage.goto(pocketPath(pocket.name, 'history'));
    const depositRow = appPage.locator('tbody tr').filter({ hasText: 'Wpłata' });
    await depositRow.getByRole('button', { name: 'Edytuj operację' }).click();

    const dialog = appPage.getByRole('dialog');
    await dialog.getByLabel('Kwota').fill('6000');
    await dialog.getByRole('button', { name: 'Zapisz', exact: true }).click();

    await expect(dialog).toBeHidden();
    await expect(depositRow).toContainText('+6000,00');
    await openPortfolio(appPage, pocket.name);
    // 6000 - 1000 (buy) + 600 (sell) = 5600.
    await expect.poll(() => readText(cashCard(appPage))).toBe('5600,00 zł');
    expect((await summaryOf(api, pocket.name)).cash_balance).toBe(5600);
  });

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

  test('deleting a deposit that paid for a buy is refused and nothing is deleted', async ({
    api,
    appPage,
    consoleErrors,
  }) => {
    const pocket = await api.createPortfolio(uniqueName('DeleteFunding'), 'PLN');
    const cdr = await api.asset('CDR.WA');
    const deposit = await api.operation(pocket.id, {
      operation_type: 'deposit',
      amount: 1000,
      operation_date: daysAgo(3),
    });
    await api.operation(pocket.id, {
      operation_type: 'buy',
      asset_id: cdr.id,
      quantity: 5,
      price: 200,
      amount: 1000,
      fee: 0,
      fx_rate: 1,
      operation_date: daysAgo(2),
    });

    await appPage.goto(pocketPath(pocket.name, 'history'));
    const depositRow = appPage.locator('tbody tr').filter({ hasText: 'Wpłata' });
    await depositRow.getByRole('button', { name: 'Usuń operację' }).click();
    await appPage.getByRole('dialog').getByRole('button', { name: 'Usuń', exact: true }).click();

    await expect(appPage.getByText(INSUFFICIENT_CASH)).toBeVisible();
    const remaining = (await operationsOf(api, pocket.name)).map((o) => o.id);
    expect(remaining).toContain(deposit.id);
    forgetExpectedErrors(consoleErrors);
  });
});
