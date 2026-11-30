import { resolve } from 'node:path';
import { defineConfig } from 'vite';

/**
 * Dedicated Vite build config for the Manifest V3 content script.
 * Outputs a classic, self-contained IIFE bundle (`dist/content.js`) with zero ESM imports.
 */
export default defineConfig({
  publicDir: false,
  build: {
    outDir: 'dist',
    emptyOutDir: false,
    target: 'es2022',
    rollupOptions: {
      input: resolve(__dirname, 'src/content/index.ts'),
      output: {
        format: 'iife',
        name: 'LeafwitContentScript',
        entryFileNames: 'content.js',
        inlineDynamicImports: true,
      },
    },
  },
});
