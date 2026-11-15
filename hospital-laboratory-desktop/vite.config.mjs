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
        manualChunks: {
          'react-vendor': ['react', 'react-dom', 'react-router-dom'],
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
