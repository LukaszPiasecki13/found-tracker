import React, { useState } from 'react';
import { Link as RouterLink, Navigate } from 'react-router-dom';
import { Box, Typography, TextField, Button, Link, CircularProgress } from '@mui/material';
import { useAuth } from '../contexts/AuthContext';
import AuthLayout from '../components/auth/AuthLayout';
import { validateRegistration } from '../lib/registration';
import type { RegistrationErrors, RegistrationForm } from '../lib/registration';

const RegisterPage: React.FC = () => {
  const [form, setForm] = useState<RegistrationForm>({
    email: '',
    password: '',
    confirmPassword: '',
  });
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errors, setErrors] = useState<RegistrationErrors>({});
  const { register, isAuthenticated } = useAuth();

  if (isAuthenticated) {
    return <Navigate to="/" replace />;
  }

  const updateField = (field: keyof RegistrationForm) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm((prev) => ({ ...prev, [field]: e.target.value }));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const validationErrors = validateRegistration(form);
    setErrors(validationErrors);
    if (Object.keys(validationErrors).length > 0) return;

    setIsSubmitting(true);
    try {
      await register({ email: form.email.trim(), password: form.password });
    } catch {
      // AuthContext already showed the error.
      setIsSubmitting(false);
    }
  };

  return (
    <AuthLayout title="Zarejestruj się">
      <Box component="form" onSubmit={handleSubmit} noValidate sx={{ mt: 3 }}>
        <TextField
          fullWidth
          label="Email"
          type="email"
          value={form.email}
          onChange={updateField('email')}
          margin="normal"
          autoComplete="email"
          required
          autoFocus
          disabled={isSubmitting}
          error={!!errors.email}
          helperText={errors.email}
        />
        <TextField
          fullWidth
          label="Hasło"
          type="password"
          value={form.password}
          onChange={updateField('password')}
          margin="normal"
          autoComplete="new-password"
          required
          disabled={isSubmitting}
          error={!!errors.password}
          helperText={errors.password}
        />
        <TextField
          fullWidth
          label="Potwierdź hasło"
          type="password"
          value={form.confirmPassword}
          onChange={updateField('confirmPassword')}
          margin="normal"
          autoComplete="new-password"
          required
          disabled={isSubmitting}
          error={!!errors.confirmPassword}
          helperText={errors.confirmPassword}
        />

        <Button
          type="submit"
          fullWidth
          variant="contained"
          size="large"
          sx={{ mt: 3, mb: 2 }}
          disabled={isSubmitting}
        >
          {isSubmitting ? <CircularProgress size={24} aria-label="Rejestracja" /> : 'Zarejestruj'}
        </Button>

        <Box sx={{ textAlign: 'center', mt: 2 }}>
          <Typography variant="body2" color="text.secondary">
            Masz już konto?{' '}
            <Link component={RouterLink} to="/login" underline="hover">
              Zaloguj się
            </Link>
          </Typography>
        </Box>
      </Box>
    </AuthLayout>
  );
};

export default RegisterPage;
