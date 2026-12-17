export interface VaultService {
  getHasLocalVault(): boolean;
  bootstrapLocalVault(): Promise<{
    hasVault: boolean;
    requiresPassword: boolean;
    vaultKey: CryptoKey | null;
  }>;
  unlockLocalVault(options: {
    password: string;
    hasVault: boolean;
  }): Promise<{ vaultKey: CryptoKey; hasVault: boolean }>;
}
