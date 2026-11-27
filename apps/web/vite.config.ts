import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const core = process.env.PARHELION_CORE_URL ?? "http://127.0.0.1:8787";

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    strictPort: true,
    // The Host header is left alone so core's same-origin check passes in development.
    proxy: { "/api": { target: core, ws: true, changeOrigin: false } },
  },
  build: {
    target: "es2022",
    manifest: true,
    // Fonts stay as files: the CSP allows fonts from core only.
    assetsInlineLimit: 0,
    modulePreload: { polyfill: false },
    chunkSizeWarningLimit: 600,
  },
});
