import { randomUUID } from 'node:crypto';
import type { APIRequestContext, Page } from '@playwright/test';
import {
  Api,
  API_URL,
  PASSWORD,
  daysAgo,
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

  test('a wrong password shows an error and keeps the user on the login page', async ({
    page,
    api,
  }) => {
    await page.goto('/login');
    await page.getByLabel(/^Email/).fill(api.email);
    await page.getByLabel(/^Hasło/).fill('not-the-password');
    await page.getByRole('button', { name: 'Zaloguj', exact: true }).click();

    await expect(page.getByText('Nieprawidłowy e-mail lub hasło')).toBeVisible();
    expect(currentPath(page)).toBe('/login');
    expect(await page.evaluate(() => window.localStorage.getItem('access'))).toBeNull();
    // The form keeps the e-mail for a retry.
    await expect(page.getByLabel(/^Email/)).toHaveValue(api.email);
  });

  test('a protected page sends a logged-out user to /login and back after login', async ({
    page,
    api,
  }) => {
    await page.goto('/operations');
    await expect.poll(() => currentPath(page)).toBe('/login');

    await page.getByLabel(/^Email/).fill(api.email);
    await page.getByLabel(/^Hasło/).fill(PASSWORD);
    await page.getByRole('button', { name: 'Zaloguj', exact: true }).click();

    await expect.poll(() => currentPath(page)).toBe('/operations');
  });

  test('logout from the user menu clears the session', async ({ page, api }) => {
    await logInThroughUi(page, api.email, PASSWORD);
    await expect(page.getByRole('heading', { name: 'Moje Portfele', exact: true })).toBeVisible();

    // The session survives a reload.
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Moje Portfele', exact: true })).toBeVisible();

    await page.getByRole('button', { name: api.email, exact: false }).click();
    await page.getByRole('menuitem', { name: 'Wyloguj się', exact: true }).click();

    await expect.poll(() => currentPath(page)).toBe('/login');
    expect(await page.evaluate(() => window.localStorage.getItem('access'))).toBeNull();
    expect(await page.evaluate(() => window.localStorage.getItem('refresh'))).toBeNull();

    // Protected pages are closed again.
    await page.goto('/');
    await expect.poll(() => currentPath(page)).toBe('/login');
  });
});

