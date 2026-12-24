import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

// Dev server proxies the FastAPI backend (python -m regista.api on :8000).
const backend = process.env.REGISTA_BACKEND ?? "http://127.0.0.1:8000";

export default defineConfig({
  // The demo is served from the root of its own domain; set VITE_BASE only to host a build under a sub-path.
  base: process.env.VITE_BASE ?? "/",
  // public/ holds only the static demo's bundle, social image and crawler files; the normal build is served by FastAPI and does not need it.
  build: { copyPublicDir: process.env.VITE_STATIC === "1" },
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      "/api": backend,
      "/ws": { target: backend.replace(/^http/, "ws"), ws: true },
    },
  },
  test: { environment: "node", include: ["src/**/*.test.ts"] },
});
