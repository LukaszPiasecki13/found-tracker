# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: portfolio-charts.e2e.ts >> portfolio-vectors API >> rejects an unknown vector name with a code instead of silently dropping it
- Location: e2e/portfolio-charts.e2e.ts:798:3

# Error details

```
Error: expect(received).toBe(expected) // Object.is equality

Expected: 400
Received: 200
```

# Test source

```ts
  713 |     });
  714 |     // either rejected with a code or cut off at today; never five flat made-up days
  715 |     if (response.status === 200) {
  716 |       expect(datesOf(response.body).at(-1)).toBe(todayUtc());
  717 |     } else {
  718 |       expect(response.status).toBe(400);
  719 |       expect(response.body.code).toBeTruthy();
  720 |     }
  721 |   });
  722 | 
  723 |   test('rejects intervals other than daily with UNSUPPORTED_INTERVAL', async ({ api }) => {
  724 |     const scenario = await createScenario(api, mainLegs());
  725 |     for (const interval of ['1w', '1wk', '1mo', '1m', '1h', 'weekly', 'monthly']) {
  726 |       const response = await rawVectors(api, {
  727 |         portfolioName: scenario.name,
  728 |         startDate: scenario.start,
  729 |         endDate: scenario.end,
  730 |         interval,
  731 |       });
  732 |       expect(response.status, interval).toBe(400);
  733 |       expect(response.body.code, interval).toBe('UNSUPPORTED_INTERVAL');
  734 |     }
  735 |   });
  736 | 
  737 |   test('rejects startDate after endDate with INVALID_DATE_RANGE', async ({ api }) => {
  738 |     const scenario = await createScenario(api, mainLegs());
  739 |     const response = await rawVectors(api, {
  740 |       portfolioName: scenario.name,
  741 |       startDate: scenario.end,
  742 |       endDate: scenario.start,
  743 |       interval: '1d',
  744 |     });
  745 |     expect(response.status).toBe(400);
  746 |     expect(response.body.code).toBe('INVALID_DATE_RANGE');
  747 |   });
  748 | 
  749 |   test('rejects a range longer than ten years with INVALID_DATE_RANGE', async ({ api }) => {
  750 |     const scenario = await createScenario(api, mainLegs());
  751 |     const response = await rawVectors(api, {
  752 |       portfolioName: scenario.name,
  753 |       startDate: '2010-01-01',
  754 |       endDate: scenario.end,
  755 |       interval: '1d',
  756 |     });
  757 |     expect(response.status).toBe(400);
  758 |     expect(response.body.code).toBe('INVALID_DATE_RANGE');
  759 |   });
  760 | 
  761 |   test('rejects malformed or missing dates with INVALID_DATE', async ({ api }) => {
  762 |     const scenario = await createScenario(api, mainLegs());
  763 |     const cases: Record<string, string>[] = [
  764 |       { startDate: '31-10-2026', endDate: scenario.end },
  765 |       { startDate: scenario.start, endDate: 'tomorrow' },
  766 |       { startDate: '2026-02-30', endDate: scenario.end },
  767 |       { endDate: scenario.end },
  768 |       { startDate: scenario.start },
  769 |     ];
  770 |     for (const dates of cases) {
  771 |       const response = await rawVectors(api, {
  772 |         portfolioName: scenario.name,
  773 |         interval: '1d',
  774 |         ...dates,
  775 |       });
  776 |       expect(response.status, JSON.stringify(dates)).toBe(400);
  777 |       expect(response.body.code, JSON.stringify(dates)).toBe('INVALID_DATE');
  778 |     }
  779 |   });
  780 | 
  781 |   test('rejects a vectors parameter that is not a JSON list with INVALID_VECTORS', async ({
  782 |     api,
  783 |   }) => {
  784 |     const scenario = await createScenario(api, mainLegs());
  785 |     for (const vectors of ['profit_vector', '{"a":1}', '"profit_vector"']) {
  786 |       const response = await rawVectors(api, {
  787 |         portfolioName: scenario.name,
  788 |         startDate: scenario.start,
  789 |         endDate: scenario.end,
  790 |         interval: '1d',
  791 |         vectors,
  792 |       });
  793 |       expect(response.status, vectors).toBe(400);
  794 |       expect(response.body.code, vectors).toBe('INVALID_VECTORS');
  795 |     }
  796 |   });
  797 | 
  798 |   test('rejects an unknown vector name with a code instead of silently dropping it', async ({
  799 |     api,
  800 |   }) => {
  801 |     test.fail(
  802 |       true,
  803 |       'Open (B): MetricsService skips an unknown vector name silently; INVALID_VECTORS would be clearer.'
  804 |     );
  805 |     const scenario = await createScenario(api, mainLegs());
  806 |     const response = await rawVectors(api, {
  807 |       portfolioName: scenario.name,
  808 |       startDate: scenario.start,
  809 |       endDate: scenario.end,
  810 |       interval: '1d',
  811 |       vectors: '["profit_vector","no_such_vector"]',
  812 |     });
> 813 |     expect(response.status).toBe(400);
      |                             ^ Error: expect(received).toBe(expected) // Object.is equality
  814 |     expect(response.body.code).toBe('INVALID_VECTORS');
  815 |   });
  816 | 
  817 |   test('an unknown portfolio name is a 404 PORTFOLIO_NOT_FOUND, not an empty chart', async ({
  818 |     api,
  819 |   }) => {
  820 |     test.fail(
  821 |       true,
  822 |       'Open (B): an unknown portfolio name returns 200 {} like an empty one (MetricsService has no portfolio lookup).'
  823 |     );
  824 |     await createScenario(api, mainLegs());
  825 |     const response = await rawVectors(api, {
  826 |       portfolioName: 'No such portfolio',
  827 |       startDate: dayAgo(30),
  828 |       endDate: todayUtc(),
  829 |       interval: '1d',
  830 |     });
  831 |     expect(response.status).toBe(404);
  832 |     expect(response.body.code).toBe('PORTFOLIO_NOT_FOUND');
  833 |   });
  834 | 
  835 |   test('a portfolio without operations returns an empty object', async ({ api }) => {
  836 |     const name = uniqueName('Empty');
  837 |     await api.createPortfolio(name);
  838 |     const response = await rawVectors(api, {
  839 |       portfolioName: name,
  840 |       startDate: dayAgo(30),
  841 |       endDate: todayUtc(),
  842 |       interval: '1d',
  843 |     });
  844 |     expect(response.status).toBe(200);
  845 |     expect(response.body).toEqual({});
  846 |   });
  847 | 
  848 |   test('a portfolio in EUR values PLN and USD assets at the stub rates', async ({ api }) => {
  849 |     const legs: Leg[] = [
  850 |       { type: 'deposit', ago: 50, amount: 10_000 },
  851 |       { type: 'buy', ago: weekdayAgo(40), ticker: 'SAP.DE', quantity: 10, fee: 4 },
  852 |       { type: 'buy', ago: weekdayAgo(30), ticker: 'CDR.WA', quantity: 20, fee: 6 },
  853 |       { type: 'buy', ago: weekdayAgo(25), ticker: 'AAPL', quantity: 3, fee: 1 },
  854 |       { type: 'sell', ago: weekdayAgo(12), ticker: 'CDR.WA', quantity: 5, fee: 2 },
  855 |     ];
  856 |     const scenario = await createScenario(api, legs, { currency: 'EUR' });
  857 |     const body = await fetchVectors(api, scenario, scenario.start, scenario.end);
  858 |     const model = buildModel(legs, 'EUR', scenario.start, scenario.end);
  859 | 
  860 |     const assets = namedSeriesOf(body, 'assets');
  861 |     for (const [ticker, expected] of Object.entries(model.assets)) {
  862 |       expectSeries(assets[ticker] ?? [], expected, model.dates, `value of ${ticker} in EUR`);
  863 |     }
  864 |     expectSeries(
  865 |       seriesOf(body, 'transaction_cost_vector'),
  866 |       model.transactionCost,
  867 |       model.dates,
  868 |       'costs'
  869 |     );
  870 |     expectSeries(
  871 |       seriesOf(body, 'portfolio_value_vector'),
  872 |       model.portfolioValue,
  873 |       model.dates,
  874 |       'value'
  875 |     );
  876 |     expectSeries(seriesOf(body, 'twr_index_vector'), model.twr, model.dates, 'twr');
  877 |     // hand-checked: SAP.DE is already in EUR, 15 CDR.WA at PLN->EUR 0.22727273
  878 |     const last = scenario.end;
  879 |     expect(assets['SAP.DE']?.at(-1)).toBeCloseTo(10 * close('SAP.DE', last), 6);
  880 |     expect(assets['CDR.WA']?.at(-1)).toBeCloseTo(15 * close('CDR.WA', last) * 0.22727273, 6);
  881 |     expect(assets.AAPL?.at(-1)).toBeCloseTo(3 * close('AAPL', last) * 0.90909091, 6);
  882 |   });
  883 | });
  884 | 
  885 | // ---------------------------------------------------------------------------------------------
  886 | // Benchmarks (business ADR-0008): index assets rebased to 1.0 at the range start.
  887 | // The benchmark assets are created by an application job that is not running in the suite,
  888 | // so the test registers `^GSPC` itself and lets a holder portfolio pull its price history.
  889 | // ---------------------------------------------------------------------------------------------
  890 | 
  891 | interface IndexAsset {
  892 |   id: number;
  893 |   ticker: string;
  894 |   asset_type: string;
  895 | }
  896 | 
  897 | interface StoredPrice {
  898 |   day: string;
  899 |   close: number;
  900 |   source: string;
  901 | }
  902 | 
  903 | async function ensureIndexAsset(api: Api): Promise<IndexAsset> {
  904 |   const find = async () =>
  905 |     (await api.get<IndexAsset[]>('/assets/')).find((asset) => asset.ticker === '^GSPC');
  906 |   const existing = await find();
  907 |   if (existing) return existing;
  908 |   const [currencies, classes] = await Promise.all([
  909 |     api.get<{ id: number; code: string }[]>('/assets/currencies'),
  910 |     api.get<{ id: number; name: string }[]>('/assets/asset-classes'),
  911 |   ]);
  912 |   const usd = currencies.find((currency) => currency.code === 'USD');
  913 |   const assetClass = classes.find((item) => item.name === 'Stock') ?? classes[0];
```