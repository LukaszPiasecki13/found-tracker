const AUTH_PAGES = ['/login', '/register'];

/**
 * Where to go after logging in: the protected page `ProtectedRoute` sent the user away
 * from (`location.state.from`), or `/`. Only an in-app path is accepted.
 */
export const redirectTargetFrom = (state: unknown): string => {
  // Router state is `unknown` by design; read it defensively.
  const from = (state as { from?: { pathname?: unknown; search?: unknown } } | null)?.from;
  const pathname = from?.pathname;
  if (typeof pathname !== 'string' || !pathname.startsWith('/') || pathname.startsWith('//')) {
    return '/';
  }
  if (AUTH_PAGES.includes(pathname)) return '/';
  const search = typeof from?.search === 'string' ? from.search : '';
  return `${pathname}${search}`;
};

export type PocketSection = 'history';

/**
 * URL of a portfolio page. Portfolio routes are keyed by the name, which may hold any
 * character (`%`, `/`, `#`, `?`), so it is always encoded here. React Router decodes the
 * `:slug` param itself: read it with `usePocketNameParam`, never decode it a second time.
 */
export const pocketPath = (name: string, section?: PocketSection): string =>
  `/pockets/${encodeURIComponent(name)}${section ? `/${section}` : ''}`;

/** URL of the all-portfolios view. It lives outside `/pockets/:slug`, so no portfolio name
 * can collide with it. */
export const aggregatePath = (section?: PocketSection): string =>
  `/portfolio${section ? `/${section}` : ''}`;
