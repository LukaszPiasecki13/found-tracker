# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: portfolio-metrics.e2e.ts >> API: an operation can carry its own cash currency (ADR-0003 decision 2)
- Location: e2e/portfolio-metrics.e2e.ts:1106:1

# Error details

```
Error: /portfolios/operations: {"detail":[{"type":"extra_forbidden","loc":["body","currency_id"],"msg":"Extra inputs are not permitted"}],"code":"VALIDATION_ERROR"}

expect(received).toBe(expected) // Object.is equality

Expected: 201
Received: 422
```

# Test source

```ts
  1   | import { test as base, expect, type APIRequestContext, type Page } from '@playwright/test';
  2   | import { randomUUID } from 'node:crypto';
  3   | 
  4   | // Shared fixtures of the end-to-end suite. Every test gets a fresh user (registered through
  5   | // the API), so tests never see each other's portfolios and can run in parallel.
  6   | // Reference data (currencies, asset classes, assets AAPL, MSFT, CDR.WA, SAP.DE, ...) comes
  7   | // from the seed; prices and rates come from `backend/e2e/stub_market_data.py`.
  8   | 
  9   | export const API_URL = `http://127.0.0.1:${process.env.E2E_API_PORT ?? 8001}`;
  10  | export const PASSWORD = 'e2e-password-123';
  11  | 
  12  | export type OperationType =
  13  |   'deposit' | 'withdrawal' | 'buy' | 'sell' | 'dividend' | 'interest' | 'fee' | 'tax';
  14  | 
  15  | export interface Currency {
  16  |   id: number;
  17  |   code: string;
  18  | }
  19  | 
  20  | export interface Asset {
  21  |   id: number;
  22  |   ticker: string;
  23  |   name: string;
  24  | }
  25  | 
  26  | export interface OperationInput {
  27  |   operation_type: OperationType | string;
  28  |   operation_date: string;
  29  |   asset_id?: number | null | undefined;
  30  |   quantity?: number | string | undefined;
  31  |   price?: number | string | undefined;
  32  |   amount?: number | string | null | undefined;
  33  |   fee?: number | string | undefined;
  34  |   fx_rate?: number | string | undefined;
  35  |   [extra: string]: unknown;
  36  | }
  37  | 
  38  | /** Thin, typed client of the REST API, authenticated as one test user. */
  39  | export class Api {
  40  |   constructor(
  41  |     readonly request: APIRequestContext,
  42  |     readonly token: string,
  43  |     readonly email: string
  44  |   ) {}
  45  | 
  46  |   private headers(): Record<string, string> {
  47  |     return { Authorization: `Bearer ${this.token}` };
  48  |   }
  49  | 
  50  |   async get<T>(path: string, params?: Record<string, string | number | boolean>): Promise<T> {
  51  |     const response = await this.request.get(`${API_URL}${path}`, {
  52  |       headers: this.headers(),
  53  |       ...(params ? { params } : {}),
  54  |     });
  55  |     expect(response.status(), `${path}: ${await response.text()}`).toBe(200);
  56  |     return (await response.json()) as T; // the caller names the response shape
  57  |   }
  58  | 
  59  |   async post<T>(path: string, data: unknown, status = 201): Promise<T> {
  60  |     const response = await this.request.post(`${API_URL}${path}`, {
  61  |       headers: this.headers(),
  62  |       data,
  63  |     });
> 64  |     expect(response.status(), `${path}: ${await response.text()}`).toBe(status);
      |                                                                    ^ Error: /portfolios/operations: {"detail":[{"type":"extra_forbidden","loc":["body","currency_id"],"msg":"Extra inputs are not permitted"}],"code":"VALIDATION_ERROR"}
  65  |     return (await response.json()) as T; // the caller names the response shape
  66  |   }
  67  | 
  68  |   /** Raw call, for tests that assert on error responses. */
  69  |   raw(method: 'get' | 'post' | 'put' | 'patch' | 'delete', path: string, data?: unknown) {
  70  |     return this.request.fetch(`${API_URL}${path}`, {
  71  |       method: method.toUpperCase(),
  72  |       headers: this.headers(),
  73  |       data,
  74  |     });
  75  |   }
  76  | 
  77  |   async currency(code: string): Promise<Currency> {
  78  |     const currencies = await this.get<Currency[]>('/assets/currencies');
  79  |     const found = currencies.find((c) => c.code === code);
  80  |     if (!found) throw new Error(`currency ${code} is not seeded`);
  81  |     return found;
  82  |   }
  83  | 
  84  |   async asset(ticker: string): Promise<Asset> {
  85  |     const assets = await this.get<Asset[]>('/assets/');
  86  |     const found = assets.find((a) => a.ticker === ticker);
  87  |     if (!found) throw new Error(`asset ${ticker} is not seeded`);
  88  |     return found;
  89  |   }
  90  | 
  91  |   async createPortfolio(name: string, currencyCode = 'PLN'): Promise<{ id: number; name: string }> {
  92  |     const currency = await this.currency(currencyCode);
  93  |     return this.post('/portfolios/', { name, base_currency_id: currency.id });
  94  |   }
  95  | 
  96  |   async operation(portfolioId: number, input: OperationInput): Promise<{ id: number }> {
  97  |     return this.post('/portfolios/operations', { portfolio_id: portfolioId, ...input });
  98  |   }
  99  | }
  100 | 
  101 | /** ISO timestamp at noon UTC of `daysAgo` days before today. */
  102 | export const daysAgo = (days: number): string => {
  103 |   const date = new Date();
  104 |   date.setUTCHours(12, 0, 0, 0);
  105 |   date.setUTCDate(date.getUTCDate() - days);
  106 |   return date.toISOString();
  107 | };
  108 | 
  109 | /** A name unique to this test run, so parallel tests never collide. */
  110 | export const uniqueName = (prefix: string): string => `${prefix} ${randomUUID().slice(0, 8)}`;
  111 | 
  112 | async function registerUser(request: APIRequestContext): Promise<Api> {
  113 |   const email = `e2e-${randomUUID()}@example.com`;
  114 |   const registered = await request.post(`${API_URL}/auth/register`, {
  115 |     data: { email, password: PASSWORD },
  116 |   });
  117 |   expect(registered.status(), await registered.text()).toBe(201);
  118 |   const login = await request.post(`${API_URL}/auth/login`, {
  119 |     data: { email, password: PASSWORD },
  120 |   });
  121 |   expect(login.status(), await login.text()).toBe(200);
  122 |   const tokens = (await login.json()) as { access: string; refresh: string };
  123 |   return new Api(request, tokens.access, email);
  124 | }
  125 | 
  126 | /** Opens the app already logged in as `api`'s user (tokens put where the app reads them). */
  127 | export async function loginInBrowser(page: Page, api: Api): Promise<void> {
  128 |   const login = await api.request.post(`${API_URL}/auth/login`, {
  129 |     data: { email: api.email, password: PASSWORD },
  130 |   });
  131 |   const tokens = (await login.json()) as { access: string; refresh: string };
  132 |   await page.addInitScript(
  133 |     ([access, refresh]) => {
  134 |       window.localStorage.setItem('access', access);
  135 |       window.localStorage.setItem('refresh', refresh);
  136 |     },
  137 |     [tokens.access, tokens.refresh] as const
  138 |   );
  139 | }
  140 | 
  141 | /** Collects uncaught page errors and console errors; a test fails on any of them. */
  142 | function watchConsole(page: Page, errors: string[]): void {
  143 |   page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  144 |   page.on('console', (message) => {
  145 |     if (message.type() === 'error') errors.push(`console.error: ${message.text()}`);
  146 |   });
  147 | }
  148 | 
  149 | interface Fixtures {
  150 |   /** API client of a fresh user. */
  151 |   api: Api;
  152 |   /** The browser page, logged in as `api`'s user; fails the test on console errors. */
  153 |   appPage: Page;
  154 |   /** Console errors seen on `appPage`; a test that expects some may empty it. */
  155 |   consoleErrors: string[];
  156 | }
  157 | 
  158 | export const test = base.extend<Fixtures>({
  159 |   api: async ({ request }, use) => {
  160 |     await use(await registerUser(request));
  161 |   },
  162 |   // Playwright reads the fixture's dependencies from the destructuring pattern.
  163 |   // eslint-disable-next-line no-empty-pattern
  164 |   consoleErrors: async ({}, use) => {
```