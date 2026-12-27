import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  build: {
    chunkSizeWarningLimit: 850,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/three')) {
            return 'three-vendor';
          }
          if (id.includes('node_modules/react')) {
            return 'react-vendor';
          }
          if (
            id.includes('/components/SpecStudioView') ||
            id.includes('/components/RAGDocsTab') ||
            id.includes('/components/ScenarioRunnerTab') ||
            id.includes('/components/MultiPOUWorkspaceTab') ||
            id.includes('/components/LadderBuilderTab') ||
            id.includes('/components/ImportBackTab')
          ) {
            return 'spec-studio';
          }
        },
      },
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:8866',
        changeOrigin: true,
      },
      '/ws': {
        target: 'ws://127.0.0.1:8866',
        ws: true,
      },
    },
  },
});
