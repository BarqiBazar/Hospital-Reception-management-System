import { fileURLToPath, URL } from 'node:url';
import { defineConfig, mergeConfig } from 'vite';
import base from './vite.config.js';

// Build of the stand-alone Laboratory app: same source tree, aliases and plugins as the main interface, a different
// entry (lab.html -> src/lab/main.jsx) and its own output folder (dist-lab) that hospital-laboratory-desktop loads.
export default mergeConfig(base, defineConfig({
  build: {
    outDir: 'dist-lab',
    rollupOptions: { input: fileURLToPath(new URL('./lab.html', import.meta.url)) },
  },
}));
