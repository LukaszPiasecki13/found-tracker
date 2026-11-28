import { useMemo } from 'react';
import { useSnackbar } from 'notistack';
import { getErrorMessage } from '../lib/errors';

/** Snackbar feedback for mutations: one success text, errors mapped by `getErrorMessage`. */
export const useNotify = () => {
  const { enqueueSnackbar } = useSnackbar();
  return useMemo(
    () => ({
      success: (message: string) => enqueueSnackbar(message, { variant: 'success' }),
      info: (message: string) => enqueueSnackbar(message, { variant: 'info' }),
      error: (error: unknown) => enqueueSnackbar(getErrorMessage(error), { variant: 'error' }),
    }),
    [enqueueSnackbar]
  );
};
