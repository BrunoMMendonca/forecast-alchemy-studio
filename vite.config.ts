import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "path";
import { componentTagger } from "lovable-tagger";

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");

  return {
    server: {
      // Keep the local development UI on a predictable address. Binding every
      // interface allowed an unrelated LAN service on port 8080 to force Vite
      // onto a silent fallback port, which looked like a blank application.
      host: '127.0.0.1',
      port: 8080,
      strictPort: true,
      proxy: {
        '/api': {
          target: env.VITE_API_PROXY_TARGET || 'http://127.0.0.1:3001',
          changeOrigin: true,
          secure: false,
        }
      }
    },
    plugins: [
      react(),
      mode === 'development' &&
      componentTagger(),
    ].filter(Boolean),
    resolve: {
      alias: {
        "@": path.resolve(__dirname, "./src"),
      },
    },
    build: {
      manifest: true,
      // Large forecasting/setup surfaces are lazy route chunks. Keep the
      // warning above their measured size while the initial graph has a
      // separate, stricter machine-enforced budget.
      chunkSizeWarningLimit: 1200,
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (!id.includes('node_modules')) return undefined;
            if (id.includes('react-dom') || id.includes('/react/')
              || id.includes('react-router') || id.includes('scheduler')) {
              return 'react-vendor';
            }
            if (id.includes('@mui') || id.includes('@emotion')) return 'mui-vendor';
            if (id.includes('@radix-ui')) return 'radix-vendor';
            if (id.includes('framer-motion')) return 'motion-vendor';
            if (id.includes('date-fns')) return 'date-vendor';
            return undefined;
          },
        },
      },
    },
  };
});
