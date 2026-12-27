import { defineConfig, devices } from "@playwright/test";

/** A server that does not exist. See test/e2e/cloud.ts. */
const env = {
  VITE_SUPABASE_URL: "https://no-such-project.supabase.co",
  VITE_SUPABASE_PUB_KEY: "public",
};

/** Runs against the dev server, which has the test harness, and a built app. */
export default defineConfig({
  testDir: "test/e2e",
  testMatch: "*.spec.ts",
  outputDir: "test-results",
  fullyParallel: true,
  workers: process.env.CI ? 2 : 4,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  timeout: 20_000,
  use: {
    baseURL: "http://127.0.0.1:5174",
    trace: "retain-on-failure",
    timezoneId: "Europe/Berlin",
    locale: "en-US",
  },
  projects: [
    {
      name: "chromium",
      use: {
        ...devices["Desktop Chrome"],
        // Tests answer for the server themselves. A request they miss must go nowhere.
        launchOptions: { args: ["--host-resolver-rules=MAP *.supabase.co 127.0.0.1:9"] },
      },
    },
  ],
  webServer: [
    { command: "yarn dev", url: "http://127.0.0.1:5174" },
    { command: "yarn build && yarn preview", url: "http://127.0.0.1:5175" },
  ].map((server) => ({ ...server, reuseExistingServer: !process.env.CI, timeout: 60_000, env })),
});
