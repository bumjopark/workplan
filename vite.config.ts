import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  envDir: false,
  build: { reportCompressedSize: false, assetsInlineLimit: 0, license: { fileName: 'licenses/dependencies.md' } },
});
