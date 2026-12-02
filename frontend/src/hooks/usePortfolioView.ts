import { useEffect, useMemo } from 'react';
import { useLocation } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import {
  AGGREGATE_VIEW,
  loadLastView,
  saveLastView,
  viewFromPathname,
  type PortfolioView,
} from '../lib/portfolioView';
import { usePockets } from './usePockets';

/**
 * The view the app is showing: the one in the URL, otherwise the last one the user chose.
 * A saved portfolio that no longer exists gives the all-portfolios view; while the list is
 * still loading the save is trusted and never erased.
 */
export const usePortfolioView = (): PortfolioView => {
  const { pathname } = useLocation();
  const { user } = useAuth();
  const { data: pockets } = usePockets();
  const userId = user?.id;
  const fromUrl = viewFromPathname(pathname);

  const urlName = fromUrl?.kind === 'pocket' ? fromUrl.name : null;
  const isUrlAggregate = fromUrl?.kind === 'aggregate';
  useEffect(() => {
    if (isUrlAggregate) saveLastView(userId, AGGREGATE_VIEW);
    else if (urlName !== null) saveLastView(userId, { kind: 'pocket', name: urlName });
  }, [userId, urlName, isUrlAggregate]);

  return useMemo(() => {
    if (fromUrl) return fromUrl;
    const saved = loadLastView(userId);
    if (saved.kind === 'pocket' && pockets && !pockets.some((p) => p.name === saved.name)) {
      return AGGREGATE_VIEW;
    }
    return saved;
    // `fromUrl` is rebuilt per render; its parts below are what matters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [urlName, isUrlAggregate, userId, pockets]);
};
