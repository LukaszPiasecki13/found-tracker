import { useEffect, useRef, type RefObject } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { pocketService } from '../services/pocketService';
import type { CreatePocketRequest, Pocket, UpdatePocketRequest } from '../types/api';
import { invalidatePortfolioData } from '../lib/queryClient';
import { useNotify } from './useNotify';

// A return waiting for its price history (`return_pending`) is read again until the
// background job has stored it: every PENDING_POLL_INTERVAL_MS, at most MAX_PENDING_POLLS
// times per run.
export const PENDING_POLL_INTERVAL_MS = 3000;
export const MAX_PENDING_POLLS = 10;

/** The delay before the next read while a return is pending, `false` when none is or the
 * polls of this run are used up (`pollsSoFar` counts the ones already scheduled). */
export const pendingPollInterval = (
  pockets: Pocket[] | undefined,
  pollsSoFar: number
): number | false =>
  pockets?.some((pocket) => pocket.return_pending) && pollsSoFar < MAX_PENDING_POLLS
    ? PENDING_POLL_INTERVAL_MS
    : false;

/** Counts the reads finished while a return is pending, so the polling budget is spent by
 * polls - not by renders, nor by react-query asking for the interval. The count starts over
 * once nothing is pending. */
const useCountPendingPolls = (
  polls: RefObject<number>,
  isPending: boolean,
  dataUpdatedAt: number
) => {
  useEffect(() => {
    polls.current = isPending ? polls.current + 1 : 0;
  }, [polls, isPending, dataUpdatedAt]);
};

export const usePockets = () => {
  const polls = useRef(0);
  const query = useQuery({
    queryKey: ['pockets'],
    queryFn: pocketService.getPockets,
    refetchInterval: (q) => pendingPollInterval(q.state.data, polls.current),
  });
  useCountPendingPolls(
    polls,
    query.data?.some((pocket) => pocket.return_pending) ?? false,
    query.dataUpdatedAt
  );
  return query;
};

export const usePocket = (id: number) => {
  return useQuery({
    queryKey: ['pockets', id],
    queryFn: () => pocketService.getPocket(id),
    enabled: !!id,
  });
};

export const usePocketByName = (name: string) => {
  const polls = useRef(0);
  const query = useQuery({
    queryKey: ['pockets', 'by-name', name],
    queryFn: () => pocketService.getPocketByName(name),
    enabled: !!name,
    refetchInterval: (q) =>
      pendingPollInterval(q.state.data ? [q.state.data] : undefined, polls.current),
  });
  useCountPendingPolls(polls, query.data?.return_pending ?? false, query.dataUpdatedAt);
  return query;
};

export const useCreatePocket = () => {
  const queryClient = useQueryClient();
  const notify = useNotify();

  return useMutation({
    mutationFn: (data: CreatePocketRequest) => pocketService.createPocket(data),
    onSuccess: () => {
      // A new portfolio has no operations: only the lists change.
      void queryClient.invalidateQueries({ queryKey: ['pockets'] });
      notify.success('Portfel utworzony pomyślnie');
    },
    onError: notify.error,
  });
};

export const useUpdatePocket = () => {
  const queryClient = useQueryClient();
  const notify = useNotify();

  return useMutation({
    mutationFn: ({ id, data }: { id: number; data: UpdatePocketRequest }) =>
      pocketService.updatePocket(id, data),
    onSuccess: () => {
      // A rename changes every name-keyed query; a currency change every valuation.
      void invalidatePortfolioData(queryClient);
      notify.success('Portfel zaktualizowany pomyślnie');
    },
    onError: notify.error,
  });
};

export const useDeletePocket = () => {
  const queryClient = useQueryClient();
  const notify = useNotify();

  return useMutation({
    mutationFn: (id: number) => pocketService.deletePocket(id),
    onSuccess: () => {
      // Account-wide views (all operations, account charts) still hold its data.
      void invalidatePortfolioData(queryClient);
      notify.success('Portfel usunięty pomyślnie');
    },
    onError: notify.error,
  });
};

export const useCurrencies = () => {
  return useQuery({
    queryKey: ['currencies'],
    queryFn: pocketService.getCurrencies,
    staleTime: 1000 * 60 * 30, // 30 minutes - currencies don't change often
  });
};
