import { useNavigate } from 'react-router-dom';
import { Box, Button, Typography } from '@mui/material';

/** Shown when the portfolio of a `/pockets/:slug` URL does not exist (renamed, deleted). */
export default function PocketNotFound({ name }: { name: string }) {
  const navigate = useNavigate();
  return (
    <Box
      display="flex"
      flexDirection="column"
      justifyContent="center"
      alignItems="center"
      minHeight="60vh"
      gap={2}
    >
      <Typography variant="h5" component="h1" color="error">
        Nie znaleziono portfela „{name}”
      </Typography>
      <Button variant="contained" onClick={() => navigate('/')}>
        Powrót do listy portfeli
      </Button>
    </Box>
  );
}
