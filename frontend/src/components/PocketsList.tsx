import React, { useState } from 'react';
import { Link as RouterLink, useNavigate } from 'react-router-dom';
import {
  Alert,
  Card,
  CardContent,
  Typography,
  Grid,
  Box,
  IconButton,
  Button,
  CircularProgress,
  Chip,
  Link,
} from '@mui/material';
import DeleteIcon from '@mui/icons-material/Delete';
import EditIcon from '@mui/icons-material/Edit';
import AddIcon from '@mui/icons-material/Add';
import TrendingUpIcon from '@mui/icons-material/TrendingUp';
import TrendingDownIcon from '@mui/icons-material/TrendingDown';
import { usePockets, useDeletePocket } from '../hooks/usePockets';
import { getErrorMessage } from '../lib/errors';
import { pocketPath } from '../lib/routes';
import { NO_VALUE, formatMoney, formatPlainPercent } from '../utils/formatMoney';
import AddPocketDialog from './dialogs/AddPocketDialog';
import EditPocketDialog from './dialogs/EditPocketDialog';
import ConfirmDialog from './ConfirmDialog';
import RateMissingChip from './RateMissingChip';
import type { Pocket } from '../types/api';

const ProfitLine: React.FC<{ pocket: Pocket }> = ({ pocket }) => {
  const currency = pocket.base_currency?.code ?? 'PLN';
  if (pocket.total_profit_loss == null) {
    return (
      <Box display="flex" alignItems="center" gap={1}>
        <Typography variant="body1">{NO_VALUE}</Typography>
        {pocket.rate_missing && <RateMissingChip />}
      </Box>
    );
  }
  const isGain = pocket.total_profit_loss >= 0;
  const TrendIcon = isGain ? TrendingUpIcon : TrendingDownIcon;
  return (
    <Box display="flex" alignItems="center" gap={0.5}>
      <TrendIcon fontSize="small" color={isGain ? 'success' : 'error'} />
      <Typography variant="body1" color={isGain ? 'success.main' : 'error.main'}>
        {formatMoney(pocket.total_profit_loss, currency)}
        {pocket.total_return_pct != null && (
          <> (TWR {formatPlainPercent(pocket.total_return_pct)})</>
        )}
        {pocket.return_pending && <> (TWR w obliczaniu…)</>}
      </Typography>
    </Box>
  );
};

const PocketsList: React.FC = () => {
  const navigate = useNavigate();
  const [openAddDialog, setOpenAddDialog] = useState(false);
  const [editingPocket, setEditingPocket] = useState<Pocket | null>(null);
  const [deletingPocket, setDeletingPocket] = useState<Pocket | null>(null);
  const { data: pockets, isLoading, error } = usePockets();
  const deletePocketMutation = useDeletePocket();

  const stop = (e: React.MouseEvent, action: () => void) => {
    // The card itself navigates; its buttons must not.
    e.stopPropagation();
    action();
  };

  const confirmDelete = () => {
    if (!deletingPocket) return;
    deletePocketMutation.mutate(deletingPocket.id, { onSettled: () => setDeletingPocket(null) });
  };

  if (isLoading) {
    return (
      <Box display="flex" justifyContent="center" p={4}>
        <CircularProgress aria-label="Ładowanie portfeli" />
      </Box>
    );
  }

  if (error) {
    return (
      <Alert severity="error">Błąd podczas ładowania portfeli: {getErrorMessage(error)}</Alert>
    );
  }

  return (
    <>
      <Box sx={{ mb: 3, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <Typography variant="h5" component="h2">
          Moje Portfele
        </Typography>
        <Button variant="contained" startIcon={<AddIcon />} onClick={() => setOpenAddDialog(true)}>
          Dodaj portfel
        </Button>
      </Box>

      <Grid container spacing={2}>
        {pockets && pockets.length === 0 ? (
          <Grid size={{ xs: 12 }}>
            <Card>
              <CardContent>
                <Typography align="center" color="text.secondary">
                  Brak portfeli. Dodaj swój pierwszy portfel!
                </Typography>
              </CardContent>
            </Card>
          </Grid>
        ) : (
          pockets?.map((pocket) => {
            const currency = pocket.base_currency?.code ?? 'PLN';
            return (
              <Grid size={{ xs: 12, sm: 6, md: 4 }} key={pocket.id}>
                <Card
                  sx={{
                    cursor: 'pointer',
                    transition: 'transform 0.2s, box-shadow 0.2s',
                    '&:hover': { transform: 'translateY(-4px)', boxShadow: 4 },
                  }}
                  onClick={() => navigate(pocketPath(pocket.name))}
                >
                  <CardContent>
                    <Box
                      display="flex"
                      justifyContent="space-between"
                      alignItems="flex-start"
                      mb={2}
                    >
                      <Box minWidth={0}>
                        {/* A real link: reachable with the keyboard and openable in a new tab. */}
                        <Link
                          component={RouterLink}
                          to={pocketPath(pocket.name)}
                          variant="h6"
                          color="inherit"
                          underline="hover"
                          onClick={(e) => e.stopPropagation()}
                          sx={{ display: 'block', fontWeight: 600 }}
                          noWrap
                        >
                          {pocket.name}
                        </Link>
                        <Chip
                          label={pocket.base_currency?.code ?? NO_VALUE}
                          size="small"
                          sx={{ mt: 0.5 }}
                        />
                      </Box>
                      <Box display="flex">
                        <IconButton
                          size="small"
                          aria-label={`Edytuj portfel ${pocket.name}`}
                          onClick={(e) => stop(e, () => setEditingPocket(pocket))}
                          disabled={deletePocketMutation.isPending}
                        >
                          <EditIcon />
                        </IconButton>
                        <IconButton
                          size="small"
                          aria-label={`Usuń portfel ${pocket.name}`}
                          onClick={(e) => stop(e, () => setDeletingPocket(pocket))}
                          disabled={deletePocketMutation.isPending}
                        >
                          <DeleteIcon />
                        </IconButton>
                      </Box>
                    </Box>

                    <Typography variant="body2" color="text.secondary">
                      Saldo gotówkowe
                    </Typography>
                    <Typography variant="h6" gutterBottom>
                      {formatMoney(pocket.cash_balance, currency)}
                    </Typography>

                    <Typography variant="body2" color="text.secondary">
                      Całkowite wpłaty
                    </Typography>
                    <Typography variant="body1">
                      {formatMoney(pocket.total_deposited, currency)}
                    </Typography>

                    <Box mt={1}>
                      <Typography variant="body2" color="text.secondary">
                        Zysk/Strata
                      </Typography>
                      <ProfitLine pocket={pocket} />
                    </Box>
                  </CardContent>
                </Card>
              </Grid>
            );
          })
        )}
      </Grid>

      <AddPocketDialog open={openAddDialog} onClose={() => setOpenAddDialog(false)} />

      {editingPocket && (
        <EditPocketDialog pocket={editingPocket} onClose={() => setEditingPocket(null)} />
      )}

      <ConfirmDialog
        open={deletingPocket !== null}
        title="Usuń portfel"
        message={`Czy na pewno chcesz usunąć portfel „${deletingPocket?.name ?? ''}” razem z jego operacjami?`}
        isPending={deletePocketMutation.isPending}
        onConfirm={confirmDelete}
        onCancel={() => setDeletingPocket(null)}
      />
    </>
  );
};

export default PocketsList;
