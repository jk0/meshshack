import path from "path"
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

const backendOrigin = 'http://localhost:8000'

// changeOrigin rewrites Host to the backend. The browser's Origin is still
// the dev server, which the same-origin check would reject. Point Origin at
// the backend; the browser already enforced same-origin against this server.
function backendProxy({ ws = false } = {}) {
  return {
    target: backendOrigin,
    changeOrigin: true,
    ws,
    configure: (proxy) => {
      const pointAtBackend = (proxyReq) => {
        proxyReq.setHeader('origin', backendOrigin);
      };
      proxy.on('proxyReq', pointAtBackend);
      proxy.on('proxyReqWs', pointAtBackend);
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [react()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: true,
  },
  server: {
    host: true,
    proxy: {
      '/api': backendProxy({ ws: true }),
      '/docs': backendProxy(),
      '/openapi.json': backendProxy(),
    },
    watch: {
      usePolling: true,
    },
  },
})
