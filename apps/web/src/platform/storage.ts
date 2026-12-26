/** Small settings that hold no note text. Storage may be missing or full. */
export function readSetting(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** A setting that cannot be stored still applies until the app is closed. */
export function writeSetting(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // Nothing the user could do about it, and nothing they wrote is lost.
  }
}