test.describe('dashboard', () => {
  test('shows the empty state when the user has no portfolios', async ({ page, api }) => {
    await openDashboard(page, api);

    await expect(page.getByText('Brak portfeli. Dodaj swój pierwszy portfel!')).toBeVisible();
    await expect(page.locator('.MuiCard-root').filter({ has: page.getByRole('link') })).toHaveCount(
      0
    );
    expect(await sidebarPocketNames(page)).toEqual([]);
  });

  test('lists every portfolio with its cash, newest first, and in the sidebar', async ({
    page,
    api,
  }) => {
    const plnName = uniqueName('Konto PLN');
    const usdName = uniqueName('Konto USD');
    const eurName = uniqueName('Konto EUR');

    const pln = await api.createPortfolio(plnName, 'PLN');
    await api.operation(pln.id, {
      operation_type: 'deposit',
      operation_date: daysAgo(30),
      amount: '1000.00',
    });
    const usd = await api.createPortfolio(usdName, 'USD');
    await api.operation(usd.id, {
      operation_type: 'deposit',
      operation_date: daysAgo(20),
      amount: '500.00',
    });
    await api.createPortfolio(eurName, 'EUR');

    // The API values: a deposit is cash and invested capital at once; an empty portfolio is 0.
    const summaries =
      await api.get<
        { name: string; cash_balance: number; total_deposited: number; total_value: number }[]
      >('/portfolios/');
    const byName = new Map(summaries.map((s) => [s.name, s]));
    expect(byName.get(plnName)).toMatchObject({ cash_balance: 1000, total_deposited: 1000 });
    expect(byName.get(usdName)).toMatchObject({ cash_balance: 500, total_deposited: 500 });
    expect(byName.get(eurName)).toMatchObject({ cash_balance: 0, total_deposited: 0 });

    await openDashboard(page, api);

    // Newest first: the EUR portfolio was created last.
    const names = await page.locator('.MuiCard-root a').allTextContents();
    expect(names).toEqual([eurName, usdName, plnName]);

    await expect(portfolioCard(page, plnName).getByRole('heading', { level: 6 })).toHaveText(
      /^1000,00\szł$/
    );
    await expect(portfolioCard(page, usdName).getByRole('heading', { level: 6 })).toHaveText(
      /^500,00\s/
    );
    await expect(portfolioCard(page, eurName).getByRole('heading', { level: 6 })).toHaveText(
      /^0,00\s/
    );
    await expect(portfolioCard(page, usdName).getByText('USD', { exact: true })).toBeVisible();

    expect(await sidebarPocketNames(page)).toEqual([eurName, usdName, plnName]);
  });
});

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

  test('a duplicate name is refused and the dialog stays open', async ({ page, api }) => {
    const name = uniqueName('Duplikat');
    await api.createPortfolio(name, 'PLN');
    await openDashboard(page, api);

    await submitAddPocketDialog(page, name, 'PLN');

    await expect(page.getByText('Portfel o tej nazwie już istnieje')).toBeVisible();
    await expect(page.getByRole('dialog')).toBeVisible();
    const sameName = await api.get<{ name: string }[]>('/portfolios/', { name });
    expect(sameName).toHaveLength(1);
  });

  test('a name with special characters round-trips through the URL', async ({ page, api }) => {
    const name = `100% Fundusz / #1 ? zażółć gęślą ${randomUUID().slice(0, 6)}`;
    await openDashboard(page, api);

    await submitAddPocketDialog(page, name, 'PLN');
    await expect(page.getByText('Portfel utworzony pomyślnie')).toBeVisible();

    // Opened through the URL itself, so the round-trip is checked on its own.
    await page.goto(pocketRoute(name));
    await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
    expect(currentPath(page)).toBe(pocketRoute(name));

    // A reload keeps the page: the name is decoded exactly once.
    await page.reload();
    await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
    await expect(page.getByText(/Nie znaleziono portfela/)).toHaveCount(0);

    const found = await api.get<{ name: string }[]>('/portfolios/', { name });
    expect(found.map((p) => p.name)).toEqual([name]);
  });
});

