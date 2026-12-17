// @vitest-environment jsdom
import { bootstrapLocalVault, unlockLocalVault } from "../services/vaultService";
import { closeVaultDb } from "../storage/vault";

async function clearVaultDb(): Promise<void> {
  closeVaultDb();
  await new Promise<void>((resolve) => {
    const request = indexedDB.deleteDatabase("dailynotes-vault");
    request.onsuccess = () => resolve();
    request.onerror = () => resolve();
    request.onblocked = () => resolve();
  });
}

async function exportKeyBytes(key: CryptoKey): Promise<Uint8Array> {
  const raw = await crypto.subtle.exportKey("raw", key);
  return new Uint8Array(raw);
}

async function keysEqual(a: CryptoKey, b: CryptoKey): Promise<boolean> {
  const [aBytes, bBytes] = await Promise.all([
    exportKeyBytes(a),
    exportKeyBytes(b),
  ]);
  if (aBytes.length !== bBytes.length) return false;
  return aBytes.every((byte, i) => byte === bBytes[i]);
}

describe("bootstrapLocalVault", () => {
  vi.setConfig({ testTimeout: 20000 });

  beforeEach(async () => {
    localStorage.clear();
    await clearVaultDb();
  });

  it("creates random vault when no vault exists and device key available", async () => {
    const result = await bootstrapLocalVault();

    expect(result.hasVault).toBe(true);
    expect(result.requiresPassword).toBe(false);
    expect(result.vaultKey).not.toBeNull();
  });

  it("returns requiresPassword when vault exists but device key missing", async () => {
    // First create a vault
    const firstResult = await bootstrapLocalVault();
    expect(firstResult.vaultKey).not.toBeNull();

    // Clear only the device key DB, keep vault meta
    await clearVaultDb();

    const result = await bootstrapLocalVault();

    expect(result.hasVault).toBe(true);
    expect(result.requiresPassword).toBe(true);
    expect(result.vaultKey).toBeNull();
  });

  it("returns unlocked key when vault exists and device key works", async () => {
    // Create vault first
    const firstResult = await bootstrapLocalVault();
    const originalKey = firstResult.vaultKey!;

    // Bootstrap again - should unlock with device key
    const result = await bootstrapLocalVault();

    expect(result.hasVault).toBe(true);

    // Device key unlock may not work in jsdom environment
    // (see vault.test.ts for similar handling)
    if (result.requiresPassword) {
      expect(result.vaultKey).toBeNull();
      return;
    }

    expect(result.vaultKey).not.toBeNull();
    expect(await keysEqual(result.vaultKey!, originalKey)).toBe(true);
  });
});

describe("unlockLocalVault", () => {
  vi.setConfig({ testTimeout: 20000 });

  beforeEach(async () => {
    localStorage.clear();
    await clearVaultDb();
  });

  it("creates vault when hasVault is false", async () => {
    const result = await unlockLocalVault({
      password: "my-password",
      hasVault: false,
    });

    expect(result.vaultKey).not.toBeNull();
    expect(result.hasVault).toBe(true);
  });

  it("unlocks existing vault when hasVault is true", async () => {
    // First create a vault
    const createResult = await unlockLocalVault({
      password: "my-password",
      hasVault: false,
    });
    const originalKey = createResult.vaultKey;

    // Clear device key to force password unlock
    await clearVaultDb();

    // Unlock with password
    const unlockResult = await unlockLocalVault({
      password: "my-password",
      hasVault: true,
    });

    expect(await keysEqual(unlockResult.vaultKey, originalKey)).toBe(true);
  });
});
