import type { Locator, Page, Response } from '@playwright/test';
import { expect, test, uniqueName, type Api } from './fixtures';

// Portfolio comparison on the "Porównanie" tab of the charts page (`/charts`): 1-4 selected
// portfolios (and benchmarks) over time.
//
// The first tab shows the account or one portfolio's own charts (a vectors request without a
// `vectors` parameter). The comparison tab asks `GET /portfolios/portfolio-vectors` once per
// selected portfolio (interval 1d, vectors pocket_value_vector, profit_vector, twr_index_vector)
// and draws three charts:
// "Zwrot względny (%)" = (twr_index - 1) * 100, "Wartość portfeli" and "Profit / Loss".
// Expected numbers are computed from the stub market data (`backend/e2e/stub_market_data.py`):
//   price(ticker, day) = base * (1 + 0.0005 * days since 2024-01-01), no close on weekends,
//   USD->PLN 4, EUR->PLN 4.4. All dates below are fixed so the numbers are exact.
// Chart value = cash + quantity x close x fx; the TWR follows ADR-0004 (daily return =
// (V_t - V_t-1 - flow_t) / V_t-1, a day that starts with no value counts as 0).

const FROM = '2025-03-03'; // Monday
const TO = '2025-03-15'; // Saturday: its value is the Friday close
const DAYS = 13; // 03-03 .. 03-15 inclusive

const RETURN_CARD = 'Zwrot względny (%)';
const VALUE_CARD = 'Wartość portfeli';
const PROFIT_CARD = 'Profit / Loss';

type Series = (number | null)[];

interface Vectors {
  date?: string[];
  pocket_value_vector?: Series;
  profit_vector?: Series;
  twr_index_vector?: Series;
  benchmarks?: Record<string, Series>;
}

interface Seeded {
  alpha: string; // PLN, CDR.WA, from 03-03, plus an idle deposit on 03-06
  beta: string; // PLN, AAPL (USD, fx 4), from 03-05
  gamma: string; // EUR, SAP.DE, from 03-10, partial sell on 03-12
  delta: string; // PLN, no operations
  epsilon: string; // PLN, no operations
  ids: { alpha: number; beta: number; gamma: number };
}

const at = (day: string): string => `${day}T12:00:00Z`;

async function seed(api: Api): Promise<Seeded> {
  const [cdr, aapl, sap] = await Promise.all([
    api.asset('CDR.WA'),
    api.asset('AAPL'),
    api.asset('SAP.DE'),
  ]);
  const names = {
    alpha: uniqueName('Alpha'),
    beta: uniqueName('Beta'),
    gamma: uniqueName('Gamma'),
    delta: uniqueName('Delta'),
    epsilon: uniqueName('Epsilon'),
  };
  const alpha = await api.createPortfolio(names.alpha, 'PLN');
  const beta = await api.createPortfolio(names.beta, 'PLN');
  const gamma = await api.createPortfolio(names.gamma, 'EUR');
  await api.createPortfolio(names.delta, 'PLN');
  await api.createPortfolio(names.epsilon, 'PLN');

  // Alpha: 10 CDR.WA at the 03-03 close (145.62), then an idle 1000 PLN deposit.
  await api.operation(alpha.id, {
    operation_type: 'deposit',
    operation_date: at('2025-03-03'),
    amount: 1456.2,
  });
  await api.operation(alpha.id, {
    operation_type: 'buy',
    operation_date: at('2025-03-03'),
    asset_id: cdr.id,
    quantity: 10,
    price: 145.62,
  });
  await api.operation(alpha.id, {
    operation_type: 'deposit',
    operation_date: at('2025-03-06'),
    amount: 1000,
  });
  // Beta: 5 AAPL at the 03-05 close (218.61 USD) booked at fx 4 -> 4372.2 PLN.
  await api.operation(beta.id, {
    operation_type: 'deposit',
    operation_date: at('2025-03-05'),
    amount: 4372.2,
  });
  await api.operation(beta.id, {
    operation_type: 'buy',
    operation_date: at('2025-03-05'),
    asset_id: aapl.id,
    quantity: 5,
    price: 218.61,
    fx_rate: 4,
  });
  // Gamma (EUR): 20 SAP.DE at the 03-10 close (170.38), 5 sold at the 03-12 close (170.52).
  await api.operation(gamma.id, {
    operation_type: 'deposit',
    operation_date: at('2025-03-10'),
    amount: 3407.6,
  });
  await api.operation(gamma.id, {
    operation_type: 'buy',
    operation_date: at('2025-03-10'),
    asset_id: sap.id,
    quantity: 20,
    price: 170.38,
  });
  await api.operation(gamma.id, {
    operation_type: 'sell',
    operation_date: at('2025-03-12'),
    asset_id: sap.id,
    quantity: 5,
    price: 170.52,
  });
  return { ...names, ids: { alpha: alpha.id, beta: beta.id, gamma: gamma.id } };
}

