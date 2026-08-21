import { fileURLToPath, URL } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  base: './', 
  build: {
    outDir: 'dist',
    sourcemap: true,
    minify: 'esbuild',
    chunkSizeWarningLimit: 1600,
    rollupOptions: {
      output: {
        // Split the heavyweight vendors into their own long-lived chunks: the app chunk then stays
        // small, so a code change re-downloads kilobytes, not the whole 1.6 MB bundle — and the
        // browser parses the big vendor chunks once and caches them.
        manualChunks: {
          'react-vendor': ['react', 'react-dom', 'react-router-dom'],
          'prime-vendor': ['primereact/api', 'primereact/datatable', 'primereact/column', 'primereact/button', 'primereact/dialog', 'primereact/dropdown', 'primereact/calendar', 'primereact/inputtext', 'primereact/inputnumber', 'primereact/menubar', 'primereact/tag', 'primereact/selectbutton', 'primereact/inputtextarea', 'primereact/message', 'primereact/confirmdialog'],
          'chart-vendor': ['chart.js'],
          'pdf-vendor': ['jspdf', 'jspdf-autotable'],
        }
      }
    }
  },
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  optimizeDeps: {
    include: ['react', 'react-dom', 'react-router-dom']
  }
});