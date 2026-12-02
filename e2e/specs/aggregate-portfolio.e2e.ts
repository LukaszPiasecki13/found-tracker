import type { Page } from '@playwright/test';
import {
  type Api,
  daysAgo,
  expect,
  loginInBrowser,
  pocketPath,
  registerApiUser,
  test,
  uniqueName,
} from './fixtures';

// The "Wszystkie portfele" view: the portfolio switcher in the top bar, `/portfolio`,
// `/portfolio/history`, the contextual sidebar and the account currency (Settings > My account).
// The same asset (AAPL, quoted in USD) is held in a USD and a PLN portfolio. Stub FX:
// USD->PLN 4 (see `stub/market_data.py`).

interface AccountPositions {
  currency: string;
  total_value: number;
  positions: {
    asset: { ticker: string };
    quantity: number;
    market_value: number;
    holdings: { portfolio_name: string; quantity: number; market_value: number }[];
  }[];
}

interface Portfolios {
  usName: string;
  plName: string;
}

/** A USD and a PLN portfolio that both hold AAPL (10 and 5 shares), 10 and 5 days ago. */
async function seedTwoPortfolios(api: Api): Promise<Portfolios> {
  const usName = uniqueName('Konto USD');
  const plName = uniqueName('Konto PLN');
  const aapl = await api.asset('AAPL');
  const us = await api.createPortfolio(usName, 'USD');
  const pl = await api.createPortfolio(plName, 'PLN');
  await api.operation(us.id, {
    operation_type: 'deposit',
    amount: 5000,
    operation_date: daysAgo(30),
  });
  await api.operation(pl.id, {
    operation_type: 'deposit',
    amount: 20000,
    operation_date: daysAgo(30),
  });
  await api.operation(us.id, {
    operation_type: 'buy',
    asset_id: aapl.id,
    quantity: 10,
    price: 180,
    fx_rate: 1,
    operation_date: daysAgo(10),
  });
  await api.operation(pl.id, {
    operation_type: 'buy',
    asset_id: aapl.id,
    quantity: 5,
    price: 180,
    fx_rate: 4,
    operation_date: daysAgo(5),
  });
  return { usName, plName };
}

const switcher = (page: Page) => page.getByRole('button', { name: /^Wybrany widok:/ });

const currentPath = (page: Page): string => new URL(page.url()).pathname;

async function openSwitcher(page: Page) {
  await switcher(page).click();
  const menu = page.getByRole('menu');
  await expect(menu).toBeVisible();
  return menu;
}

test.describe('portfolio switcher and sidebar', () => {
  test('lists all portfolios and each portfolio, and navigates between the views', async ({
    appPage: page,
    api,
  }) => {
    const { usName, plName } = await seedTwoPortfolios(api);
    await page.goto('/');

    const menu = await openSwitcher(page);
    const rows = menu.getByRole('menuitem');
    await expect(rows.first()).toContainText('Wszystkie portfele');
    await expect(rows.filter({ hasText: usName })).toContainText('$');
    await expect(rows.filter({ hasText: plName })).toContainText('zł');
    await expect(rows.filter({ hasText: 'Dodaj portfel' })).toBeVisible();

    await rows.filter({ hasText: usName }).click();
    await expect.poll(() => currentPath(page)).toBe(pocketPath(usName));
    await expect(switcher(page)).toHaveAccessibleName(`Wybrany widok: ${usName}`);

    await (await openSwitcher(page)).getByRole('menuitem', { name: /^Wszystkie portfele/ }).click();
    await expect.poll(() => currentPath(page)).toBe('/portfolio');
    await expect(switcher(page)).toHaveAccessibleName('Wybrany widok: Wszystkie portfele');
  });

  test('the sidebar has no portfolios section and follows the selected view', async ({
    appPage: page,
    api,
  }) => {
    const { usName } = await seedTwoPortfolios(api);
    const nav = page.getByRole('navigation');

    await page.goto('/portfolio');
    await expect(nav.getByRole('button', { name: 'Moje portfele' })).toHaveCount(0);
    for (const name of ['Dashboard', 'Wykresy', 'Przegląd i walory', 'Historia operacji']) {
      await expect(nav.getByRole('link', { name })).toBeVisible();
    }
    await expect(nav.getByRole('link', { name: 'Przegląd i walory' })).toHaveAttribute(
      'href',
      '/portfolio'
    );
    await expect(nav.getByRole('link', { name: 'Przegląd i walory' })).toHaveClass(/Mui-selected/);

    await page.goto(pocketPath(usName));
    await expect(nav.getByRole('link', { name: 'Historia operacji' })).toHaveAttribute(
      'href',
      pocketPath(usName, 'history')
    );
  });

  test('remembers the last view per user outside the portfolio routes', async ({
    appPage: page,
    api,
    request,
  }) => {
    const { usName } = await seedTwoPortfolios(api);
    await page.goto(pocketPath(usName));
    await expect(switcher(page)).toHaveAccessibleName(`Wybrany widok: ${usName}`);

    await page.goto('/charts');
    await expect(switcher(page)).toHaveAccessibleName(`Wybrany widok: ${usName}`);
    await page.reload();
    await expect(switcher(page)).toHaveAccessibleName(`Wybrany widok: ${usName}`);

    // Another user on the same browser starts from "Wszystkie portfele".
    const other = await registerApiUser(request);
    await loginInBrowser(page, other);
    await page.goto('/charts');
    await expect(switcher(page)).toHaveAccessibleName('Wybrany widok: Wszystkie portfele');
  });
});