// --- helpers -----------------------------------------------------------------------------

/**
 * Which `portfolio-vectors` request is meant. `pocket`: the single-portfolio view (no `vectors`
 * parameter) of `name`. `comparison`: the comparison view of `name` (exactly the three vectors).
 * `comparison+benchmarks`: the one comparison request that carries the benchmarks, whichever
 * portfolio that is (the first in the list order of the page, not the first ticked).
 */
type Variant = 'pocket' | 'comparison' | 'comparison+benchmarks';

const isVectorsResponse =
  (name: string | null, variant: Variant, requireBenchmarks = false) =>
  (response: Response) => {
    const url = new URL(response.url());
    if (url.pathname !== '/portfolios/portfolio-vectors' || response.request().method() !== 'GET') {
      return false;
    }
    if (name !== null && url.searchParams.get('portfolioName') !== name) return false;
    const rawVectors = url.searchParams.get('vectors');
    const vectors = rawVectors === null ? null : (JSON.parse(rawVectors) as string[]);
    const hasBenchmarks = url.searchParams.has('benchmarks');
    switch (variant) {
      case 'pocket':
        return vectors === null && (!requireBenchmarks || hasBenchmarks);
      case 'comparison':
        return vectors !== null && vectors.length === 3 && !vectors.includes('benchmarks');
      case 'comparison+benchmarks':
        return vectors !== null && vectors.includes('benchmarks') && hasBenchmarks;
    }
  };

const checkbox = (page: Page, name: string): Locator =>
  page.getByRole('checkbox', { name, exact: true });

const card = (page: Page, title: string): Locator =>
  page.locator('.MuiCard-root').filter({ hasText: title });

const lines = (chart: Locator): Locator => chart.locator('path.recharts-line-curve[d]');

const legendNames = (chart: Locator): Promise<string[]> =>
  chart.locator('.recharts-legend-item-text').allTextContents();

/** Opens `/charts` on the first tab (the account or one portfolio). */
async function openCharts(page: Page): Promise<void> {
  await page.goto('/charts');
  await expect(page.getByRole('heading', { name: 'Wykresy', exact: true })).toBeVisible();
}

/** Opens `/charts` and switches to the comparison tab. */
async function openComparison(page: Page): Promise<void> {
  await openCharts(page);
  await page.getByRole('tab', { name: 'Porównanie', exact: true }).click();
  await expect(page.getByRole('tab', { name: 'Porównanie', exact: true })).toHaveAttribute(
    'aria-selected',
    'true'
  );
}

/** Picks a portfolio in the view selector of the first tab. */
async function chooseView(page: Page, name: string): Promise<void> {
  await page.getByRole('combobox', { name: 'Widok' }).click();
  await page.getByRole('option', { name: new RegExp(`^${name} \\(`) }).click();
}

async function setRange(page: Page, from: string, to: string): Promise<void> {
  await page.getByLabel('Od', { exact: true }).fill(from);
  await page.getByLabel('Do', { exact: true }).fill(to);
}

/** Ticks the portfolios of the comparison tab and returns the vectors API response of each. */
async function select(
  page: Page,
  names: string[],
  variant: Variant = 'comparison'
): Promise<Record<string, Vectors>> {
  const waits = names.map((name) => page.waitForResponse(isVectorsResponse(name, variant)));
  for (const name of names) await checkbox(page, name).check();
  const responses = await Promise.all(waits);
  const result: Record<string, Vectors> = {};
  for (const [i, response] of responses.entries()) {
    expect(response.status()).toBe(200);
    result[names[i] as string] = (await response.json()) as Vectors;
  }
  return result;
}

function expectSeries(actual: Series | undefined, expected: number[], digits = 6): void {
  expect(actual, 'series is present').toBeDefined();
  expect(actual).toHaveLength(expected.length);
  expected.forEach((value, i) => {
    const got = (actual as Series)[i];
    expect(got, `index ${i}`).not.toBeNull();
    expect(got as number, `index ${i}`).toBeCloseTo(value, digits);
  });
}

