import React, { useState } from 'react';
import { Link as RouterLink, Navigate, useLocation } from 'react-router-dom';
import { Box, Typography, TextField, Button, Link, CircularProgress } from '@mui/material';
import { useAuth } from '../contexts/AuthContext';
import { redirectTargetFrom } from '../lib/routes';
import AuthLayout from '../components/auth/AuthLayout';

const LoginPage: React.FC = () => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const { login, isAuthenticated } = useAuth();
  const location = useLocation();
  const redirectTo = redirectTargetFrom(location.state);

  if (isAuthenticated) {
    return <Navigate to={redirectTo} replace />;
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);
    try {
      await login({ email: email.trim(), password }, redirectTo);
    } catch {
      // AuthContext already showed the error; the form stays filled in for a retry.
      setIsSubmitting(false);
    }
  };

  return (
    <AuthLayout title="Zaloguj się">
      <Box component="form" onSubmit={handleSubmit} sx={{ mt: 3 }}>
        <TextField
          fullWidth
          label="Email"
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          margin="normal"
          autoComplete="email"
          required
          autoFocus
          disabled={isSubmitting}
        />
        <TextField
          fullWidth
          label="Hasło"
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          margin="normal"
          autoComplete="current-password"
          required
          disabled={isSubmitting}
        />
        <Button
          type="submit"
          fullWidth
          variant="contained"
          size="large"
          sx={{ mt: 3, mb: 2 }}
          disabled={isSubmitting}
        >
          {isSubmitting ? <CircularProgress size={24} aria-label="Logowanie" /> : 'Zaloguj'}
        </Button>

        <Box sx={{ textAlign: 'center', mt: 2 }}>
          <Typography variant="body2" color="text.secondary">
            Nie masz konta?{' '}
            <Link component={RouterLink} to="/register" underline="hover">
              Zarejestruj się
            </Link>
          </Typography>
        </Box>
      </Box>
    </AuthLayout>
  );
};

export default LoginPage;
