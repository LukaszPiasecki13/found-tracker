import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { pocketService } from '../services/pocketService';
import type { CreatePocketRequest, UpdatePocketRequest } from '../types/api';
import { invalidatePortfolioData } from '../lib/queryClient';
import { useNotify } from './useNotify';

export const usePockets = () => {
  return useQuery({
    queryKey: ['pockets'],
    queryFn: pocketService.getPockets,
  });
};

export const usePocket = (id: number) => {
  return useQuery({
    queryKey: ['pockets', id],
    queryFn: () => pocketService.getPocket(id),
    enabled: !!id,
  });
};

export const usePocketByName = (name: string) => {
  return useQuery({
    queryKey: ['pockets', 'by-name', name],
    queryFn: () => pocketService.getPocketByName(name),
    enabled: !!name,
  });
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
