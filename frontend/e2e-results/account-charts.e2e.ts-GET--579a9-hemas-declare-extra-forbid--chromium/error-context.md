# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: account-charts.e2e.ts >> GET /portfolios/currency-split >> unknown query parameters are rejected (the query schemas declare extra=forbid)
- Location: e2e/account-charts.e2e.ts:923:3

# Error details

```
Error: expect(received).toBe(expected) // Object.is equality

Expected: 422
Received: 200
```

# Test source

```ts
  831  |     const today = todayYmd();
  832  |     await accountVectors(api, addDays(today, -5), today);
  833  | 
  834  |     const response = await api.raw('get', '/portfolios/currency-split');
  835  |     expect(response.status(), await response.text()).toBe(200);
  836  |     const split = (await response.json()) as SplitResponse;
  837  | 
  838  |     const expected = expectedSplit(MIXED, today);
  839  |     expect(split.currency).toBe('PLN');
  840  |     for (const item of split.items) {
  841  |       expect(item.value, item.currency).toBeCloseTo(pick(expected, item.currency), 2);
  842  |     }
  843  |     expect(split.items).toHaveLength(Object.keys(expected).length);
  844  |     const rows = (await api.get<PortfolioRow[]>('/portfolios/')).filter((row) =>
  845  |       created.some((c) => c.id === row.id)
  846  |     );
  847  |     const total = rows.reduce(
  848  |       (sum, row) => sum + row.total_value * pick(PLN_PER, row.base_currency.code),
  849  |       0
  850  |     );
  851  |     expect(split.items.reduce((sum, item) => sum + item.value, 0)).toBeCloseTo(total, 2);
  852  |   });
  853  | 
  854  |   test('a single EUR portfolio is valued in PLN', async ({ api }) => {
  855  |     const anchor = mondayBefore(35);
  856  |     await createScenario(api, anchor, [spec(2)]);
  857  | 
  858  |     const response = await api.raw('get', '/portfolios/currency-split');
  859  |     expect(response.status(), await response.text()).toBe(200);
  860  |     const split = (await response.json()) as SplitResponse;
  861  | 
  862  |     const expected = expectedSplit([spec(2)], todayYmd());
  863  |     expect(split.currency).toBe('PLN');
  864  |     for (const item of split.items) {
  865  |       expect(item.value, item.currency).toBeCloseTo(pick(expected, item.currency), 2);
  866  |     }
  867  |   });
  868  | 
  869  |   test('with portfolioName the split is in that portfolio base currency (EUR)', async ({ api }) => {
  870  |     const anchor = mondayBefore(35);
  871  |     const created = await createScenario(api, anchor, MIXED);
  872  |     const today = todayYmd();
  873  |     await accountVectors(api, addDays(today, -5), today);
  874  | 
  875  |     const split = await api.get<SplitResponse>('/portfolios/currency-split', {
  876  |       portfolioName: at(created, 2).name,
  877  |     });
  878  | 
  879  |     // 2000 - 451 + 29.5 - 100 EUR of cash; SAP 3 x close in EUR.
  880  |     const cash = 2000 - (3 * 150 + 1) + (30 - 0.5) - 100;
  881  |     expect(split.currency).toBe('EUR');
  882  |     const bySap = Object.fromEntries(split.items.map((item) => [item.currency, item.value]));
  883  |     expect(Object.keys(bySap)).toEqual(['EUR']);
  884  |     expect(bySap.EUR).toBeCloseTo(cash + 3 * closeOn('SAP.DE', today), 2);
  885  |   });
  886  | 
  887  |   test('a PLN portfolio holding a USD stock: the USD share is converted at 4', async ({ api }) => {
  888  |     const anchor = mondayBefore(35);
  889  |     const created = await createScenario(api, anchor, [spec(0)]);
  890  |     const today = todayYmd();
  891  |     await accountVectors(api, addDays(today, -5), today);
  892  | 
  893  |     const split = await api.get<SplitResponse>('/portfolios/currency-split', {
  894  |       portfolioName: at(created, 0).name,
  895  |     });
  896  | 
  897  |     const expected = expectedSplit([spec(0)], today);
  898  |     expect(split.currency).toBe('PLN');
  899  |     expect(Object.fromEntries(split.items.map((i) => [i.currency, i.value]))).toEqual(
  900  |       expect.objectContaining({})
  901  |     );
  902  |     expect(split.items.find((i) => i.currency === 'USD')?.value).toBeCloseTo(
  903  |       pick(expected, 'USD'),
  904  |       2
  905  |     );
  906  |     expect(split.items.find((i) => i.currency === 'PLN')?.value).toBeCloseTo(
  907  |       pick(expected, 'PLN'),
  908  |       2
  909  |     );
  910  |   });
  911  | 
  912  |   test('no portfolios gives no items; an unknown name is PORTFOLIO_NOT_FOUND', async ({ api }) => {
  913  |     expect(await api.get<SplitResponse>('/portfolios/currency-split')).toEqual({
  914  |       currency: 'PLN',
  915  |       items: [],
  916  |       unpriced: 0,
  917  |     });
  918  |     const missing = await api.raw('get', '/portfolios/currency-split?portfolioName=nope');
  919  |     expect(missing.status()).toBe(404);
  920  |     expect(((await missing.json()) as { code: string }).code).toBe('PORTFOLIO_NOT_FOUND');
  921  |   });
  922  | 
  923  |   test('unknown query parameters are rejected (the query schemas declare extra=forbid)', async ({
  924  |     api,
  925  |   }) => {
  926  |     test.fail(
  927  |       true,
  928  |       'Open (B/C): AccountVectorsQuery and CurrencySplitQuery forbid extras, but `= Depends()` binds only the declared fields, so FastAPI ignores unknown parameters.'
  929  |     );
  930  |     const split = await api.raw('get', '/portfolios/currency-split?foo=1');
> 931  |     expect(split.status()).toBe(422);
       |                            ^ Error: expect(received).toBe(expected) // Object.is equality
  932  |     const vectors = await api.raw(
  933  |       'get',
  934  |       '/portfolios/account-vectors?startDate=2025-01-01&endDate=2025-01-02&portfolioName=x'
  935  |     );
  936  |     expect(vectors.status()).toBe(422);
  937  |   });
  938  | 
  939  |   test('an empty portfolio does not fail the split', async ({ api }) => {
  940  |     await api.createPortfolio(uniqueName('Empty'), 'PLN');
  941  |     const split = await api.get<SplitResponse>('/portfolios/currency-split');
  942  |     expect(split.currency).toBe('PLN');
  943  |     expect(split.items.reduce((sum, item) => sum + item.value, 0)).toBe(0);
  944  |   });
  945  | 
  946  |   test('a portfolio whose currency has no rate (XTS, never quoted) is RATE_MISSING, in the split and in the vectors', async ({
  947  |     api,
  948  |   }) => {
  949  |     const anchor = mondayBefore(35);
  950  |     await createScenario(api, anchor, [spec(0)]);
  951  |     const yen = await api.createPortfolio(uniqueName('Yen'), 'XTS');
  952  |     await api.operation(yen.id, {
  953  |       operation_type: 'deposit',
  954  |       operation_date: `${addDays(anchor, 3)}T12:00:00.000Z`,
  955  |       amount: 100000,
  956  |     });
  957  | 
  958  |     // Documented (currency_split.py, account_metrics.py): RATE_MISSING.
  959  |     const split = await api.raw('get', '/portfolios/currency-split');
  960  |     expect(split.status()).toBe(404);
  961  |     expect(((await split.json()) as { code: string }).code).toBe('RATE_MISSING');
  962  | 
  963  |     const vectors = await api.raw(
  964  |       'get',
  965  |       `/portfolios/account-vectors?startDate=${anchor}&endDate=${addDays(anchor, 10)}`
  966  |     );
  967  |     expect(vectors.status()).toBeGreaterThanOrEqual(400);
  968  |     expect(((await vectors.json()) as { code: string }).code).toBe('RATE_MISSING');
  969  |   });
  970  | });
  971  | 
  972  | // ---------------------------------------------------------------------------------------
  973  | // UI: /account/charts
  974  | // ---------------------------------------------------------------------------------------
  975  | 
  976  | const CHART_TITLES = [
  977  |   'Wartość konta i wpłaty netto',
  978  |   'Zysk / Strata',
  979  |   'Saldo kosztów transakcji',
  980  |   'Wolna gotówka',
  981  |   'Zwrot (%)',
  982  |   'XIRR (%)',
  983  |   'Drawdown (%)',
  984  |   'Podział na waluty',
  985  |   'Klasy aktywów — stos',
  986  | ];
  987  | 
  988  | const card = (page: Page, title: string): Locator =>
  989  |   page.locator('.MuiCard-root').filter({ has: page.getByText(title, { exact: true }) });
  990  | 
  991  | test.describe('/account/charts', () => {
  992  |   test('shows every chart card; the data request carries the default range and no vector filter', async ({
  993  |     api,
  994  |     appPage,
  995  |   }) => {
  996  |     await createScenario(api, mondayBefore(35), PLN_USD);
  997  | 
  998  |     const requestPromise = appPage.waitForRequest((request) =>
  999  |       request.url().includes('/portfolios/account-vectors')
  1000 |     );
  1001 |     await appPage.goto('/account/charts');
  1002 |     const request = await requestPromise;
  1003 | 
  1004 |     const url = new URL(request.url());
  1005 |     expect(url.searchParams.get('startDate')).toBe('2023-10-01');
  1006 |     expect(url.searchParams.get('endDate')).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  1007 |     expect(url.searchParams.get('interval')).toBe('1d');
  1008 |     expect(url.searchParams.get('vectors')).toBeNull();
  1009 | 
  1010 |     await expect(appPage.getByRole('heading', { name: 'Wykresy — całe konto' })).toBeVisible();
  1011 |     for (const title of CHART_TITLES) {
  1012 |       await expect(appPage.getByText(title, { exact: true })).toBeVisible();
  1013 |     }
  1014 |     await expect(appPage.getByText('Na koncie nie ma jeszcze operacji.')).toHaveCount(0);
  1015 |   });
  1016 | 
  1017 |   test('empty account: info alert, empty-state pie, no console errors', async ({ appPage }) => {
  1018 |     await appPage.goto('/account/charts');
  1019 | 
  1020 |     await expect(appPage.getByText('Na koncie nie ma jeszcze operacji.')).toBeVisible();
  1021 |     await expect(card(appPage, 'Podział na waluty').getByText('Brak danych')).toBeVisible();
  1022 |     await expect(
  1023 |       card(appPage, 'Klasy aktywów — stos').getByText('Brak danych o klasach aktywów')
  1024 |     ).toBeVisible();
  1025 |   });
  1026 | });
  1027 | 
```