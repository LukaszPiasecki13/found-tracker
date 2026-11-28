/// <reference types="vitest/config" />
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  build: {
    rollupOptions: {
      output: {
        // Vendor libraries change far less often than the app: separate chunks keep
        // them cached between deployments and keep each chunk under the size warning.
        manualChunks: {
          react: ['react', 'react-dom', 'react-router-dom'],
          mui: ['@mui/material', '@mui/icons-material', '@emotion/react', '@emotion/styled'],
          charts: ['recharts'],
          data: ['@tanstack/react-query', '@tanstack/react-table', 'axios', 'dayjs'],
        },
      },
    },
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test/setup.ts'],
    css: false,
    testTimeout: 10000,
    // Every test starts from clean mocks and real spies: no call history or return
    // values leak between tests.
    mockReset: true,
    restoreMocks: true,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.{ts,tsx}'],
      exclude: ['src/test/**', 'src/**/*.test.{ts,tsx}', 'src/main.tsx', 'src/types/**'],
      reporter: ['text-summary', 'html'],
    },
    // Money formatting depends on the time zone and locale of the machine.
    env: { TZ: 'Europe/Warsaw' },
  },
})
