import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      // La API corre en el puerto 3000; evita CORS en desarrollo.
      '/api': { target: 'http://localhost:3000', changeOrigin: true },
    },
  },
});
