import { test as base, expect, type APIRequestContext, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';

// Shared fixtures of the end-to-end suite. Every test gets a fresh user (registered through
// the API), so tests never see each other's portfolios and can run in parallel.
// Reference data (currencies, asset classes, assets AAPL, MSFT, CDR.WA, SAP.DE, ...) comes
// from the seed; prices and rates come from `backend/e2e/stub_market_data.py`.

export const API_URL = `http://127.0.0.1:${process.env.E2E_API_PORT ?? 8001}`;
export const PASSWORD = 'e2e-password-123';

export type OperationType =
  'deposit' | 'withdrawal' | 'buy' | 'sell' | 'dividend' | 'interest' | 'fee' | 'tax';

export interface Currency {
  id: number;
  code: string;
}

export interface Asset {
  id: number;
  ticker: string;
  name: string;
}

export interface OperationInput {
  operation_type: OperationType | string;
  operation_date: string;
  asset_id?: number | null | undefined;
  quantity?: number | string | undefined;
  price?: number | string | undefined;
  amount?: number | string | null | undefined;
  fee?: number | string | undefined;
  fx_rate?: number | string | undefined;
  [extra: string]: unknown;
}

/** Thin, typed client of the REST API, authenticated as one test user. */
export class Api {
  constructor(
    readonly request: APIRequestContext,
    readonly token: string,
    readonly email: string
  ) {}

  private headers(): Record<string, string> {
    return { Authorization: `Bearer ${this.token}` };
  }

  async get<T>(path: string, params?: Record<string, string | number | boolean>): Promise<T> {
    const response = await this.request.get(`${API_URL}${path}`, {
      headers: this.headers(),
      ...(params ? { params } : {}),
    });
    expect(response.status(), `${path}: ${await response.text()}`).toBe(200);
    return (await response.json()) as T; // the caller names the response shape
  }

  async post<T>(path: string, data: unknown, status = 201): Promise<T> {
    const response = await this.request.post(`${API_URL}${path}`, {
      headers: this.headers(),
      data,
    });
    expect(response.status(), `${path}: ${await response.text()}`).toBe(status);
    return (await response.json()) as T; // the caller names the response shape
  }

  /** Raw call, for tests that assert on error responses. */
  raw(method: 'get' | 'post' | 'put' | 'patch' | 'delete', path: string, data?: unknown) {
    return this.request.fetch(`${API_URL}${path}`, {
      method: method.toUpperCase(),
      headers: this.headers(),
      data,
    });
  }

  async currency(code: string): Promise<Currency> {
    const currencies = await this.get<Currency[]>('/assets/currencies');
    const found = currencies.find((c) => c.code === code);
    if (!found) throw new Error(`currency ${code} is not seeded`);
    return found;
  }

  async asset(ticker: string): Promise<Asset> {
    const assets = await this.get<Asset[]>('/assets/');
    const found = assets.find((a) => a.ticker === ticker);
    if (!found) throw new Error(`asset ${ticker} is not seeded`);
    return found;
  }

  async createPortfolio(
    name: string,
    currencyCode = 'PLN',
    startDate?: string
  ): Promise<{ id: number; name: string }> {
    const currency = await this.currency(currencyCode);
    return this.post('/portfolios/', {
      name,
      base_currency_id: currency.id,
      ...(startDate ? { start_date: startDate } : {}),
    });
  }

  async operation(portfolioId: number, input: OperationInput): Promise<{ id: number }> {
    return this.post('/portfolios/operations', { portfolio_id: portfolioId, ...input });
  }
}

/** ISO timestamp at noon UTC of `daysAgo` days before today. */
export const daysAgo = (days: number): string => {
  const date = new Date();
  date.setUTCHours(12, 0, 0, 0);
  date.setUTCDate(date.getUTCDate() - days);
  return date.toISOString();
};

/** URL of a portfolio page; the name is encoded like the app does (the URL is part of what is tested). */
export const pocketPath = (name: string, section?: 'history'): string =>
  `/pockets/${encodeURIComponent(name)}${section ? `/${section}` : ''}`;

/** A name unique to this test run, so parallel tests never collide. */
export const uniqueName = (prefix: string): string => `${prefix} ${randomUUID().slice(0, 8)}`;

export async function registerApiUser(request: APIRequestContext): Promise<Api> {
  const email = `e2e-${randomUUID()}@example.com`;
  const registered = await request.post(`${API_URL}/auth/register`, {
    data: { email, password: PASSWORD },
  });
  expect(registered.status(), await registered.text()).toBe(201);
  const login = await request.post(`${API_URL}/auth/login`, {
    data: { email, password: PASSWORD },
  });
  expect(login.status(), await login.text()).toBe(200);
  const tokens = (await login.json()) as { access: string; refresh: string };
  return new Api(request, tokens.access, email);
}

/** Opens the app already logged in as `api`'s user (tokens put where the app reads them). */
export async function loginInBrowser(page: Page, api: Api): Promise<void> {
  const login = await api.request.post(`${API_URL}/auth/login`, {
    data: { email: api.email, password: PASSWORD },
  });
  const tokens = (await login.json()) as { access: string; refresh: string };
  await page.addInitScript(
    ([access, refresh]) => {
      window.localStorage.setItem('access', access);
      window.localStorage.setItem('refresh', refresh);
    },
    [tokens.access, tokens.refresh] as const
  );
}

/** Collects uncaught page errors and console errors; a test fails on any of them. */
function watchConsole(page: Page, errors: string[]): void {
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console.error: ${message.text()}`);
  });
}

interface Fixtures {
  /** API client of a fresh user. */
  api: Api;
  /** The browser page, logged in as `api`'s user; fails the test on console errors. */
  appPage: Page;
  /** Console errors seen on `appPage`; a test that expects some may empty it. */
  consoleErrors: string[];
}

export const test = base.extend<Fixtures>({
  api: async ({ request }, use) => {
    await use(await registerApiUser(request));
  },
  // Playwright reads the fixture's dependencies from the destructuring pattern.
  // eslint-disable-next-line no-empty-pattern
  consoleErrors: async ({}, use) => {
    await use([]);
  },
  appPage: async ({ page, api, consoleErrors }, use) => {
    await loginInBrowser(page, api);
    watchConsole(page, consoleErrors);
    await use(page);
    expect(consoleErrors, 'console errors on the page').toEqual([]);
  },
});

export { expect };
