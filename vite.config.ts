import { defineConfig } from "vite";

// Relative base so the build works from any sub-path.
// In dev, API calls, live updates (WebSocket) and short links go to the
// Worker running locally with `npm run worker` (wrangler dev, port 8787).
export default defineConfig({
  base: "./",
  server: {
    proxy: {
      "/api": { target: "http://localhost:8787", ws: true },
      "/b/": "http://localhost:8787",
    },
  },
});
