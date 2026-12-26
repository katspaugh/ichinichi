/** Small settings. Text of a note only goes here encrypted. Storage may be missing or full. */
export function readSetting(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** The names of all settings that start like this. */
export function settingsWith(prefix: string): string[] {
  try {
    const names = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i) ?? "");
    return names.filter((name) => name.startsWith(prefix));
  } catch {
    return [];
  }
}

/** Returns whether the value is stored. */
export function keepSetting(key: string, value: string | null): boolean {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

/** A setting that cannot be stored still applies until the app is closed. */
export const writeSetting = (key: string, value: string | null): void =>
  void keepSetting(key, value);