test.describe('/portfolio', () => {
  test('merges the asset held in two portfolios into one row, read only', async ({
    appPage: page,
    api,
  }) => {
    const { usName, plName } = await seedTwoPortfolios(api);

    await page.goto('/portfolio');

    await expect(page.getByRole('heading', { level: 1, name: 'Wszystkie portfele' })).toBeVisible();
    for (const card of ['Wartość całkowita', 'Wartość pozycji', 'Saldo gotówkowe', 'Zysk/Strata']) {
      await expect(page.getByText(card, { exact: true })).toBeVisible();
    }
    const row = page.getByRole('row').filter({ hasText: 'AAPL' });
    await expect(row).toHaveCount(1);
    await expect(row).toContainText('15');
    await expect(row).toContainText('2 portfele');

    await row.getByRole('button', { name: 'AAPL: podział na portfele' }).click();
    const split = page.getByRole('table', { name: 'AAPL: portfele' });
    await expect(split).toContainText(usName);
    await expect(split).toContainText(plName);

    // The row is the sum of the portfolios, as the API reports it.
    const account = await api.get<AccountPositions>('/portfolios/account-positions');
    expect(account.currency).toBe('PLN');
    const [merged] = account.positions;
    expect(merged?.asset.ticker).toBe('AAPL');
    expect(merged?.quantity).toBe(15);
    const parts = merged?.holdings.reduce((sum, h) => sum + h.market_value, 0) ?? 0;
    expect(Math.abs(parts - (merged?.market_value ?? 0))).toBeLessThan(0.01);

    for (const action of ['Kup aktywo', 'Sprzedaj', 'Gotówka', 'Import', 'Edytuj']) {
      await expect(page.getByRole('button', { name: action, exact: true })).toHaveCount(0);
    }
    await expect(page.getByRole('heading', { name: 'Wykresy' })).toBeVisible();
  });

  test('/portfolio/history lists the operations of all portfolios with the portfolio column', async ({
    appPage: page,
    api,
  }) => {
    const { usName, plName } = await seedTwoPortfolios(api);

    await page.goto('/portfolio/history');

    await expect(page.getByRole('columnheader', { name: 'Portfel' })).toBeVisible();
    await expect(page.getByRole('cell', { name: usName }).first()).toBeVisible();
    await expect(page.getByRole('cell', { name: plName }).first()).toBeVisible();
  });
});

test.describe('account currency', () => {
  test('changing it in Settings changes /portfolio, the account charts and the dashboard', async ({
    appPage: page,
    api,
  }) => {
    await seedTwoPortfolios(api);
    await page.goto('/portfolio');
    await expect(page.getByText('w walucie konta (PLN)')).toBeVisible();

    await page.getByRole('button', { name: /@example\.com/ }).click();
    await page.getByRole('menuitem', { name: 'Ustawienia' }).click();
    await page.getByRole('combobox', { name: 'Waluta konta' }).click();
    await page.getByRole('option', { name: 'USD', exact: true }).click();
    await expect(page.getByText('Waluta konta zmieniona')).toBeVisible();

    const me = await api.get<{ base_currency_id: number }>('/auth/me');
    expect(me.base_currency_id).toBe((await api.currency('USD')).id);
    await page.keyboard.press('Escape');

    await expect(page.getByText('w walucie konta (USD)')).toBeVisible();
    const account = await api.get<AccountPositions>('/portfolios/account-positions');
    expect(account.currency).toBe('USD');

    await page.goto('/');
    await expect(page.getByText('Całkowita wartość')).toBeVisible();
    await expect(page.getByText(/\d\s?USD/).first()).toBeVisible();

    await page.goto('/charts');
    await expect(page.getByText(/\bUSD\b/).first()).toBeVisible();
    const split = await api.get<{ currency: string }>('/portfolios/currency-split');
    expect(split.currency).toBe('USD');

    // Back to PLN.
    await api.raw('patch', '/auth/me', { base_currency_id: (await api.currency('PLN')).id });
    await page.goto('/portfolio');
    await expect(page.getByText('w walucie konta (PLN)')).toBeVisible();
  });
});
