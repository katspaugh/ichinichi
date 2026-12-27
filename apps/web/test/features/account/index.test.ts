// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const load = async () => (await import("../../../src/features/account")).account(false);

beforeEach(() => {
  vi.resetModules();
  return () => vi.unstubAllEnvs();
});
afterEach(() => vi.unstubAllGlobals());

it("without a server there is nothing to see of accounts", async () => {
  vi.stubEnv("VITE_SUPABASE_URL", "");
  expect(await load()).toEqual({ name: "account" });
});

it("tests never know the address of a real project", async () => {
  expect(import.meta.env.VITE_SUPABASE_URL).toBe("https://no-such-project.supabase.co");
  const { HeaderAction, SettingsSection, Overlay, layer } = await load();
  for (const slot of [HeaderAction, SettingsSection, Overlay, layer]) expect(slot).toBeDefined();
});
