import { useDebugMode } from "./useDebugMode";

export function useDebugNoteKeyId(): string | null {
  const [isDebug] = useDebugMode();
  return isDebug ? "(rxdb-local)" : null;
}
