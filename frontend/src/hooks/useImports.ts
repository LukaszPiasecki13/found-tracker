import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { importService } from '../services/importService';
import { invalidatePortfolioData } from '../lib/queryClient';
import { useNotify } from './useNotify';

interface ImportFileRequest {
  portfolioId: number;
  file: File;
}

export const useImports = (portfolioId: number | undefined) => {
  return useQuery({
    queryKey: ['imports', portfolioId],
    queryFn: () => importService.getImports(portfolioId as number), // `enabled` guards it
    enabled: !!portfolioId,
  });
};

// The preview stores nothing; its errors are shown inside the dialog, not as a snackbar.
export const usePreviewImport = () => {
  return useMutation({
    mutationFn: ({ portfolioId, file }: ImportFileRequest) =>
      importService.previewImport(portfolioId, file),
  });
};

export const useCommitImport = () => {
  const queryClient = useQueryClient();
  const notify = useNotify();

  return useMutation({
    mutationFn: ({ portfolioId, file }: ImportFileRequest) =>
      importService.commitImport(portfolioId, file),
    onSuccess: () => {
      void invalidatePortfolioData(queryClient);
      notify.success('Import zatwierdzony pomyślnie');
    },
    onError: notify.error,
  });
};

export const useRevertImportBatch = () => {
  const queryClient = useQueryClient();
  const notify = useNotify();

  return useMutation({
    mutationFn: ({ portfolioId, batchId }: { portfolioId: number; batchId: number }) =>
      importService.revertImportBatch(portfolioId, batchId),
    onSuccess: () => {
      void invalidatePortfolioData(queryClient);
      notify.success('Import cofnięty pomyślnie');
    },
    onError: notify.error,
  });
};
