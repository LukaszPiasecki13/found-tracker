# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: portfolio-metrics.e2e.ts >> API: cash is reported per currency (ADR-0003 decision 6)
- Location: e2e/portfolio-metrics.e2e.ts:1093:1

# Error details

```
Error: cash_balances[] on the portfolio

expect(received).toBe(expected) // Object.is equality

Expected: true
Received: false
```

# Test source

```ts
  1002 |     return { id: portfolio.id, name };
  1003 |   }
  1004 | 
  1005 |   test('API: totals and position values are null, the asset-currency view stays', async ({
  1006 |     api,
  1007 |   }) => {
  1008 |     const portfolio = await seedUnquotedPortfolio(api);
  1009 |     await settleMarketData(api, [portfolio.name], false);
  1010 | 
  1011 |     const detail = await getDetail(api, portfolio.id);
  1012 |     expect(detail.rate_missing).toBe(true);
  1013 |     expect(detail.positions_value).toBeNull();
  1014 |     expect(detail.total_value).toBeNull();
  1015 |     expect(detail.total_profit_loss).toBeNull();
  1016 |     expect(detail.total_return_pct).toBeNull();
  1017 |     expectNear(detail.cash_balance, 1_000_000 - 10 * 150 * 150, MONEY_TOL, 'cash');
  1018 | 
  1019 |     const aapl = findPosition(detail.positions ?? [], 'AAPL');
  1020 |     expect(aapl.rate_missing).toBe(true);
  1021 |     expect(aapl.market_value).toBeNull();
  1022 |     expect(aapl.unrealized_pnl).toBeNull();
  1023 |     expect(aapl.return_pct).toBeNull();
  1024 |     expect(aapl.portfolio_weight_pct).toBeNull();
  1025 |     expect(aapl.fx_rate_applied).toBeNull();
  1026 |     expectNear(aapl.cost_basis_in_portfolio_currency, 225_000, MONEY_TOL, 'cost needs no rate');
  1027 |     expectNear(
  1028 |       aapl.market_value_asset_currency,
  1029 |       10 * currentPrice('AAPL'),
  1030 |       MONEY_TOL,
  1031 |       'value in USD'
  1032 |     );
  1033 | 
  1034 |     const summary = (await getSummaries(api)).find((s) => s.id === portfolio.id);
  1035 |     expect(summary?.rate_missing).toBe(true);
  1036 |     expect(summary?.total_value).toBeNull();
  1037 |     const listed = findPosition(await getPositions(api, portfolio.name), 'AAPL');
  1038 |     expect(listed.rate_missing).toBe(true);
  1039 |     expect(listed.market_value).toBeNull();
  1040 |   });
  1041 | 
  1042 |   test('UI: details page and dashboard flag the missing rate instead of partial sums', async ({
  1043 |     api,
  1044 |     appPage,
  1045 |   }) => {
  1046 |     const portfolio = await seedUnquotedPortfolio(api);
  1047 |     await settleMarketData(api, [portfolio.name], false);
  1048 |     await answerRefreshFromStore(appPage);
  1049 | 
  1050 |     await appPage.goto(`/pockets/${encodeURIComponent(portfolio.name)}`);
  1051 |     await expect(
  1052 |       appPage.getByText('Dla części pozycji brakuje kursu waluty wobec waluty portfela', {
  1053 |         exact: false,
  1054 |       })
  1055 |     ).toBeVisible();
  1056 |     const card = (label: string) => appPage.getByText(label, { exact: true }).locator('..');
  1057 |     for (const label of ['Wartość pozycji', 'Całkowita wartość', 'Zysk/Strata']) {
  1058 |       await expect(card(label).getByText('Brak kursu')).toBeVisible();
  1059 |     }
  1060 |     const row = appPage
  1061 |       .getByRole('row')
  1062 |       .filter({ has: appPage.getByText('AAPL', { exact: true }) });
  1063 |     await expect(row.getByText('Brak kursu')).toBeVisible();
  1064 |     await expect(row.getByRole('cell').nth(8)).toHaveText('—');
  1065 |     await expect(row.getByRole('cell').nth(10)).toHaveText('—');
  1066 |     await expect(card('Saldo gotówkowe')).toContainText('775 000');
  1067 | 
  1068 |     await appPage.goto('/');
  1069 |     await expect(
  1070 |       appPage.getByText('Liczba portfeli z pozycjami bez kursu waluty: 1', { exact: false })
  1071 |     ).toBeVisible();
  1072 |     const pocketCard = appPage
  1073 |       .locator('.MuiCard-root')
  1074 |       .filter({ has: appPage.getByRole('link', { name: portfolio.name }) });
  1075 |     await expect(pocketCard.getByText('Brak kursu')).toBeVisible();
  1076 |     // The unvalued portfolio is left out of every sum.
  1077 |     const tile = (label: string) =>
  1078 |       appPage
  1079 |         .getByText(label, { exact: true })
  1080 |         .locator('xpath=ancestor::div[contains(@class,"MuiCardContent-root")]')
  1081 |         .first();
  1082 |     await expect(tile('Całkowita wartość').locator('p.MuiTypography-h4').first()).toHaveText(
  1083 |       '0 zł'
  1084 |     );
  1085 |     await expect(tile('Zainwestowane').locator('p.MuiTypography-h4')).toHaveText('0 zł');
  1086 |   });
  1087 | });
  1088 | 
  1089 | // ---------------------------------------------------------------------------------------
  1090 | // Multi-currency cash (business ADR-0003)
  1091 | // ---------------------------------------------------------------------------------------
  1092 | 
  1093 | test('API: cash is reported per currency (ADR-0003 decision 6)', async ({ api }) => {
  1094 |   test.fail(
  1095 |     true,
  1096 |     'Known gap: multi-currency cash (business ADR-0003) is not implemented; cash is one balance in the base currency.'
  1097 |   );
  1098 |   const portfolio = await seedPlnPortfolio(api);
  1099 |   const detail = (await getDetail(api, portfolio.id)) as PortfolioDto & {
  1100 |     cash_balances?: { currency?: unknown; balance?: unknown }[];
  1101 |   };
> 1102 |   expect(Array.isArray(detail.cash_balances), 'cash_balances[] on the portfolio').toBe(true);
       |                                                                                   ^ Error: cash_balances[] on the portfolio
  1103 |   expect(detail.cash_balances).toHaveLength(1);
  1104 | });
  1105 | 
  1106 | test('API: an operation can carry its own cash currency (ADR-0003 decision 2)', async ({ api }) => {
  1107 |   test.fail(
  1108 |     true,
  1109 |     'Known gap: multi-currency cash (business ADR-0003) is not implemented; operations take no currency_id.'
  1110 |   );
  1111 |   const portfolio = await api.createPortfolio(uniqueName('USD cash'), 'PLN');
  1112 |   const usd = await api.currency('USD');
  1113 |   const created = await api.operation(portfolio.id, {
  1114 |     operation_type: 'deposit',
  1115 |     operation_date: daysAgo(5),
  1116 |     amount: 1000,
  1117 |     currency_id: usd.id,
  1118 |   });
  1119 |   // With per-currency cash the 1 000 USD stay a USD balance next to the PLN one.
  1120 |   const detail = (await getDetail(api, portfolio.id)) as PortfolioDto & {
  1121 |     cash_balances?: { balance: number }[];
  1122 |   };
  1123 |   expect(created.id).toBeGreaterThan(0);
  1124 |   expect(detail.cash_balances?.[0]?.balance).toBe(1000);
  1125 | });
  1126 | 
```