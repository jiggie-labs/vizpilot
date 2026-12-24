import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  root: 'web',
  plugins: [react()],
  build: { outDir: '../dist/web', emptyOutDir: true },
  server: { port: 5173, proxy: { '/api': 'http://localhost:8080' } },
  test: { root: '.', include: ['tests/**/*.test.ts', 'vizkit/**/*.test.ts'], testTimeout: 30000, hookTimeout: 30000 },
} as any);
