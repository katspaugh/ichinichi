import { defineConfig, devices } from "@playwright/test";

const { TEST_SUPABASE_URL = "http://127.0.0.1:55321", TEST_SUPABASE_ANON_KEY = "" } =
  process.env;
if (!["127.0.0.1", "localhost", "host.docker.internal"].includes(new URL(TEST_SUPABASE_URL).hostname)) {
  throw new Error("These tests may only use a local Supabase");
}
export const cloudUrl = TEST_SUPABASE_URL;

/**
 * Two devices and a real server. Needs the variables that
 * packages/remote-supabase/scripts/local-supabase.sh prints. The dev server, because
 * the security policy of the built app allows no server on this computer.
 */
export default defineConfig({
  testDir: "test/cloud",
  fullyParallel: true,
  workers: 2,
  forbidOnly: !!process.env.CI,
  timeout: 120_000,
  use: { baseURL: "http://127.0.0.1:5177", locale: "en-US", actionTimeout: 15_000, trace: "retain-on-failure" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: "yarn vite --port 5177 --strictPort",
    url: "http://127.0.0.1:5177",
    timeout: 60_000,
    env: { VITE_SUPABASE_URL: cloudUrl, VITE_SUPABASE_PUB_KEY: TEST_SUPABASE_ANON_KEY },
  },
});
