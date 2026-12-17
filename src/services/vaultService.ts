import {
  hasVaultMeta,
  createVault,
  createRandomVault,
  unlockWithPassword,
  tryUnlockWithDeviceKey,
  ensureDeviceWrappedKey,
  canUseDeviceKey,
} from "../storage/vault";

export function getHasLocalVault(): boolean {
  return hasVaultMeta();
}

export async function bootstrapLocalVault(): Promise<{
  hasVault: boolean;
  requiresPassword: boolean;
  vaultKey: CryptoKey | null;
}> {
  const existing = hasVaultMeta();
  if (!existing) {
    const deviceKeyAvailable = await canUseDeviceKey();
    if (deviceKeyAvailable) {
      const key = await createRandomVault();
      return { hasVault: true, requiresPassword: false, vaultKey: key };
    }
    return { hasVault: false, requiresPassword: true, vaultKey: null };
  }

  const unlocked = await tryUnlockWithDeviceKey();
  if (unlocked) {
    return { hasVault: true, requiresPassword: false, vaultKey: unlocked };
  }
  return { hasVault: true, requiresPassword: true, vaultKey: null };
}

export async function unlockLocalVault(options: {
  password: string;
  hasVault: boolean;
}): Promise<{
  vaultKey: CryptoKey;
  hasVault: boolean;
}> {
  const { password, hasVault } = options;
  let key: CryptoKey;
  if (hasVault) {
    key = await unlockWithPassword(password);
  } else {
    key = await createVault(password);
  }
  await ensureDeviceWrappedKey(key);
  return {
    vaultKey: key,
    hasVault: true,
  };
}
