import React from 'react';
import { useNavigate } from 'react-router-dom';
import { Box, Button, Typography } from '@mui/material';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import { useOperations } from '../hooks/useOperations';
import { usePocketNameParam } from '../hooks/usePocketNameParam';
import { pocketPath } from '../lib/routes';
import OperationsTable from '../components/OperationsTable';

const PocketHistoryPage: React.FC = () => {
  const pocketName = usePocketNameParam();
  const navigate = useNavigate();
  const { data: operations, isLoading, error } = useOperations(pocketName);

  return (
    <Box>
      <Box display="flex" alignItems="center" gap={2} mb={1}>
        <Button startIcon={<ArrowBackIcon />} onClick={() => navigate(pocketPath(pocketName))}>
          Powrót
        </Button>
        <Typography variant="h4" component="h1">
          Historia operacji — {pocketName}
        </Typography>
      </Box>

      <Typography variant="body2" color="text.secondary" gutterBottom sx={{ mb: 3 }}>
        Wszystkie transakcje dla tego portfela
      </Typography>

      <OperationsTable operations={operations ?? []} isLoading={isLoading} error={error} />
    </Box>
  );
};

export default PocketHistoryPage;
