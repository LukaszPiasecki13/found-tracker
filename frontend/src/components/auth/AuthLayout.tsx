import type { ReactNode } from 'react';
import { Box, Card, CardContent, Container, Typography } from '@mui/material';

interface AuthLayoutProps {
  title: string;
  children: ReactNode;
}

/** Centered card shared by the login and registration pages. */
export default function AuthLayout({ title, children }: AuthLayoutProps) {
  return (
    <Container maxWidth="sm">
      <Box
        sx={{
          minHeight: '100vh',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          py: 4,
        }}
      >
        <Card sx={{ width: '100%' }}>
          <CardContent sx={{ p: 4 }}>
            <Typography variant="h4" component="h1" gutterBottom align="center">
              FundTracker
            </Typography>
            <Typography
              variant="h5"
              component="h2"
              gutterBottom
              align="center"
              color="text.secondary"
            >
              {title}
            </Typography>
            {children}
          </CardContent>
        </Card>
      </Box>
    </Container>
  );
}
