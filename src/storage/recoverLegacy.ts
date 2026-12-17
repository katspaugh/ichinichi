import type { AppDatabase } from "./rxdb/database";
import { legacyDBExists, openLegacyIDBSource } from "./legacyIDBSource";
import { migrateLegacyData } from "./legacyMigration";
import { listLocalKeyIds, restoreLocalWrappedKey } from "./localKeyring";
import { computeKeyId } from "./keyId";
import { restoreCloudDek } from "./cloudCache";
import { tryUnlockWithDeviceDEK } from "./vault";
import { createE2eeService } from "../services/e2eeService";
import { reportError } from "../utils/errorReporter";

const migrated = "ichinichi_legacy_migrated_v2";
export async function recoverLegacy(
  db: AppDatabase,
  key: CryptoKey,
  previous: boolean,
) {
  if (localStorage.getItem(migrated) || !(await legacyDBExists())) return true;
  const activeKeyId = await computeKeyId(key);
  const keys = new Map([
    ["legacy", key],
    [activeKeyId, key],
  ]);
  for (const id of listLocalKeyIds()) {
    try {
      const restored = await restoreLocalWrappedKey(id, key);
      if (restored) keys.set(id, restored);
    } catch (error) {
      reportError("recoverLegacy.key", error);
    }
  }
  if (previous) {
    const device =
      (await tryUnlockWithDeviceDEK()) ?? (await restoreCloudDek(key));
    if (device) keys.set(await computeKeyId(device), device);
  }
  const source = await openLegacyIDBSource();
  if (!source) return false;
  const result = await migrateLegacyData(
    db,
    source,
    createE2eeService({
      activeKeyId,
      getKey: (id) => keys.get(id) ?? null,
    }),
  );
  if (result.failedNotes || result.failedImages) return false;
  localStorage.setItem(migrated, "1");
  return true;
}
