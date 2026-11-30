import { randomUUID } from 'node:crypto';
import type { APIRequestContext, Page } from '@playwright/test';
import {
  Api,
  API_URL,
  PASSWORD,
  expect,
  loginInBrowser,
  test as harnessTest,
  uniqueName,
} from './fixtures';

// Authentication, portfolio CRUD, navigation and user isolation.
//
// The page fixture here replaces the harness one: it fails a test on uncaught errors and on
// console errors, except browser-level logs of a 4xx response. Those are expected whenever the
// app shows an error to the user (wrong password, duplicate name, another user's portfolio).

const EXPECTED_HTTP_ERRORS = /Failed to load resource: the server responded with a status of 4\d\d/;

const test = harnessTest.extend<{ page: Page }>({
  page: async ({ page }, use) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
    page.on('console', (message) => {
      if (message.type() === 'error' && !EXPECTED_HTTP_ERRORS.test(message.text())) {
        errors.push(`console.error: ${message.text()}`);
      }
    });
    await use(page);
    expect(errors, 'console errors on the page').toEqual([]);
  },
});

/** Route of a portfolio page, spelled out here so the test pins the URL format itself. */
const pocketRoute = (name: string): string => `/pockets/${encodeURIComponent(name)}`;

/** Path of the page the browser is on (percent-encoding kept as the browser shows it). */
const currentPath = (page: Page): string => new URL(page.url()).pathname;

/** The dashboard card of one portfolio. */
const portfolioCard = (page: Page, name: string) =>
  page.locator('.MuiCard-root').filter({ has: page.getByRole('link', { name, exact: true }) });

/** Expands the sidebar's "Moje portfele" section (once) and returns its entries' names. */
async function sidebarPocketNames(page: Page): Promise<string[]> {
  const toggle = page.getByRole('button', { name: 'Moje portfele', exact: true });
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
  // Wait for the section's transition to finish; it may hold no entries at all.
  const section = page.getByRole('navigation').locator('.MuiCollapse-root');
  await expect(section).toHaveClass(/MuiCollapse-entered/);
  return page.getByRole('navigation').locator('a[href^="/pockets/"]').allTextContents();
}

/** Logs in through the UI and waits for the dashboard. */
async function logInThroughUi(page: Page, email: string, password: string): Promise<void> {
  await page.goto('/login');
  // MUI puts a required-field asterisk into the label, so match the label's start.
  await page.getByLabel(/^Email/).fill(email);
  await page.getByLabel(/^Hasło/).fill(password);
  await page.getByRole('button', { name: 'Zaloguj', exact: true }).click();
}

/** Opens the app logged in as the API user (token injected, no UI login). */
async function openDashboard(page: Page, api: Api): Promise<void> {
  await loginInBrowser(page, api);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Moje Portfele', exact: true })).toBeVisible();
}

