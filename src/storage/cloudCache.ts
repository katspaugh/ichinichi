import { STORAGE_PREFIX } from "../utils/constants";
import { base64ToBytes } from "./cryptoUtils";
import { parseCloudDekCachePayload } from "./parsers";

const CLOUD_DEK_CACHE_KEY = `${STORAGE_PREFIX}cloud_dek_cache_v1`;

export async function restoreCloudDek(
  localVaultKey: CryptoKey,
): Promise<CryptoKey | null> {
  const raw = localStorage.getItem(CLOUD_DEK_CACHE_KEY);
  if (!raw) return null;
  try {
    const parsed = parseCloudDekCachePayload(JSON.parse(raw));
    if (!parsed) return null;
    const iv = base64ToBytes(parsed.iv);
    const data = base64ToBytes(parsed.data);
    const decrypted = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv },
      localVaultKey,
      data,
    );
    return crypto.subtle.importKey(
      "raw",
      decrypted,
      { name: "AES-GCM", length: 256 },
      true,
      ["encrypt", "decrypt"],
    );
  } catch {
    return null;
  }
}
