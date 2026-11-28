import { Component } from 'react';
import type { ErrorInfo, ReactNode } from 'react';
import { Box, Typography, Button, Paper } from '@mui/material';
import ErrorIcon from '@mui/icons-material/Error';

interface Props {
  children: ReactNode;
  /** `page` fits inside the layout; `app` fills the screen (outermost boundary). */
  variant?: 'app' | 'page';
  /** A new value clears the error, e.g. the URL: navigating away recovers the page. */
  resetKey?: unknown;
}

interface State {
  error: Error | null;
}

class ErrorBoundary extends Component<Props, State> {
  public state: State = { error: null };

  public static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('Uncaught error:', error, errorInfo);
  }

  public componentDidUpdate(prevProps: Props) {
    if (this.state.error && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ error: null });
    }
  }

  private readonly reset = () => this.setState({ error: null });

  public render() {
    const { error } = this.state;
    if (!error) {
      return this.props.children;
    }

    const isApp = (this.props.variant ?? 'app') === 'app';
    return (
      <Box
        role="alert"
        sx={{
          display: 'flex',
          justifyContent: 'center',
          alignItems: 'center',
          minHeight: isApp ? '100vh' : '60vh',
          p: 3,
        }}
      >
        <Paper sx={{ p: 4, maxWidth: 600, textAlign: 'center' }}>
          <ErrorIcon sx={{ fontSize: 64, color: 'error.main', mb: 2 }} />
          <Typography variant="h4" component="h2" gutterBottom>
            Coś poszło nie tak
          </Typography>
          <Typography variant="body1" color="text.secondary">
            Przepraszamy, wystąpił nieoczekiwany błąd.
          </Typography>
          {/* Internals only for the developer; users see the generic text. */}
          {import.meta.env.DEV && (
            <Typography
              variant="caption"
              component="pre"
              sx={{
                mt: 2,
                p: 2,
                bgcolor: 'grey.100',
                borderRadius: 1,
                textAlign: 'left',
                overflow: 'auto',
              }}
            >
              {error.toString()}
            </Typography>
          )}
          <Box sx={{ mt: 3, display: 'flex', gap: 2, justifyContent: 'center' }}>
            {!isApp && (
              <Button variant="contained" onClick={this.reset}>
                Spróbuj ponownie
              </Button>
            )}
            <Button
              variant={isApp ? 'contained' : 'outlined'}
              onClick={() => window.location.assign('/')}
            >
              Wróć do strony głównej
            </Button>
          </Box>
        </Paper>
      </Box>
    );
  }
}

export default ErrorBoundary;
