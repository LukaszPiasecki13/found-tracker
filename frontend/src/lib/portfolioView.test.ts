import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AGGREGATE_VIEW,
  loadLastView,
  saveLastView,
  viewFromPathname,
  type PortfolioView,
} from './portfolioView';

afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

describe('viewFromPathname', () => {
  it.each(['/portfolio', '/portfolio/history'])('reads %s as the all-portfolios view', (path) => {
    expect(viewFromPathname(path)).toEqual(AGGREGATE_VIEW);
  });

  it('reads a portfolio route, decoding the name once', () => {
    expect(viewFromPathname('/pockets/Moje%20IKE/history')).toEqual({
      kind: 'pocket',
      name: 'Moje IKE',
    });
    expect(viewFromPathname('/pockets/50%25%20%2F%20akcje')).toEqual({
      kind: 'pocket',
      name: '50% / akcje',
    });
  });

  it('keeps a portfolio named "portfolio" a portfolio', () => {
    expect(viewFromPathname('/pockets/portfolio')).toEqual({ kind: 'pocket', name: 'portfolio' });
  });

  it.each(['/charts', '/', '/portfolio/other', '/pockets'])('has no view on %s', (path) => {
    expect(viewFromPathname(path)).toBeNull();
  });
});

describe('last view storage', () => {
  it('is stored per user', () => {
    const view: PortfolioView = { kind: 'pocket', name: 'IKE' };
    saveLastView(1, view);

    expect(loadLastView(1)).toEqual(view);
    expect(loadLastView(2)).toEqual(AGGREGATE_VIEW);
  });

  it('defaults to the all-portfolios view without a user', () => {
    saveLastView(1, { kind: 'pocket', name: 'IKE' });

    expect(loadLastView(undefined)).toEqual(AGGREGATE_VIEW);
  });

  it('survives storage that throws', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('denied');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('denied');
    });

    expect(loadLastView(1)).toEqual(AGGREGATE_VIEW);
    expect(() => saveLastView(1, AGGREGATE_VIEW)).not.toThrow();
  });

  it.each(['not json', '{"kind":"pocket"}', '{"kind":"other"}', '42', 'null'])(
    'falls back to the default for the garbage %s',
    (raw) => {
      localStorage.setItem('fundtracker.portfolio-view.v1.1', raw);

      expect(loadLastView(1)).toEqual(AGGREGATE_VIEW);
    }
  );
});
