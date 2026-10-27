import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// In dev, /api and /ws are proxied to the FastAPI backend so the browser talks to one origin.
const backend = process.env.BACKEND_URL || 'http://localhost:8000';

export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      '/api': backend,
      '/ws': { target: backend.replace(/^http/, 'ws'), ws: true },
    },
  },
});