/**
 * The daily TWR of ADR-0004 (Portfolio Performance): 1 + r = (value + outflow) / (yesterday +
 * inflow), an inflow counting from the start of the day. Net deposits are value - profit.
 */
function twrFrom(value: number[], profit: number[]): number[] {
  let index = 1;
  return value.map((v, i) => {
    const deposits = v - (profit[i] ?? 0);
    const previousDeposits = i === 0 ? 0 : (value[i - 1] ?? 0) - (profit[i - 1] ?? 0);
    const flow = deposits - previousDeposits;
    const base = (i === 0 ? 0 : (value[i - 1] ?? 0)) + Math.max(flow, 0);
    if (i > 0 && base > 0) index *= (v + Math.max(-flow, 0)) / base;
    return index;
  });
}

// Hand-computed reference series for 2025-03-03 .. 2025-03-15 (weekend days repeat Friday).
// Alpha: V = 1456.2 (cash 1456.2 -> 10 CDR) + 6/10 per CDR step..., +1000 idle cash from 03-06.
const ALPHA_VALUE = [
  1456.2, 1456.8, 1457.4, 2458.0, 2458.6, 2458.6, 2458.6, 2460.4, 2461.0, 2461.6, 2462.2, 2462.8,
  2462.8,
];
const ALPHA_PROFIT = [0, 0.6, 1.2, 1.8, 2.4, 2.4, 2.4, 4.2, 4.8, 5.4, 6.0, 6.6, 6.6];
const ALPHA_TWR = twrFrom(ALPHA_VALUE, ALPHA_PROFIT);
// Beta: starts 03-05 (0 before), 5 AAPL x 4 PLN/USD, +0.09 USD per day x 5 x 4 = +1.8 PLN/day.
const BETA_VALUE = [
  0, 0, 4372.2, 4374.0, 4375.8, 4375.8, 4375.8, 4381.2, 4383.0, 4384.8, 4386.6, 4388.4, 4388.4,
];
const BETA_PROFIT = [0, 0, 0, 1.8, 3.6, 3.6, 3.6, 9.0, 10.8, 12.6, 14.4, 16.2, 16.2];
const BETA_TWR = twrFrom(BETA_VALUE, BETA_PROFIT);
// Gamma (EUR): starts 03-10; 20 SAP then 15 SAP + 852.6 cash after the 03-12 sell.
const GAMMA_VALUE = [0, 0, 0, 0, 0, 0, 0, 3407.6, 3409.0, 3410.4, 3411.45, 3412.5, 3412.5];
const GAMMA_PROFIT = [0, 0, 0, 0, 0, 0, 0, 0, 1.4, 2.8, 3.85, 4.9, 4.9];
const GAMMA_TWR = twrFrom(GAMMA_VALUE, GAMMA_PROFIT);

/** Bounding box of a card's chart, scrolled into the viewport (mouse coordinates are viewport ones). */
async function chartBox(chartCard: Locator) {
  const wrapper = chartCard.locator('.recharts-wrapper');
  await wrapper.scrollIntoViewIfNeeded();
  return wrapper.boundingBox();
}

/** Moves the mouse over a chart `offset` px from its left edge (two moves: Recharts needs a hover). */
async function hoverAt(
  page: Page,
  box: { x: number; y: number; height: number },
  offset: number
): Promise<void> {
  await page.mouse.move(box.x + offset - 1, box.y + box.height / 2 + 1);
  await page.mouse.move(box.x + offset, box.y + box.height / 2);
}

// --- tests -------------------------------------------------------------------------------

