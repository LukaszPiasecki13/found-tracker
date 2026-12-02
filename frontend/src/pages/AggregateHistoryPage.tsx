import React from 'react';
import { useNavigate } from 'react-router-dom';
import { Box, Button, Typography } from '@mui/material';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import { useOperations } from '../hooks/useOperations';
import { aggregatePath } from '../lib/routes';
import OperationsTable from '../components/OperationsTable';

/** Operations of every portfolio in one list, with the portfolio column. */
const AggregateHistoryPage: React.FC = () => {
  const navigate = useNavigate();
  const { data: operations, isLoading, error } = useOperations();

  return (
    <Box>
      <Box display="flex" alignItems="center" gap={2} mb={1}>
        <Button startIcon={<ArrowBackIcon />} onClick={() => navigate(aggregatePath())}>
          Powrót
        </Button>
        <Typography variant="h4" component="h1">
          Historia operacji — wszystkie portfele
        </Typography>
      </Box>

      <Typography variant="body2" color="text.secondary" gutterBottom sx={{ mb: 3 }}>
        Wszystkie transakcje ze wszystkich portfeli
      </Typography>

      <OperationsTable
        operations={operations ?? []}
        isLoading={isLoading}
        error={error}
        showPocket
      />
    </Box>
  );
};

export default AggregateHistoryPage;
