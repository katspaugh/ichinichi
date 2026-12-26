import { execSync } from "node:child_process";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

const commit = (() => {
  try {
    return execSync("git rev-parse --short HEAD", { stdio: ["ignore", "pipe", "ignore"] })
      .toString()
      .trim();
  } catch {
    return "unknown";
  }
})();

/**
 * The dev server starts from the test harness, which has fake encryption and a
 * banner that says so. A build never runs this, so it cannot contain the fakes.
 */
const harness: Plugin = {
  name: "ichinichi-harness",
  apply: "serve",
  transformIndexHtml: {
    order: "pre",
    handler: (html) => html.replace("/src/main.tsx", "/test/harness/main.tsx"),
  },
};

export default defineConfig({
  root: import.meta.dirname,
  plugins: [react(), harness],
  define: { __COMMIT_HASH__: JSON.stringify(commit) },
  server: { host: "127.0.0.1", port: 5174, strictPort: true },
});
