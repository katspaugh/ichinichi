import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import { VitePWA } from "vite-plugin-pwa";

/**
 * The dev server starts from the test harness: the real app, with handles for the
 * browser tests and a database of its own. A build never contains it.
 */
const harness: Plugin = {
  name: "ichinichi-harness",
  apply: "serve",
  transformIndexHtml: {
    order: "pre",
    handler: (html) => html.replace("/src/main.tsx", "/test/harness/main.tsx"),
  },
};

/**
 * WebKit drops a style sheet that a service worker serves if the link asks for CORS.
 * It comes from the same origin, so it does not need to.
 */
const plainStyleLinks: Plugin = {
  name: "ichinichi-plain-style-links",
  apply: "build",
  transformIndexHtml: {
    order: "post",
    handler: (html) => html.replaceAll('<link rel="stylesheet" crossorigin', '<link rel="stylesheet"'),
  },
};

/**
 * The headers that the host sends for every page, so that the built app is tested with
 * them. Without the switch to https, which WebKit also makes on this computer.
 */
const headers = Object.fromEntries(
  readFileSync(new URL("public/_headers", import.meta.url), "utf8")
    .replace("; upgrade-insecure-requests", "")
    .split(/^\/\*\n/m)[1]
    .split(/\n(?!\s)/)[0]
    .split("\n")
    .filter((line) => line.includes(": "))
    .map((line) => [line.slice(0, line.indexOf(": ")).trim(), line.slice(line.indexOf(": ") + 2)]),
);

/** Only needed where a password is chosen, which needs a connection anyway. */
const isOnlineOnly = (moduleIds: ReadonlyArray<string>) =>
  moduleIds.some((id) => id.includes("@zxcvbn-ts/"));

/** Shown in the settings. */
const commit = (() => {
  try {
    return execSync("git rev-parse --short HEAD", { stdio: ["ignore", "pipe", "ignore"] })
      .toString()
      .trim();
  } catch {
    // INTENTIONAL: the app can be built from a copy without git.
    return "unknown";
  }
})();

export default defineConfig({
  root: import.meta.dirname,
  define: { "import.meta.env.VITE_COMMIT": JSON.stringify(commit) },
  plugins: [
    react(),
    harness,
    plainStyleLinks,
    VitePWA({
      registerType: "prompt",
      injectRegister: null,
      manifest: false,
      workbox: {
        globPatterns: ["**/*.{js,css,html,ico,png,svg,webmanifest}"],
        globIgnores: ["assets/online-*"],
        navigateFallback: "index.html",
      },
    }),
  ],
  build: {
    rollupOptions: {
      output: {
        chunkFileNames: ({ moduleIds }) =>
          isOnlineOnly(moduleIds) ? "assets/online-[hash].js" : "assets/[name]-[hash].js",
      },
    },
  },
  // The only worker has the activity model, which is downloaded once a user wants it.
  worker: {
    format: "es",
    rollupOptions: {
      output: {
        entryFileNames: "assets/online-[name]-[hash].js",
        chunkFileNames: "assets/online-[hash].js",
      },
    },
  },
  // Only the worker needs it, so the dev server would find it late and reload every page.
  optimizeDeps: { include: ["@huggingface/transformers"] },
  server: { host: "127.0.0.1", port: 5174, strictPort: true },
  preview: { host: "127.0.0.1", port: 5175, strictPort: true, headers },
});