test.describe('portfolio editing and deletion', () => {
  test('renaming from the portfolio page moves the URL and the sidebar', async ({ page, api }) => {
    const oldName = uniqueName('Przed zmianą');
    const newName = uniqueName('Po zmianie %');
    const created = await api.createPortfolio(oldName, 'PLN');
    await openDashboard(page, api);
    await page.goto(pocketRoute(oldName));
    await expect(page.getByRole('heading', { name: oldName, exact: true })).toBeVisible();

    await page.getByRole('button', { name: 'Edytuj', exact: true }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Nazwa portfela').fill(newName);
    await dialog.getByRole('button', { name: 'Zapisz', exact: true }).click();

    await expect(page.getByText('Portfel zaktualizowany pomyślnie')).toBeVisible();
    await expect(page.getByRole('heading', { name: newName, exact: true })).toBeVisible();
    expect(currentPath(page)).toBe(pocketRoute(newName));
    expect(await sidebarPocketNames(page)).toEqual([newName]);

    const stored = await api.get<{ id: number; name: string }[]>('/portfolios/', { name: newName });
    expect(stored).toEqual([expect.objectContaining({ id: created.id, name: newName })]);
    expect(await api.get('/portfolios/', { name: oldName })).toEqual([]);
  });

  test('renaming to a name another portfolio already has is refused', async ({ page, api }) => {
    const takenName = uniqueName('Zajęta');
    const ownName = uniqueName('Moja');
    await api.createPortfolio(takenName, 'PLN');
    const mine = await api.createPortfolio(ownName, 'PLN');
    await openDashboard(page, api);
    await page.goto(pocketRoute(ownName));
    await expect(page.getByRole('heading', { name: ownName, exact: true })).toBeVisible();

    await page.getByRole('button', { name: 'Edytuj', exact: true }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Nazwa portfela').fill(takenName);
    await dialog.getByRole('button', { name: 'Zapisz', exact: true }).click();

    await expect(page.getByText('Portfel o tej nazwie już istnieje')).toBeVisible();
    await expect(page.getByRole('dialog')).toBeVisible();
    const stored = await api.get<{ id: number; name: string }>(`/portfolios/${mine.id}`);
    expect(stored.name).toBe(ownName);
  });

  test('the base currency can change only before the first operation', async ({ page, api }) => {
    const empty = uniqueName('Bez operacji');
    const funded = uniqueName('Z operacją');
    const emptyPortfolio = await api.createPortfolio(empty, 'PLN');
    const fundedPortfolio = await api.createPortfolio(funded, 'PLN');
    await api.operation(fundedPortfolio.id, {
      operation_type: 'deposit',
      operation_date: daysAgo(5),
      amount: '250.00',
    });

    // No operations: the currency can change.
    await openDashboard(page, api);
    await page.goto(pocketRoute(empty));
    await page.getByRole('button', { name: 'Edytuj', exact: true }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('combobox', { name: 'Waluta bazowa' }).click();
    await page.getByRole('option', { name: 'EUR', exact: true }).click();
    await dialog.getByRole('button', { name: 'Zapisz', exact: true }).click();
    await expect(page.getByText('Portfel zaktualizowany pomyślnie')).toBeVisible();
    const changed = await api.get<{ base_currency: { code: string } }>(
      `/portfolios/${emptyPortfolio.id}`
    );
    expect(changed.base_currency.code).toBe('EUR');

    // With an operation: the currency is locked in the form and refused by the API.
    await page.goto(pocketRoute(funded));
    await page.getByRole('button', { name: 'Edytuj', exact: true }).click();
    const lockedDialog = page.getByRole('dialog');
    await expect(
      lockedDialog.getByText('Walutę można zmienić tylko przed pierwszą operacją')
    ).toBeVisible();
    await expect(lockedDialog.getByRole('combobox', { name: 'Waluta bazowa' })).toBeDisabled();

    const refused = await api.raw('patch', `/portfolios/${fundedPortfolio.id}`, {
      base_currency_id: (await api.currency('EUR')).id,
    });
    expect(refused.status()).toBe(409);
    expect(await refused.json()).toMatchObject({ code: 'PORTFOLIO_CURRENCY_LOCKED' });
  });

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

  test('cancelling the delete keeps the portfolio', async ({ page, api }) => {
    const name = uniqueName('Zostaw');
    await api.createPortfolio(name, 'PLN');
    await openDashboard(page, api);

    await page.getByRole('button', { name: `Usuń portfel ${name}`, exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Anuluj', exact: true }).click();

    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(portfolioCard(page, name)).toHaveCount(1);
    expect(await api.get('/portfolios/', { name })).toHaveLength(1);
  });
});

test.describe('navigation', () => {
  test('a portfolio that does not exist shows the not-found page, which leads back', async ({
    page,
    api,
  }) => {
    const missing = uniqueName('Nie ma');
    await openDashboard(page, api);

    await page.goto(pocketRoute(missing));
    await expect(page.getByText(`Nie znaleziono portfela „${missing}”`)).toBeVisible();

    await page.getByRole('button', { name: 'Powrót do listy portfeli', exact: true }).click();
    await expect.poll(() => currentPath(page)).toBe('/');
    await expect(page.getByRole('heading', { name: 'Moje Portfele', exact: true })).toBeVisible();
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
