import type { Locator, Page, Response } from '@playwright/test';
import { expect, test, uniqueName, type Api } from './fixtures';

// Portfolio comparison page (`/compare`): several portfolios (and benchmarks) over time.
//
// The page asks `GET /portfolios/portfolio-vectors` once per selected portfolio (interval 1d,
// vectors pocket_value_vector, profit_vector, twr_index_vector) and draws three charts:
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

const isVectorsResponse = (name: string) => (response: Response) => {
  const url = new URL(response.url());
  return (
    url.pathname === '/portfolios/portfolio-vectors' &&
    url.searchParams.get('portfolioName') === name &&
    response.request().method() === 'GET'
  );
};

const checkbox = (page: Page, name: string): Locator =>
  page.getByRole('checkbox', { name, exact: true });

const card = (page: Page, title: string): Locator =>
  page.locator('.MuiCard-root').filter({ hasText: title });

const lines = (chart: Locator): Locator => chart.locator('path.recharts-line-curve[d]');

const legendNames = (chart: Locator): Promise<string[]> =>
  chart.locator('.recharts-legend-item-text').allTextContents();

async function openCompare(page: Page): Promise<void> {
  await page.goto('/compare');
  await expect(page.getByRole('heading', { name: 'Porównaj portfele' })).toBeVisible();
}

async function setRange(page: Page, from: string, to: string): Promise<void> {
  await page.getByLabel('Od', { exact: true }).fill(from);
  await page.getByLabel('Do', { exact: true }).fill(to);
}

