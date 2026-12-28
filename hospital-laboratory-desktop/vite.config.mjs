import { fileURLToPath, URL } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Stand-alone Laboratory app: index.html -> src/lab/main.jsx, built straight into interface-dist (loaded by main.js).
export default defineConfig({
  plugins: [react()],
  base: './',
  build: {
    outDir: 'interface-dist',
    emptyOutDir: true,
    sourcemap: true,
    minify: 'esbuild',
    chunkSizeWarningLimit: 1600,
    rollupOptions: {
      output: {
        // react/react-dom/react-router-dom are deliberately NOT forced into one manual chunk here.
        // Rollup can merge them in an order where react-dom's module body runs before react's has
        // finished initialising, leaving `React.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED`
        // read off `undefined` — a white screen with nothing in #root and no build-time error (vite
        // build succeeds either way). It is intermittent: whether it reproduces depends on the exact
        // module graph order Rollup settles on for that merged chunk, not on anything in this app's
        // own code. Letting Vite choose how to chunk these three avoids it.
        manualChunks: {
          'prime-vendor': ['primereact/api', 'primereact/datatable', 'primereact/column', 'primereact/button', 'primereact/dialog', 'primereact/dropdown', 'primereact/inputtext', 'primereact/inputnumber', 'primereact/menubar', 'primereact/tag', 'primereact/selectbutton', 'primereact/inputtextarea', 'primereact/message', 'primereact/confirmdialog'],
        },
      },
    },
  },
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  optimizeDeps: { include: ['react', 'react-dom', 'react-router-dom'] },
});
