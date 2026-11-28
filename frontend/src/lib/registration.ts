export const MIN_PASSWORD_LENGTH = 8;

export interface RegistrationForm {
  email: string;
  password: string;
  confirmPassword: string;
}

export type RegistrationErrors = Partial<Record<keyof RegistrationForm, string>>;

/** Shape-only checks; the backend decides the rest (taken e-mail, password limits). */
export function validateRegistration({
  email,
  password,
  confirmPassword,
}: RegistrationForm): RegistrationErrors {
  const errors: RegistrationErrors = {};
  if (!email.trim()) {
    errors.email = 'Email jest wymagany';
  } else if (!/^\S+@\S+\.\S+$/.test(email.trim())) {
    errors.email = 'Nieprawidłowy format email';
  }
  if (!password) {
    errors.password = 'Hasło jest wymagane';
  } else if (password.length < MIN_PASSWORD_LENGTH) {
    errors.password = `Hasło musi mieć co najmniej ${MIN_PASSWORD_LENGTH} znaków`;
  }
  if (password !== confirmPassword) {
    errors.confirmPassword = 'Hasła nie są identyczne';
  }
  return errors;
}
