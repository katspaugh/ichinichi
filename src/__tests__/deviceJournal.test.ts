// @vitest-environment jsdom
import {
  deviceJournal,
  migrateSessionJournal,
  selectJournal,
} from "../storage/deviceJournal";

const id = "12780b78-fefb-42aa-9e03-b662103b27c1";

afterEach(() => {
  localStorage.clear();
  vi.unstubAllEnvs();
});

it("retains the existing journal on the first launch without Supabase configuration", async () => {
  vi.stubEnv("VITE_SUPABASE_URL", "");
  vi.stubEnv("VITE_SUPABASE_PUB_KEY", "");
  localStorage.setItem(
    "sb-qwoliodtvhxxyrhqysnd-auth-token",
    JSON.stringify({ user: { id }, expires_at: 1 }),
  );
  const { supabase } = await import("../services/supabase");
  expect(supabase).toBeNull();
  expect(deviceJournal()).toBe(id);
  selectJournal(null);
  migrateSessionJournal();
  expect(deviceJournal()).toBeNull();
});

it("ignores invalid IDs and sessions belonging to other projects", () => {
  localStorage.setItem("sb-other-auth-token", JSON.stringify({ user: { id } }));
  localStorage.setItem(
    "sb-test-auth-token",
    JSON.stringify({ user: { id: "local" } }),
  );
  migrateSessionJournal("https://test.supabase.co");
  expect(deviceJournal()).toBeNull();
});