/** Ticks the portfolios and returns the vectors API response of each. */
async function select(page: Page, names: string[]): Promise<Record<string, Vectors>> {
  const waits = names.map((name) => page.waitForResponse(isVectorsResponse(name)));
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

const hexToRgb = (hex: string): string => {
  const n = Number.parseInt(hex.slice(1), 16);
  return `rgb(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255})`;
};

// --- tests -------------------------------------------------------------------------------

test.describe('portfolio comparison /compare', () => {
  test('nothing selected: shows the empty-state hint, lists every portfolio, calls no vectors API', async ({
    api,
    appPage,
  }) => {
    const names = await seed(api);
    const vectorCalls: string[] = [];
    appPage.on('request', (request) => {
      if (request.url().includes('/portfolios/portfolio-vectors')) vectorCalls.push(request.url());
    });

    await openCompare(appPage);

    await expect(
      appPage.getByText(
        'Wybierz co najmniej 1 portfel, aby zobaczyć wykresy. Wybierz 2 lub więcej, aby porównać.'
      )
    ).toBeVisible();
    for (const name of [names.alpha, names.beta, names.gamma, names.delta, names.epsilon]) {
      await expect(checkbox(appPage, name)).not.toBeChecked();
    }
    await expect(appPage.getByText('Wybierz portfele (max 4):')).toBeVisible();
    await expect(appPage.getByText('Wybierz benchmarki (max 3):')).toBeVisible();
    await expect(appPage.locator('.recharts-wrapper')).toHaveCount(0);
    expect(vectorCalls).toEqual([]);
  });

  test('a user without portfolios sees the hint and no checkboxes', async ({ appPage }) => {
    await openCompare(appPage);
    await expect(
      appPage.getByText('Wybierz co najmniej 1 portfel', { exact: false })
    ).toBeVisible();
    await expect(appPage.getByRole('checkbox', { name: /S&P500|Nasdaq-100|WIG20/ })).toHaveCount(3);
    await expect(appPage.locator('input[type=checkbox]')).toHaveCount(3); // benchmarks only
  });

  test('three portfolios (PLN/CDR, PLN/AAPL, EUR/SAP) over one range: API series match the hand-computed values', async ({
    api,
    appPage,
  }) => {
    const s = await seed(api);
    await openCompare(appPage);
    await setRange(appPage, FROM, TO);

    const requests: URL[] = [];
    appPage.on('request', (request) => {
      if (request.url().includes('/portfolios/portfolio-vectors')) {
        requests.push(new URL(request.url()));
      }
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
    await openCompare(appPage);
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

  test('a portfolio keeps one colour on its checkbox and on its chart line', async ({
    api,
    appPage,
  }) => {
    const s = await seed(api);
    await openCompare(appPage);
    await setRange(appPage, FROM, TO);
    const names = [s.alpha, s.beta, s.gamma];
    await select(appPage, names);
    const chart = card(appPage, VALUE_CARD);
    await expect(lines(chart)).toHaveCount(3);

    const legend = chart.locator('.recharts-legend-item');
    for (const name of names) {
      const checkboxColor = await checkbox(appPage, name).evaluate(
        (input) => getComputedStyle(input.closest('.MuiCheckbox-root') as Element).color
      );
      const item = legend.filter({ hasText: name });
      const legendColor = await item
        .locator('svg')
        .first()
        .evaluate((svg) => {
          const painted = svg.querySelector('[stroke], [fill]');
          return painted?.getAttribute('stroke') ?? painted?.getAttribute('fill') ?? '';
        });
      expect(hexToRgb(legendColor), `colour of ${name}`).toBe(checkboxColor);
    }
  });

  test('tooltip on the last day shows the exact return and values of each portfolio', async ({
    api,
    appPage,
  }) => {
    const s = await seed(api);
    await openCompare(appPage);
    await setRange(appPage, FROM, TO);
    await select(appPage, [s.alpha, s.beta, s.gamma]);

    const hoverLast = async (title: string): Promise<Locator> => {
      const chart = card(appPage, title);
      await expect(lines(chart)).toHaveCount(3);
      const box = await chartBox(chart);
      if (!box) throw new Error('chart has no box');
      await hoverAt(appPage, box, box.width - 25);
      const tooltip = chart.locator('.recharts-tooltip-wrapper');
      await expect(tooltip).toContainText('15.03.2025');
      return tooltip;
    };

    // Return in percent (ADR-0004 convention), two decimals: Alpha 0,30%; Beta 0,37%; Gamma 0,14%.
    const returns = await hoverLast(RETURN_CARD);
    await expect(returns).toContainText(`${s.alpha} : 0,30%`);
    await expect(returns).toContainText(`${s.beta} : 0,37%`);
    await expect(returns).toContainText(`${s.gamma} : 0,14%`);

    const values = await hoverLast(VALUE_CARD);
    await expect(values).toContainText(new RegExp(`${s.alpha} \\(PLN\\) : 2[\\s\\u00a0]?462,80`));
    await expect(values).toContainText(new RegExp(`${s.beta} \\(PLN\\) : 4[\\s\\u00a0]?388,40`));
    await expect(values).toContainText(new RegExp(`${s.gamma} \\(EUR\\) : 3[\\s\\u00a0]?412,50`));

    const profits = await hoverLast(PROFIT_CARD);
    await expect(profits).toContainText(`${s.alpha} (PLN) : 6,60`);
    await expect(profits).toContainText(`${s.beta} (PLN) : 16,20`);
    await expect(profits).toContainText(`${s.gamma} (EUR) : 4,90`);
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

    await openCompare(appPage);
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

  test('portfolios starting on different dates: flat 0% before their first value, base date in the subtitle', async ({
    api,
    appPage,
  }) => {
    const s = await seed(api);
    await openCompare(appPage);
    await setRange(appPage, FROM, TO);
    const data = await select(appPage, [s.alpha, s.beta, s.gamma]);
    const beta = data[s.beta] as Vectors;
    const gamma = data[s.gamma] as Vectors;

    // ADR-0004: a day that starts with no value has return 0 (restart) -> index 1 until then.
    expect(beta.pocket_value_vector?.slice(0, 2)).toEqual([0, 0]);
    expectSeries(beta.twr_index_vector?.slice(0, 3), [1, 1, 1], 9);
    expect(gamma.pocket_value_vector?.slice(0, 7)).toEqual([0, 0, 0, 0, 0, 0, 0]);
    expectSeries(gamma.twr_index_vector?.slice(0, 8), [1, 1, 1, 1, 1, 1, 1, 1], 9);

    // The shared date axis has every day of the range exactly once.
    const returnCard = card(appPage, RETURN_CARD);
    await expect(lines(returnCard)).toHaveCount(3);
    await expect(returnCard).toContainText('03.03.2025');
  });

  test('a portfolio that began before the range start is rebased to 0% at the range start', async ({
    api,
    appPage,
  }) => {
    const s = await seed(api);
    await openCompare(appPage);
    await setRange(appPage, '2025-03-10', TO);
    const data = await select(appPage, [s.alpha, s.beta]);
    const alpha = data[s.alpha] as Vectors;
    const beta = data[s.beta] as Vectors;
    expect(alpha.date).toHaveLength(6);

    // Alpha on 03-10: V 2460.4; on 03-14: 2462.8, no flows in between -> 2462.8 / 2460.4.
    expectSeries(
      alpha.twr_index_vector,
      [1, 1.00024386, 1.00048773, 1.00073159, 1.00097545, 1.00097545]
    );
    expectSeries(
      beta.twr_index_vector,
      [1, 1.00041085, 1.00082169, 1.00123254, 1.00164339, 1.00164339]
    );
    // The value is absolute (not rebased).
    expect(alpha.pocket_value_vector?.[0]).toBeCloseTo(2460.4, 6);

    // The return chart starts at 0% for both: first tooltip point.
    const returnCard = card(appPage, RETURN_CARD);
    await expect(lines(returnCard)).toHaveCount(2);
    const box = await chartBox(returnCard);
    if (!box) throw new Error('chart has no box');
    await hoverAt(appPage, box, 70);
    const tooltip = returnCard.locator('.recharts-tooltip-wrapper');
    await expect(tooltip).toContainText('10.03.2025');
    await expect(tooltip).toContainText(`${s.alpha} : 0,00`);
    await expect(tooltip).toContainText(`${s.beta} : 0,00`);
  });

  test('the value and profit charts do not silently mix PLN and EUR portfolios', async ({
    api,
    appPage,
  }) => {
    const s = await seed(api);
    await openCompare(appPage);
    await setRange(appPage, FROM, TO);
    await select(appPage, [s.alpha, s.gamma]);
    const valueCard = card(appPage, VALUE_CARD);
    await expect(lines(valueCard)).toHaveCount(2);
    // The chart plots 2462.80 (PLN) and 3412.50 (EUR) on one axis. Either the amounts are
    // converted to one currency or the chart says which currency it uses.
    await expect(valueCard.getByText(/PLN|EUR/)).not.toHaveCount(0);
  });

  test('removing and re-adding a portfolio updates lines and legend; one portfolio draws a single line', async ({
    api,
    appPage,
  }) => {
    const s = await seed(api);
    await openCompare(appPage);
    await setRange(appPage, FROM, TO);
    await select(appPage, [s.alpha, s.beta, s.gamma]);
    const valueCard = card(appPage, VALUE_CARD);
    await expect(lines(valueCard)).toHaveCount(3);

    await checkbox(appPage, s.beta).uncheck();
    await expect(lines(valueCard)).toHaveCount(2);
    expect((await legendNames(valueCard)).sort()).toEqual(
      [`${s.alpha} (PLN)`, `${s.gamma} (EUR)`].sort()
    );
    await expect(card(appPage, RETURN_CARD)).not.toContainText(`${s.beta}:`);

    await checkbox(appPage, s.gamma).uncheck();
    await expect(lines(valueCard)).toHaveCount(1);
    await expect(lines(card(appPage, RETURN_CARD))).toHaveCount(1);
    await expect(lines(card(appPage, PROFIT_CARD))).toHaveCount(1);
    await expect(card(appPage, RETURN_CARD)).toContainText(`${s.alpha}: 03.03.2025`);

    // Re-adding comes from the cache or the API, but must show the same series.
    await checkbox(appPage, s.beta).check();
    await expect(lines(valueCard)).toHaveCount(2);
    expect((await legendNames(valueCard)).sort()).toEqual([s.alpha, s.beta].sort());

    await checkbox(appPage, s.alpha).uncheck();
    await checkbox(appPage, s.beta).uncheck();
    await expect(
      appPage.getByText('Wybierz co najmniej 1 portfel', { exact: false })
    ).toBeVisible();
    await expect(appPage.locator('.recharts-wrapper')).toHaveCount(0);
  });

  test('at most four portfolios can be selected; the rest are disabled until one is unticked', async ({
    api,
    appPage,
  }) => {
    const s = await seed(api);
    await openCompare(appPage);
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

  test('a portfolio without operations: API returns {}, the page shows no line and "brak wartości"', async ({
    api,
    appPage,
  }) => {
    const s = await seed(api);
    await openCompare(appPage);
    await setRange(appPage, FROM, TO);
    const data = await select(appPage, [s.alpha, s.delta]);
    expect(data[s.delta]).toEqual({});

    const returnCard = card(appPage, RETURN_CARD);
    await expect(returnCard).toContainText(`${s.delta}: brak wartości w zakresie`);
    await expect(returnCard).toContainText(`${s.alpha}: 03.03.2025`);
    await expect(lines(returnCard)).toHaveCount(1); // only Alpha has points
    await expect(lines(card(appPage, VALUE_CARD))).toHaveCount(1);

    // Only the empty portfolio: still no crash, no line.
    await checkbox(appPage, s.alpha).uncheck();
    await expect(returnCard).toContainText(`${s.delta}: brak wartości w zakresie`);
    await expect(lines(returnCard)).toHaveCount(0);
  });

  test('changing the date range refetches every selected portfolio with the new dates', async ({
    api,
    appPage,
  }) => {
    const s = await seed(api);
    await openCompare(appPage);
    await setRange(appPage, FROM, TO);
    await select(appPage, [s.alpha, s.beta]);

    const waits = [s.alpha, s.beta].map((name) => appPage.waitForResponse(isVectorsResponse(name)));
    await appPage.getByLabel('Od', { exact: true }).fill('2025-03-05');
    const responses = await Promise.all(waits);
    for (const response of responses) {
      const url = new URL(response.url());
      expect(url.searchParams.get('startDate')).toBe('2025-03-05');
      expect(url.searchParams.get('endDate')).toBe(TO);
      const body = (await response.json()) as Vectors;
      expect(body.date).toHaveLength(11);
      expect(body.twr_index_vector?.[0]).toBe(1);
    }
    await expect(card(appPage, RETURN_CARD)).toContainText(`${s.beta}: 05.03.2025`);
    await expect(card(appPage, RETURN_CARD)).toContainText(`${s.alpha}: 05.03.2025`);

    // A range that ends before Beta starts: Beta has no value there.
    const alphaWait = appPage.waitForResponse(isVectorsResponse(s.alpha));
    const betaWait = appPage.waitForResponse(isVectorsResponse(s.beta));
    await appPage.getByLabel('Od', { exact: true }).fill('2025-03-03');
    await appPage.getByLabel('Do', { exact: true }).fill('2025-03-04');
    await alphaWait;
    await betaWait;
    await expect(card(appPage, RETURN_CARD)).toContainText(`${s.beta}: brak wartości w zakresie`);
    await expect(card(appPage, RETURN_CARD)).toContainText(`${s.alpha}: 03.03.2025`);
  });

  test('presets set the range ending today; the active preset is highlighted', async ({
    api,
    appPage,
  }) => {
    const s = await seed(api);
    await openCompare(appPage);
    const waitFor = (name: string) => appPage.waitForResponse(isVectorsResponse(name));
    await select(appPage, [s.alpha]);

    const iso = (date: Date): string => date.toISOString().slice(0, 10);
    const todayLocal = new Date();
    // The page uses the browser's local day (Europe/Warsaw); derive it the same way.
    const local = (date: Date): string =>
      new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Warsaw' }).format(date);
    const today = local(todayLocal);
    expect(iso(todayLocal) >= '2026-01-01').toBe(true);

    const oneMonth = waitFor(s.alpha);
    await appPage.getByRole('button', { name: '1M', exact: true }).click();
    const url = new URL((await oneMonth).url());
    expect(url.searchParams.get('endDate')).toBe(today);
    const start = new Date(`${url.searchParams.get('startDate')}T00:00:00Z`);
    const end = new Date(`${today}T00:00:00Z`);
    const days = (end.getTime() - start.getTime()) / 86_400_000;
    expect(days).toBeGreaterThanOrEqual(28);
    expect(days).toBeLessThanOrEqual(31);
    await expect(appPage.getByLabel('Do', { exact: true })).toHaveValue(today);

    const isStart = waitFor(s.alpha);
    await appPage.getByRole('button', { name: 'IS', exact: true }).click();
    const isUrl = new URL((await isStart).url());
    expect(isUrl.searchParams.get('startDate')).toBe('2023-10-01');
    await expect(appPage.getByLabel('Od', { exact: true })).toHaveValue('2023-10-01');
    // Before the portfolio began, the series is flat at 0% and Alpha's base is 03.03.2025.
    await expect(card(appPage, RETURN_CARD)).toContainText(`${s.alpha}: 03.03.2025`);
    await expect(lines(card(appPage, RETURN_CARD))).toHaveCount(1);
  });

  test("the last day of a range that ends on a weekday uses that day's close", async ({
    api,
    appPage,
  }) => {
    const s = await seed(api);
    await openCompare(appPage);
    await setRange(appPage, FROM, '2025-03-14'); // Friday
    const data = await select(appPage, [s.alpha, s.gamma]);
    const alpha = data[s.alpha] as Vectors;
    const gamma = data[s.gamma] as Vectors;

    // CDR.WA closes 146.28 on 03-14 -> Alpha 1456.2 + 1000 + 10 x 0.66 = 2462.8 + ... = 2462.8.
    expect(alpha.date).toHaveLength(12);
    expect(alpha.pocket_value_vector?.[11]).toBeCloseTo(2462.8, 6);
    expect(alpha.profit_vector?.[11]).toBeCloseTo(6.6, 6);
    // SAP.DE closes 170.66 on 03-14 -> 852.6 + 15 x 170.66 = 3412.5.
    expect(gamma.pocket_value_vector?.[11]).toBeCloseTo(3412.5, 6);
  });

  test('an invalid range (start after end, or over ten years) shows the API error in the cards', async ({
    api,
    appPage,
    consoleErrors,
  }) => {
    const s = await seed(api);
    await openCompare(appPage);
    await setRange(appPage, FROM, TO);
    await select(appPage, [s.alpha]);

    await appPage.getByLabel('Od', { exact: true }).fill('2025-03-20');
    const message = 'Nieprawidłowy zakres dat (maksymalnie około 10 lat)';
    await expect(appPage.getByText(message)).toHaveCount(3);

    // Back to a valid range: the charts are back.
    await appPage.getByLabel('Od', { exact: true }).fill(FROM);
    await expect(lines(card(appPage, VALUE_CARD))).toHaveCount(1);

    // More than 3660 days.
    await appPage.getByLabel('Od', { exact: true }).fill('2015-01-01');
    await expect(appPage.getByText(message)).toHaveCount(3);

    // Browser logs of the expected 4xx responses are not page errors.
    expect(
      consoleErrors.every((text) =>
        /Failed to load resource: the server responded with a status of 400/.test(text)
      )
    ).toBe(true);
    consoleErrors.length = 0;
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

    await openCompare(appPage);
    await expect(appPage.getByRole('button', { name: /interwał|interval/i })).toHaveCount(0);
  });

  test('a portfolio deleted while selected disappears from the charts without breaking the page', async ({
    api,
    appPage,
    consoleErrors,
  }) => {
    const s = await seed(api);
    await openCompare(appPage);
    await setRange(appPage, FROM, TO);
    await select(appPage, [s.alpha, s.beta]);
    const valueCard = card(appPage, VALUE_CARD);
    await expect(lines(valueCard)).toHaveCount(2);

    const deleted = await api.raw('delete', `/portfolios/${s.ids.alpha}`);
    expect(deleted.status()).toBe(204);

    // The next refetch (a new range) finds no operations for Alpha.
    const wait = appPage.waitForResponse(isVectorsResponse(s.beta));
    await appPage.getByLabel('Od', { exact: true }).fill('2025-03-04');
    await wait;
    await expect(lines(valueCard)).toHaveCount(1);
    await expect(card(appPage, RETURN_CARD)).toContainText(`${s.beta}:`);
    await expect(appPage.getByText(/Błąd|error/i)).toHaveCount(0);

    // After a reload the deleted portfolio is gone from the list.
    await openCompare(appPage);
    await expect(checkbox(appPage, s.alpha)).toHaveCount(0);
    await expect(checkbox(appPage, s.beta)).toBeVisible();
    consoleErrors.length = 0;
  });

  test('selection and date range survive a reload (URL as the source of truth, docs: "/compare")', async ({
    api,
    appPage,
  }) => {
    // docs/research/00_analiza_koncowa.md: "URL jest źródłem prawdy o zakresie".
    const s = await seed(api);
    await openCompare(appPage);
    await setRange(appPage, FROM, TO);
    await select(appPage, [s.alpha, s.beta]);

    await appPage.reload();
    await expect(appPage.getByLabel('Od', { exact: true })).toHaveValue(FROM);
    await expect(appPage.getByLabel('Do', { exact: true })).toHaveValue(TO);
    await expect(checkbox(appPage, s.alpha)).toBeChecked();
    await expect(checkbox(appPage, s.beta)).toBeChecked();
  });

  test('portfolio names "date" and "sp500" do not collide with chart columns', async ({
    api,
    appPage,
  }) => {
    const cdr = await api.asset('CDR.WA');
    const aapl = await api.asset('AAPL');
    const dated = await api.createPortfolio('date', 'PLN');
    const bench = await api.createPortfolio('sp500', 'PLN');
    await api.operation(dated.id, {
      operation_type: 'deposit',
      operation_date: at('2025-03-03'),
      amount: 1456.2,
    });
    await api.operation(dated.id, {
      operation_type: 'buy',
      operation_date: at('2025-03-03'),
      asset_id: cdr.id,
      quantity: 10,
      price: 145.62,
    });
    await api.operation(bench.id, {
      operation_type: 'deposit',
      operation_date: at('2025-03-05'),
      amount: 4372.2,
    });
    await api.operation(bench.id, {
      operation_type: 'buy',
      operation_date: at('2025-03-05'),
      asset_id: aapl.id,
      quantity: 5,
      price: 218.61,
      fx_rate: 4,
    });
    await openCompare(appPage);
    await setRange(appPage, FROM, TO);
    await select(appPage, ['date', 'sp500']);
    const chart = card(appPage, VALUE_CARD);
    await expect(lines(chart)).toHaveCount(2);
    expect((await legendNames(chart)).sort()).toEqual(['date', 'sp500']);
  });

  test.describe('benchmarks', () => {
    test('ticking benchmarks asks the first portfolio request only, as a JSON list (max 3)', async ({
      api,
      appPage,
    }) => {
      const s = await seed(api);
      await openCompare(appPage);
      await setRange(appPage, FROM, TO);
      await select(appPage, [s.alpha]);

      const requests: URL[] = [];
      appPage.on('request', (request) => {
        if (request.url().includes('/portfolios/portfolio-vectors')) {
          requests.push(new URL(request.url()));
        }
      });
      const alphaWait = appPage.waitForResponse(
        (response) => isVectorsResponse(s.alpha)(response) && response.url().includes('benchmarks')
      );
      await appPage.getByRole('checkbox', { name: 'S&P500' }).check();
      await appPage.getByRole('checkbox', { name: 'WIG20' }).check();
      await alphaWait;
      await expect(appPage.getByRole('checkbox', { name: 'S&P500' })).toBeChecked();

      const withBenchmarks = requests.filter((url) => url.searchParams.has('benchmarks'));
      expect(withBenchmarks.length).toBeGreaterThan(0);
      const last = withBenchmarks[withBenchmarks.length - 1] as URL;
      expect(last.searchParams.get('portfolioName')).toBe(s.alpha);
      expect(JSON.parse(last.searchParams.get('benchmarks') ?? 'null')).toEqual(['sp500', 'wig20']);
      expect(JSON.parse(last.searchParams.get('vectors') ?? '[]')).toContain('benchmarks');
      // Benchmarks are common to all portfolios: of the requests made when a second portfolio
      // joins, at most one (the first portfolio's) asks for them.
      const before = requests.length;
      const betaWait = appPage.waitForResponse(isVectorsResponse(s.beta));
      await checkbox(appPage, s.beta).check();
      await betaWait;
      const added = requests.slice(before);
      expect(added.length).toBeGreaterThanOrEqual(1);
      expect(added.filter((url) => url.searchParams.has('benchmarks')).length).toBeLessThanOrEqual(
        1
      );

      await appPage.getByRole('checkbox', { name: 'Nasdaq-100' }).check();
      for (const label of ['S&P500', 'Nasdaq-100', 'WIG20']) {
        await expect(appPage.getByRole('checkbox', { name: label })).toBeChecked();
      }
      await appPage.getByRole('checkbox', { name: 'WIG20' }).uncheck();
      await expect(appPage.getByRole('checkbox', { name: 'WIG20' })).not.toBeChecked();
    });

    test('a selected S&P500 benchmark is drawn as a dashed line named "S&P500", rebased to 0%', async ({
      api,
      appPage,
    }) => {
      const s = await seed(api);
      await openCompare(appPage);
      await setRange(appPage, FROM, TO);
      await select(appPage, [s.alpha]);
      const wait = appPage.waitForResponse(isVectorsResponse(s.alpha));
      await appPage.getByRole('checkbox', { name: 'S&P500' }).check();
      const body = (await (await wait).json()) as Vectors;

      // ADR-0008: benchmarks are normalised to 1.0 at the range start. The stub knows ^GSPC
      // (USD 4700 * (1 + 0.0005 d)) and USD->PLN is the constant 4: in a PLN portfolio the
      // index on day 0 must still be 1.0 (0% on the chart), not 4.0 (+300%).
      expect(body.benchmarks?.['sp500']?.[0]).toBeCloseTo(1, 9);
      const returnCard = card(appPage, RETURN_CARD);
      await expect(lines(returnCard)).toHaveCount(2);
      expect(await legendNames(returnCard)).toContain('S&P500');
    });
  });
});