test.describe('portfolio comparison on /charts', () => {
  test('three portfolios (PLN/CDR, PLN/AAPL, EUR/SAP) over one range: API series match the hand-computed values', async ({
    api,
    appPage,
  }) => {
    const s = await seed(api);
    await openComparison(appPage);
    await setRange(appPage, FROM, TO);

    // Only the comparison requests (those with an explicit `vectors` parameter).
    const requests: URL[] = [];
    appPage.on('request', (request) => {
      if (!request.url().includes('/portfolios/portfolio-vectors')) return;
      const url = new URL(request.url());
      if (url.searchParams.get('vectors') !== null) requests.push(url);
    });
    const data = await select(appPage, [s.alpha, s.beta, s.gamma]);

    // One request per portfolio, 1-day interval, the three vectors, no benchmarks.
    expect(requests).toHaveLength(3);
    for (const url of requests) {
      expect(url.searchParams.get('startDate')).toBe(FROM);
      expect(url.searchParams.get('endDate')).toBe(TO);
      expect(url.searchParams.get('interval')).toBe('1d');
      expect(JSON.parse(url.searchParams.get('vectors') ?? '[]')).toEqual([
        'pocket_value_vector',
        'profit_vector',
        'twr_index_vector',
      ]);
      expect(url.searchParams.has('benchmarks')).toBe(false);
    }

    const alpha = data[s.alpha] as Vectors;
    const beta = data[s.beta] as Vectors;
    const gamma = data[s.gamma] as Vectors;
    for (const vectors of [alpha, beta, gamma]) {
      expect(vectors.date).toHaveLength(DAYS);
      expect(vectors.date?.[0]).toBe(`${FROM}T00:00:00`);
      expect(vectors.date?.[DAYS - 1]).toBe(`${TO}T00:00:00`);
    }

    expectSeries(alpha.pocket_value_vector, ALPHA_VALUE);
    expectSeries(alpha.profit_vector, ALPHA_PROFIT);
    expectSeries(alpha.twr_index_vector, ALPHA_TWR);
    expectSeries(beta.pocket_value_vector, BETA_VALUE);
    expectSeries(beta.profit_vector, BETA_PROFIT);
    expectSeries(beta.twr_index_vector, BETA_TWR);
    expectSeries(gamma.pocket_value_vector, GAMMA_VALUE);
    expectSeries(gamma.profit_vector, GAMMA_PROFIT);
    expectSeries(gamma.twr_index_vector, GAMMA_TWR);

    // Spot checks computed by hand (not through the arrays above):
    // Alpha 03-13: 1456.2 + 1000 + 10 x (146.22 - 145.62) = 2462.2.
    expect(alpha.pocket_value_vector?.[10]).toBeCloseTo(2462.2, 6);
    // Beta 03-13: 5 x 4 x 219.33 USD close = 4386.6 PLN of AAPL (cost 4372.2, profit 14.4).
    expect(beta.profit_vector?.[10]).toBeCloseTo(14.4, 6);
    // Gamma 03-13 (EUR): 852.6 cash + 15 x 170.59 = 3411.45.
    expect(gamma.pocket_value_vector?.[10]).toBeCloseTo(3411.45, 6);
  });

  test('the three charts draw one line per portfolio with the portfolio names in the legend', async ({
    api,
    appPage,
  }) => {
    const s = await seed(api);
    await openComparison(appPage);
    await setRange(appPage, FROM, TO);
    await select(appPage, [s.alpha, s.beta, s.gamma]);

    // Returns are percents, so the legend is the plain names; value and profit are amounts in
    // each portfolio's own currency, so with PLN and EUR portfolios selected the legend says which.
    const legends = new Map([
      [RETURN_CARD, [s.alpha, s.beta, s.gamma]],
      [VALUE_CARD, [`${s.alpha} (PLN)`, `${s.beta} (PLN)`, `${s.gamma} (EUR)`]],
      [PROFIT_CARD, [`${s.alpha} (PLN)`, `${s.beta} (PLN)`, `${s.gamma} (EUR)`]],
    ]);
    for (const [title, expected] of legends) {
      const chart = card(appPage, title);
      await expect(lines(chart)).toHaveCount(3);
      expect((await legendNames(chart)).sort()).toEqual([...expected].sort());
    }
    // Subtitle of the return chart tells where each portfolio's own base starts.
    const returnCard = card(appPage, RETURN_CARD);
    await expect(returnCard).toContainText(`${s.alpha}: 03.03.2025`);
    await expect(returnCard).toContainText(`${s.beta}: 05.03.2025`);
    await expect(returnCard).toContainText(`${s.gamma}: 10.03.2025`);
  });

  test('returns are comparable: rebased to 0% at the start and unaffected by deposits, size and currency', async ({
    api,
    appPage,
  }) => {
    const s = await seed(api);
    const sap = await api.asset('SAP.DE');
    // The same 20 SAP.DE bought on the same day, in a PLN portfolio (fx 4.4) ten times larger.
    const big = await api.createPortfolio(uniqueName('Big PLN'), 'PLN');
    await api.operation(big.id, {
      operation_type: 'deposit',
      operation_date: at('2025-03-10'),
      amount: 34076 * 4.4,
    });
    await api.operation(big.id, {
      operation_type: 'buy',
      operation_date: at('2025-03-10'),
      asset_id: sap.id,
      quantity: 200,
      price: 170.38,
      fx_rate: 4.4,
    });
    await api.operation(big.id, {
      operation_type: 'sell',
      operation_date: at('2025-03-12'),
      asset_id: sap.id,
      quantity: 50,
      price: 170.52,
      fx_rate: 4.4,
    });

    await openComparison(appPage);
    await setRange(appPage, FROM, TO);
    const data = await select(appPage, [s.gamma, big.name]);
    const eur = data[s.gamma] as Vectors;
    const pln = data[big.name] as Vectors;

    // Same economics -> the same TWR, though the value is 44x (10 x 4.4) and in another currency.
    expectSeries(pln.twr_index_vector, GAMMA_TWR);
    expectSeries(eur.twr_index_vector, GAMMA_TWR);
    expect(pln.pocket_value_vector?.[DAYS - 1]).toBeCloseTo(3412.5 * 44, 4);

    // Every series is rebased: index 1 (0%) on the first day with value.
    const alpha = await api.get<Vectors>('/portfolios/portfolio-vectors', {
      portfolioName: s.alpha,
      startDate: FROM,
      endDate: TO,
      interval: '1d',
      vectors: JSON.stringify(['twr_index_vector']),
    });
    expect(alpha.twr_index_vector?.[0]).toBe(1);

    // Both lines sit on top of each other on the return chart.
    const returnCard = card(appPage, RETURN_CARD);
    await expect(lines(returnCard)).toHaveCount(2);
    const box = await chartBox(returnCard);
    if (!box) throw new Error('chart has no box');
    await hoverAt(appPage, box, box.width - 25);
    const tooltip = returnCard.locator('.recharts-tooltip-wrapper');
    await expect(tooltip).toContainText(`${s.gamma} : 0,14`);
    await expect(tooltip).toContainText(`${big.name} : 0,14`);
  });

  test('at most four portfolios can be selected; the rest are disabled until one is unticked', async ({
    api,
    appPage,
  }) => {
    const s = await seed(api);
    await openComparison(appPage);
    await setRange(appPage, FROM, TO);
    await select(appPage, [s.alpha, s.beta, s.gamma, s.delta]);

    await expect(checkbox(appPage, s.epsilon)).toBeDisabled();
    for (const name of [s.alpha, s.beta, s.gamma, s.delta]) {
      await expect(checkbox(appPage, name)).toBeEnabled();
    }

    await checkbox(appPage, s.alpha).uncheck();
    await expect(checkbox(appPage, s.epsilon)).toBeEnabled();
    await checkbox(appPage, s.epsilon).check();
    await expect(checkbox(appPage, s.alpha)).toBeDisabled();
  });

  test('API: unsupported interval and bad vectors are rejected with a code (the UI has no interval control)', async ({
    api,
    appPage,
  }) => {
    const s = await seed(api);
    const params = (extra: Record<string, string>) => {
      const query = new URLSearchParams({
        portfolioName: s.alpha,
        startDate: FROM,
        endDate: TO,
        interval: '1d',
        vectors: '["twr_index_vector"]',
        ...extra,
      });
      return `/portfolios/portfolio-vectors?${query.toString()}`;
    };
    const weekly = await api.raw('get', params({ interval: '1w' }));
    expect(weekly.status()).toBe(400);
    expect(((await weekly.json()) as { code: string }).code).toBe('UNSUPPORTED_INTERVAL');
    const badVectors = await api.raw('get', params({ vectors: 'nope' }));
    expect(badVectors.status()).toBe(400);
    expect(((await badVectors.json()) as { code: string }).code).toBe('INVALID_VECTORS');
    const reversed = await api.raw('get', params({ startDate: TO, endDate: FROM }));
    expect(reversed.status()).toBe(400);
    expect(((await reversed.json()) as { code: string }).code).toBe('INVALID_DATE_RANGE');

    await openComparison(appPage);
    await expect(appPage.getByRole('button', { name: /interwał|interval/i })).toHaveCount(0);
  });

  test('the page state is local: nothing goes into the URL and a reload shows the account', async ({
    api,
    appPage,
  }) => {
    const s = await seed(api);
    await openComparison(appPage);
    await setRange(appPage, FROM, TO);
    await select(appPage, [s.alpha, s.beta]);
    expect(new URL(appPage.url()).search).toBe('');

    await appPage.reload();
    await expect(appPage.getByRole('tab', { name: 'Wykresy', exact: true })).toHaveAttribute(
      'aria-selected',
      'true'
    );
    await expect(card(appPage, 'Wartość konta i wpłaty netto')).toBeVisible();
    await appPage.getByRole('tab', { name: 'Porównanie', exact: true }).click();
    await expect(checkbox(appPage, s.alpha)).not.toBeChecked();
    await expect(checkbox(appPage, s.beta)).not.toBeChecked();
  });

  test('switching tabs keeps the selection and the range of each tab', async ({ api, appPage }) => {
    const s = await seed(api);
    await openComparison(appPage);
    await setRange(appPage, FROM, TO);
    await select(appPage, [s.alpha, s.beta]);

    await appPage.getByRole('tab', { name: 'Wykresy', exact: true }).click();
    await expect(card(appPage, 'Wartość konta i wpłaty netto')).toBeVisible();
    await expect(appPage.getByLabel('Od', { exact: true })).not.toHaveValue(FROM);

    await appPage.getByRole('tab', { name: 'Porównanie', exact: true }).click();
    await expect(checkbox(appPage, s.alpha)).toBeChecked();
    await expect(checkbox(appPage, s.beta)).toBeChecked();
    await expect(appPage.getByLabel('Od', { exact: true })).toHaveValue(FROM);
  });

  test('with no portfolio the tab asks for one', async ({ api, appPage }) => {
    const s = await seed(api);
    await openComparison(appPage);
    await expect(appPage.getByText('Wybierz co najmniej jeden portfel.')).toBeVisible();
    await checkbox(appPage, s.alpha).check();
    await expect(appPage.getByText('Wybierz co najmniej jeden portfel.')).toHaveCount(0);
  });

  test.describe('benchmarks', () => {
    test('a selected S&P500 benchmark is drawn as a dashed line named "S&P500", rebased to 0%', async ({
      api,
      appPage,
    }) => {
      const s = await seed(api);
      await openCharts(appPage);
      await setRange(appPage, FROM, TO);
      await chooseView(appPage, s.alpha);
      const wait = appPage.waitForResponse(isVectorsResponse(s.alpha, 'pocket', true));
      await appPage.getByRole('checkbox', { name: 'S&P500' }).check();
      const response = await wait;
      const body = (await response.json()) as Vectors;
      expect(new URL(response.url()).searchParams.get('benchmarks')).toBe('["sp500"]');

      // ADR-0008: benchmarks are normalised to 1.0 at the range start. The stub knows ^GSPC
      // (USD 4700 * (1 + 0.0005 d)) and USD->PLN is the constant 4: in a PLN portfolio the
      // index on day 0 must still be 1.0 (0% on the chart), not 4.0 (+300%).
      expect(body.benchmarks?.['sp500']?.[0]).toBeCloseTo(1, 9);
      // One portfolio: the benchmark joins the return line of the portfolio's own return card.
      const returnCard = card(appPage, 'Zwrot (%)');
      await expect(lines(returnCard)).toHaveCount(2);
      expect(await legendNames(returnCard)).toContain('S&P500');
    });

    test('with two portfolios the benchmark joins the comparison return chart', async ({
      api,
      appPage,
    }) => {
      const s = await seed(api);
      await openComparison(appPage);
      await setRange(appPage, FROM, TO);
      await select(appPage, [s.alpha, s.beta]);
      // The benchmarks ride on the first portfolio of the page's list (newest first), so the
      // request is matched by its parameters, not by a portfolio name.
      const wait = appPage.waitForResponse(isVectorsResponse(null, 'comparison+benchmarks'));
      await appPage.getByRole('checkbox', { name: 'S&P500' }).check();
      const body = (await (await wait).json()) as Vectors;
      expect(body.benchmarks?.['sp500']?.[0]).toBeCloseTo(1, 9);

      const returnCard = card(appPage, RETURN_CARD);
      await expect(lines(returnCard)).toHaveCount(3);
      expect(await legendNames(returnCard)).toContain('S&P500');
    });

    test('there is no benchmark selector for the whole account', async ({ appPage }) => {
      await openCharts(appPage);
      await expect(appPage.getByRole('checkbox', { name: 'S&P500' })).toHaveCount(0);
    });
  });
});
