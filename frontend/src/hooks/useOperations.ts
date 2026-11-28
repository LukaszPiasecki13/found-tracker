import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { operationService } from '../services/operationService';
import type { CreateOperationRequest, UpdateOperationRequest } from '../types/api';
import { invalidatePortfolioData } from '../lib/queryClient';
import { useNotify } from './useNotify';

export const useOperations = (pocketName?: string) => {
  return useQuery({
    queryKey: pocketName ? ['operations', pocketName] : ['operations'],
    queryFn: () => operationService.getOperations(pocketName),
  });
};

// Every write rebuilds the ledger on the server: positions, totals and every chart
// vector are stale afterwards, not only the operations list.
export const useCreateOperation = () => {
  const queryClient = useQueryClient();
  const notify = useNotify();

  return useMutation({
    mutationFn: (data: CreateOperationRequest) => operationService.createOperation(data),
    onSuccess: () => {
      void invalidatePortfolioData(queryClient);
      notify.success('Operacja wykonana pomyślnie');
    },
    onError: notify.error,
  });
};

export const useUpdateOperation = () => {
  const queryClient = useQueryClient();
  const notify = useNotify();

  return useMutation({
    mutationFn: ({ id, data }: { id: number; data: UpdateOperationRequest }) =>
      operationService.updateOperation(id, data),
    onSuccess: () => {
      void invalidatePortfolioData(queryClient);
      notify.success('Operacja zaktualizowana pomyślnie');
    },
    onError: notify.error,
  });
};

export const useDeleteOperation = () => {
  const queryClient = useQueryClient();
  const notify = useNotify();

  return useMutation({
    mutationFn: (id: number) => operationService.deleteOperation(id),
    onSuccess: () => {
      void invalidatePortfolioData(queryClient);
      notify.success('Operacja usunięta pomyślnie');
    },
    onError: notify.error,
  });
};

export const useAssetClasses = () => {
  return useQuery({
    queryKey: ['asset-classes'],
    queryFn: operationService.getAssetClasses,
    staleTime: 1000 * 60 * 30, // 30 minutes
  });
};

export const useSearchAssets = (query: string) => {
  return useQuery({
    queryKey: ['assets', 'search', query],
    queryFn: () => operationService.searchAssets(query),
    enabled: query.length >= 2, // Only search when query is at least 2 characters
    staleTime: 1000 * 60 * 5, // 5 minutes
  });
};
