import { matchRoutes } from 'react-router-dom';

/** What the portfolio switcher and the sidebar point at: every portfolio, or one. */
export type PortfolioView = { kind: 'aggregate' } | { kind: 'pocket'; name: string };

export const AGGREGATE_VIEW: PortfolioView = { kind: 'aggregate' };

// The last view is kept per user so a name never reaches another account on a shared browser.
const STORAGE_PREFIX = 'fundtracker.portfolio-view.v1.';

// The same patterns as `AppRoutes`. `matchRoutes` decodes the path the way routing does
// (`useParams` gets the same name), which `matchPath` alone does not.
const VIEW_ROUTES = [
  { path: '/portfolio' },
  { path: '/portfolio/history' },
  { path: '/pockets/:slug' },
  { path: '/pockets/:slug/history' },
];

/** The view a path belongs to, `null` outside the portfolio routes. The portfolio name is
 * decoded once, by the router's own matching. */
export const viewFromPathname = (pathname: string): PortfolioView | null => {
  const match = matchRoutes(VIEW_ROUTES, pathname)?.[0];
  if (!match) return null;
  const name = match.params.slug;
  return name ? { kind: 'pocket', name } : AGGREGATE_VIEW;
};

const parseView = (raw: string | null): PortfolioView => {
  if (raw === null) return AGGREGATE_VIEW;
  try {
    const value = JSON.parse(raw) as { kind?: unknown; name?: unknown } | null;
    if (value?.kind === 'pocket' && typeof value.name === 'string' && value.name !== '') {
      return { kind: 'pocket', name: value.name };
    }
  } catch {
    // Damaged save: start from the default.
  }
  return AGGREGATE_VIEW;
};

export const loadLastView = (userId: number | undefined): PortfolioView => {
  if (userId === undefined) return AGGREGATE_VIEW;
  try {
    return parseView(localStorage.getItem(`${STORAGE_PREFIX}${userId}`));
  } catch {
    return AGGREGATE_VIEW;
  }
};

export const saveLastView = (userId: number | undefined, view: PortfolioView): void => {
  if (userId === undefined) return;
  try {
    localStorage.setItem(`${STORAGE_PREFIX}${userId}`, JSON.stringify(view));
  } catch {
    // Unavailable storage only costs the memory of the last view.
  }
};
