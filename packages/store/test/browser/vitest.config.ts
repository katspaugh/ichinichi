import { playwright } from "@vitest/browser-playwright";
import { defineConfig } from "vitest/config";
import { fillDisk, killBrowser, killWriter } from "./commands";

/** The same tests as in Node, and a few more, against each browser's own IndexedDB. */
export default defineConfig({
  // Found late, it would make Vite reload pages in the middle of a test.
  optimizeDeps: { include: ["effect"] },
  test: {
    include: ["test/*.test.ts", "test/browser/*.browser.ts"],
    // One page per browser is much faster. Every test has a database of its own.
    fileParallelism: false,
    isolate: false,
    browser: {
      enabled: true,
      headless: true,
      screenshotFailures: false,
      commands: { fillDisk, killBrowser, killWriter },
      instances: [
        { browser: "chromium", provider: playwright() },
        {
          browser: "firefox",
          provider: playwright({
            // In KB. Small enough for a test to fill.
            launchOptions: {
              firefoxUserPrefs: { "dom.quotaManager.temporaryStorage.fixedLimit": 51_200 },
            },
          }),
        },
        { browser: "webkit", provider: playwright() },
      ],
    },
  },
});
