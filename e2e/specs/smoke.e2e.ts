import { expect, test, uniqueName } from './fixtures';

test('a fresh user sees an empty dashboard and the portfolio created through the API', async ({
  api,
  appPage,
}) => {
  const name = uniqueName('Smoke');
  await api.createPortfolio(name, 'PLN');

  await appPage.goto('/');

  await expect(appPage.getByText(name).first()).toBeVisible();
});
