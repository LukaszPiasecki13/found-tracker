import { useSyncExternalStore } from 'react';
import Box from '@mui/material/Box';
import CircularProgress from '@mui/material/CircularProgress';
import Paper from '@mui/material/Paper';
import Typography from '@mui/material/Typography';
import { getBackendWakeupSnapshot, subscribeToBackendWakeup } from '../lib/backendWakeup';

function BackendWakeupPopup() {
  const isVisible = useSyncExternalStore(
    subscribeToBackendWakeup,
    getBackendWakeupSnapshot,
    getBackendWakeupSnapshot
  );

  if (!isVisible) return null;

  return (
    <Box
      sx={{
        position: 'fixed',
        inset: 0,
        zIndex: (t) => t.zIndex.modal + 10,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        px: 2,
        bgcolor: 'rgba(15, 23, 42, 0.35)',
        pointerEvents: 'none',
      }}
    >
      <Paper
        role="status"
        aria-live="polite"
        elevation={8}
        sx={{ display: 'flex', gap: 2, p: { xs: 3, sm: 4 }, maxWidth: 520, width: '100%' }}
      >
        <CircularProgress aria-hidden size={36} sx={{ flexShrink: 0, mt: 0.5 }} />
        <Box>
          <Typography variant="h6" component="h2" fontWeight={700}>
            Trwa uruchamianie serwera
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 1.5 }}>
            Serwer działa na darmowym hostingu i usypia po okresie bezczynności, dlatego pierwsze
            uruchomienie trwa dłużej. Proszę czekać — może to potrwać do minuty.
          </Typography>
        </Box>
      </Paper>
    </Box>
  );
}

export default BackendWakeupPopup;
