import { defineConfig } from 'vite';

export default defineConfig({
  base: process.env.GITHUB_ACTIONS === 'true' ? '/Fuzzy-Resolution-Engine/' : '/',
  build: {
    outDir: 'dist',
    sourcemap: false,
  },
});
