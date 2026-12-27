import { defineConfig, devices } from "@playwright/test";

/** A server that does not exist. See test/e2e/cloud.ts. */
const env = {
  VITE_SUPABASE_URL: "https://no-such-project.supabase.co",
  VITE_SUPABASE_PUB_KEY: "public",
};

/** As in a build whose settings name no server. An `.env` must not add one either. */
const noServer = { VITE_SUPABASE_URL: "", VITE_SUPABASE_PUB_KEY: "" };

/** For requests that the tests miss. Chromium has an argument for this, see below. */
const nowhere = { server: "http://127.0.0.1:9", bypass: "127.0.0.1" };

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
    { name: "firefox", use: { ...devices["Desktop Firefox"], proxy: nowhere } },
    {
      name: "webkit",
      // It takes two to four times as long as the others.
      timeout: 40_000,
      use: {
        ...devices["Desktop Safari"],
        proxy: nowhere,
        // Behind a service worker, requests go past the answers of the tests, and would
        // reach the real weather service.
        serviceWorkers: "block",
      },
    },
  ],
  webServer: [
    { command: "yarn dev", url: "http://127.0.0.1:5174", env },
    {
      command: "yarn build && yarn preview",
      url: "http://127.0.0.1:5175",
      // Nobody has this address either. `import.spec.ts` answers in its place.
      env: {
        ...env,
        VITE_OLD_SUPABASE_URL: "https://old-notes-test.supabase.co",
        VITE_OLD_SUPABASE_PUB_KEY: "public",
      },
    },
    {
      command: "yarn build --outDir dist-no-server && yarn preview --outDir dist-no-server --port 5176",
      url: "http://127.0.0.1:5176",
      env: noServer,
    },
  ].map((server) => ({ ...server, reuseExistingServer: !process.env.CI, timeout: 60_000 })),
});
