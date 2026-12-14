import { defineConfig } from "vite";

// Relative base so the build works from any sub-path (e.g. GitHub Pages /bingo/).
// In dev, API calls and short links go to the bingo server (npm run server, port 8787).
export default defineConfig({
  base: "./",
  server: {
    proxy: {
      "/api": "http://localhost:8787",
      "/b/": "http://localhost:8787",
    },
  },
});