/** Fills the "Dodaj portfel" dialog on the dashboard and submits it. */
async function submitAddPocketDialog(
  page: Page,
  name: string,
  currencyCode: string
): Promise<void> {
  await page.getByRole('button', { name: 'Dodaj portfel', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Nazwa portfela').fill(name);
  await dialog.getByRole('combobox', { name: 'Waluta bazowa' }).click();
  await page.getByRole('option', { name: currencyCode, exact: true }).click();
  await dialog.getByRole('button', { name: 'Dodaj', exact: true }).click();
}

/** A second, independent user registered through the API. */
async function registerOtherUser(request: APIRequestContext): Promise<Api> {
  const email = `e2e-other-${randomUUID()}@example.com`;
  const registered = await request.post(`${API_URL}/auth/register`, {
    data: { email, password: PASSWORD },
  });
  expect(registered.status(), await registered.text()).toBe(201);
  const login = await request.post(`${API_URL}/auth/login`, {
    data: { email, password: PASSWORD },
  });
  const tokens = (await login.json()) as { access: string };
  return new Api(request, tokens.access, email);
}

test.describe('authentication', () => {
  test('registers through the form, logs in and lands on the empty dashboard', async ({
    page,
    request,
  }) => {
    const email = `e2e-ui-${randomUUID()}@example.com`;

    await page.goto('/register');
    await page.getByLabel(/^Email/).fill(email);
    await page.getByLabel(/^Hasło/).fill(PASSWORD);
    await page.getByLabel(/^Potwierdź hasło/).fill(PASSWORD);
    await page.getByRole('button', { name: 'Zarejestruj', exact: true }).click();

    await expect(page.getByText('Konto utworzone pomyślnie')).toBeVisible();
    expect(currentPath(page)).toBe('/login');

    await logInThroughUi(page, email, PASSWORD);

    await expect(page.getByRole('heading', { name: 'Dashboard', exact: true })).toBeVisible();
    expect(currentPath(page)).toBe('/');
    await expect(page.getByText('Brak portfeli. Dodaj swój pierwszy portfel!')).toBeVisible();
    expect(await page.evaluate(() => window.localStorage.getItem('access'))).not.toBeNull();

    // The account exists on the server and owns nothing yet.
    const login = await request.post(`${API_URL}/auth/login`, {
      data: { email, password: PASSWORD },
    });
    expect(login.status()).toBe(200);
    const { access } = (await login.json()) as { access: string };
    const portfolios = await request.get(`${API_URL}/portfolios/`, {
      headers: { Authorization: `Bearer ${access}` },
    });
    expect(await portfolios.json()).toEqual([]);
  });

  test('a protected page sends a logged-out user to /login and back after login', async ({
    page,
    api,
  }) => {
    await page.goto('/charts');
    await expect.poll(() => currentPath(page)).toBe('/login');

    await page.getByLabel(/^Email/).fill(api.email);
    await page.getByLabel(/^Hasło/).fill(PASSWORD);
    await page.getByRole('button', { name: 'Zaloguj', exact: true }).click();

    await expect.poll(() => currentPath(page)).toBe('/charts');
  });
});

test.describe('dashboard', () => {});

test.describe('portfolio creation', () => {
  test('creates a portfolio in the dialog with its base currency and lists it', async ({
    page,
    api,
  }) => {
    const name = uniqueName('Fundusze EUR');
    await openDashboard(page, api);

    await submitAddPocketDialog(page, name, 'EUR');

    await expect(page.getByText('Portfel utworzony pomyślnie')).toBeVisible();
    // The dashboard stays open; the new portfolio shows up as a card there.
    await expect.poll(() => currentPath(page)).toBe('/');
    await expect(page.getByText(name).first()).toBeVisible();

    const created = await api.get<{ name: string; base_currency: { code: string } }[]>(
      '/portfolios/',
      { name }
    );
    expect(created).toHaveLength(1);
    expect(created[0]?.base_currency.code).toBe('EUR');

    // The sidebar gained the entry.
    expect(await sidebarPocketNames(page)).toContain(name);
  });
});

test.describe('portfolio editing and deletion', () => {
  test('deleting from the dashboard removes the portfolio and its page', async ({ page, api }) => {
    const doomed = uniqueName('Do usunięcia');
    const kept = uniqueName('Zostaje');
    const doomedPortfolio = await api.createPortfolio(doomed, 'PLN');
    await api.createPortfolio(kept, 'PLN');
    await openDashboard(page, api);

    await page.getByRole('button', { name: `Usuń portfel ${doomed}`, exact: true }).click();
    const confirm = page.getByRole('dialog');
    await expect(confirm.getByText(`Czy na pewno chcesz usunąć portfel „${doomed}”`)).toBeVisible();
    await confirm.getByRole('button', { name: 'Usuń', exact: true }).click();

    await expect(page.getByText('Portfel usunięty pomyślnie')).toBeVisible();
    await expect(portfolioCard(page, doomed)).toHaveCount(0);
    await expect(portfolioCard(page, kept)).toHaveCount(1);

    const left = await api.get<{ name: string }[]>('/portfolios/');
    expect(left.map((p) => p.name)).toEqual([kept]);

    // Its page is gone.
    await page.goto(pocketRoute(doomed));
    await expect(page.getByText(`Nie znaleziono portfela „${doomed}”`)).toBeVisible();
    const gone = await api.raw('get', `/portfolios/${doomedPortfolio.id}`);
    expect(gone.status()).toBe(404);
  });
});

test.describe('navigation', () => {
  test('the menu has the dashboard and one charts item', async ({ page, api }) => {
    await openDashboard(page, api);
    const nav = page.getByRole('navigation');
    await expect(nav.getByRole('link', { name: 'Dashboard', exact: true })).toBeVisible();
    await expect(nav.getByRole('link', { name: 'Wykresy', exact: true })).toBeVisible();
    for (const gone of ['Operacje', 'Porównaj portfele', 'Wykresy konta']) {
      await expect(nav.getByRole('link', { name: gone, exact: true })).toHaveCount(0);
    }

    await nav.getByRole('link', { name: 'Wykresy', exact: true }).click();
    await expect.poll(() => currentPath(page)).toBe('/charts');
    await expect(page.getByRole('heading', { name: 'Wykresy', exact: true })).toBeVisible();
  });

  test('the removed addresses lead to the dashboard', async ({ page, api }) => {
    await openDashboard(page, api);
    for (const path of ['/account/charts', '/pockets/IKE/charts', '/compare', '/operations']) {
      await page.goto(path);
      await expect.poll(() => currentPath(page), path).toBe('/');
    }
  });
});

test.describe('user isolation', () => {
  test('another user neither sees nor opens a portfolio, in the UI or the API', async ({
    page,
    api,
    request,
  }) => {
    const secret = uniqueName('Tajny');
    const owned = await api.createPortfolio(secret, 'PLN');
    const other = await registerOtherUser(request);

    // Logged in as the other user in the browser.
    await logInThroughUi(page, other.email, PASSWORD);
    await expect(page.getByText('Brak portfeli. Dodaj swój pierwszy portfel!')).toBeVisible();
    await expect(page.getByRole('link', { name: secret, exact: true })).toHaveCount(0);
    expect(await sidebarPocketNames(page)).toEqual([]);

    await page.goto(pocketRoute(secret));
    await expect(page.getByText(`Nie znaleziono portfela „${secret}”`)).toBeVisible();

    // The API answers 404 (existence is not disclosed), never 403 or the data.
    const read = await other.raw('get', `/portfolios/${owned.id}`);
    expect(read.status()).toBe(404);
    expect(await read.json()).toMatchObject({ code: 'PORTFOLIO_NOT_FOUND' });
    const patched = await other.raw('patch', `/portfolios/${owned.id}`, { name: 'Przejęty' });
    expect(patched.status()).toBe(404);
    const deleted = await other.raw('delete', `/portfolios/${owned.id}`);
    expect(deleted.status()).toBe(404);

    // The owner still has it, untouched.
    const stillThere = await api.get<{ name: string }>(`/portfolios/${owned.id}`);
    expect(stillThere.name).toBe(secret);
  });

  test('two users can each have a portfolio with the same name', async ({ api, request }) => {
    const shared = uniqueName('Wspólna nazwa');
    await api.createPortfolio(shared, 'PLN');
    const other = await registerOtherUser(request);

    const created = await other.createPortfolio(shared, 'USD');

    expect(created.name).toBe(shared);
    expect(await other.get<{ name: string }[]>('/portfolios/', { name: shared })).toHaveLength(1);
    expect(await api.get<{ name: string }[]>('/portfolios/', { name: shared })).toHaveLength(1);
  });
});
